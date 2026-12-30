// lib/threads-client.ts — 脆（Threads）App 的裝置端資料：權杖、貼文快取、角色回覆。
// 只讀自己的貼文（官方 Threads API，經 app/api/threads 代理）。
// 權杖只存在本機 kv，不進備份（見 data-management/modules.ts 的排除清單）。
// 角色回覆只存在本機，不會發到 Threads。

import { kvGet, kvRemove, kvSet, registerKvMigration } from "./kv-db";

export type ThreadsAuth = {
  token: string;
  username: string;
  /** 脆給的帳號編號，認帳號用它；以前存的連結沒有，重新連結時補上 */
  userId?: string;
  savedAt: number;
  /** 上次成功延長權杖的時間 */
  refreshedAt?: number;
  /** 預估到期時間（延長成功後才知道） */
  expiresAt?: number;
};

export type ThreadsPost = {
  id: string;
  text?: string;
  timestamp?: string;
  permalink?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
};

export type ThreadsReply = {
  id: string;
  postId: string;
  characterId: string;
  characterName: string;
  text: string;
  createdAt: number;
  /** 回的是哪個帳號的貼文（帳號名稱）；以前存的回覆沒有這欄 */
  owner?: string;
  /** 同一個帳號的編號；有這欄就只認它 */
  ownerId?: string;
};

const AUTH_KEY = "float_threads_auth_v1";
const POSTS_KEY = "float_threads_posts_v1";
/** 快取的貼文是哪個帳號的："id:編號"；舊資料只有名稱（名稱裡不會有冒號） */
const POSTS_OWNER_KEY = "float_threads_posts_owner_v1";
/** 看不出是誰的快取；帳號名稱裡不會有問號 */
const UNKNOWN_OWNER = "?";
const REPLIES_KEY = "float_threads_replies_v1";
/** 每篇貼文最多保留幾則角色回覆 */
const MAX_REPLIES_PER_POST = 20;
/** 距上次延長超過這麼久就自動再延長一次（長效權杖效期 60 天） */
const REFRESH_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

registerKvMigration(AUTH_KEY);
registerKvMigration(POSTS_KEY);
registerKvMigration(POSTS_OWNER_KEY);
registerKvMigration(REPLIES_KEY);

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = kvGet(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function loadThreadsAuth(): ThreadsAuth | null {
  const auth = readJson<ThreadsAuth | null>(AUTH_KEY, null);
  return auth && typeof auth.token === "string" && auth.token ? auth : null;
}

type Account = Pick<ThreadsAuth, "username" | "userId">;

const ownerTag = (auth: Account): string => (auth.userId ? `id:${auth.userId}` : auth.username);
const isOwnTag = (tag: string, auth: Account): boolean => (tag.startsWith("id:") ? tag === ownerTag(auth) : tag === auth.username);

/** 這則回覆是不是回給這個帳號的；沒記帳號的舊回覆照算 */
export function isOwnThreadsReply(reply: Pick<ThreadsReply, "owner" | "ownerId">, auth: Account): boolean {
  if (reply.ownerId && auth.userId) return reply.ownerId === auth.userId;
  return !reply.owner || reply.owner === auth.username;
}

/** 只記了名稱的舊回覆：名稱對得上就補上帳號編號，其他欄位不動 */
function tagThreadsReplies(auth: Account): void {
  const stored = readJson<ThreadsReply[]>(REPLIES_KEY, []);
  if (!auth.userId || !Array.isArray(stored)) return;
  let changed = false;
  const next = stored.map(r => {
    if (!r || r.ownerId || r.owner !== auth.username) return r;
    changed = true;
    return { ...r, ownerId: auth.userId };
  });
  if (changed) kvSet(REPLIES_KEY, JSON.stringify(next));
}

export const THREADS_REPLIES_CHANGED_EVENT = "float-threads-replies-changed";
const PROXY_TIMEOUT_MS = 40_000;

function saveThreadsAuth(auth: ThreadsAuth): void {
  kvSet(AUTH_KEY, JSON.stringify(auth));
}

/** 貼文逐欄檢查：缺欄位、型別錯的補空，沒有編號的略過，重號的只留第一篇 */
export function normalizeThreadsPosts(raw: unknown): ThreadsPost[] {
  if (!Array.isArray(raw)) return [];
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  const seen = new Set<string>();
  return raw.flatMap((entry): ThreadsPost[] => {
    const post = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    // 超過安全範圍的數字尾數已經失真，不能當編號
    const id = typeof post.id === "number" ? (Number.isSafeInteger(post.id) ? String(post.id) : undefined) : text(post.id)?.trim();
    if (!id || seen.has(id)) return [];
    seen.add(id);
    return [{
      id,
      text: text(post.text),
      timestamp: text(post.timestamp),
      permalink: /^https?:/.test(text(post.permalink) ?? "") ? text(post.permalink) : undefined,
      media_type: text(post.media_type),
      media_url: text(post.media_url),
      thumbnail_url: text(post.thumbnail_url),
    }];
  });
}

/** 解除連結、開始連結的次數：等回應的期間有變，舊的那次就作廢 */
let unlinkSeq = 0;
let connectSeq = 0;

export function clearThreadsAuth(): void {
  unlinkSeq += 1;
  // 以前存的快取沒寫是誰的：趁還知道帳號先記下
  const auth = loadThreadsAuth();
  if (auth?.username && kvGet(POSTS_KEY) && !kvGet(POSTS_OWNER_KEY)) kvSet(POSTS_OWNER_KEY, ownerTag(auth));
  kvRemove(AUTH_KEY);
}

async function callProxy<T>(payload: Record<string, unknown>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);
  let res: Response;
  let data: (T & { error?: string }) | null;
  try {
    res = await fetch("/api/threads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  } catch {
    throw new Error(controller.signal.aborted ? "等太久沒有回應，請稍後再試。" : "網路連線失敗，請稍後再試。");
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok || !data) throw new Error(data?.error || `讀取失敗（${res.status}）`);
  return data;
}

/** 貼上權杖：先讀個人資料確認可用，再存到本機。 */
export async function connectThreads(token: string): Promise<ThreadsAuth> {
  const clean = token.trim();
  if (!clean) throw new Error("請貼上權杖。");
  const attempt = ++connectSeq;
  const unlinks = unlinkSeq;
  const superseded = "已經改用後來貼上的權杖，這次沒有連結。";
  const unlinked = "連結中斷了，需要的話請再貼一次權杖。";
  const { profile } = await callProxy<{ profile: { id?: string; username?: string } }>({ action: "profile", token: clean });
  if (attempt !== connectSeq) throw new Error(superseded);
  const userId = typeof profile?.id === "string" ? profile.id.trim() : "";
  const auth: ThreadsAuth = { token: clean, username: profile?.username || "", ...(userId ? { userId } : {}), savedAt: Date.now() };
  // 等的時候按了中斷連結：什麼都不存
  if (unlinks !== unlinkSeq) return auth;
  if (!auth.username) throw new Error("讀不到脆的帳號資料，請稍後再試。");
  // 換了帳號：前一個人的貼文快取不留（連上後會重抓）
  const previous = loadThreadsAuth();
  const owner = kvGet(POSTS_OWNER_KEY) || (previous && ownerTag(previous));
  if (owner === UNKNOWN_OWNER || (!owner && kvGet(POSTS_KEY))) {
    // 很久以前中斷連結留下的，看不出是誰的：不當成這個帳號的（存著的不刪，抓到新的才換掉）；再連一次也一樣
    kvSet(POSTS_OWNER_KEY, UNKNOWN_OWNER);
  } else if (owner && !isOwnTag(owner, auth)) {
    kvRemove(POSTS_KEY);
    kvRemove(POSTS_OWNER_KEY);
  } else if (owner) {
    kvSet(POSTS_OWNER_KEY, ownerTag(auth));
  }
  saveThreadsAuth(auth);
  tagThreadsReplies(auth);
  // 試著立刻延長；剛核發不到 24 小時的權杖官方不給延長，失敗不影響使用
  await refreshThreadsTokenIfDue(auth, true);
  if (attempt !== connectSeq) throw new Error(superseded);
  if (unlinks !== unlinkSeq) throw new Error(unlinked);
  return loadThreadsAuth() ?? auth;
}

/** 長效權杖每 7 天自動延長一次；失敗就沿用原權杖，等真的過期才請使用者重貼。 */
export async function refreshThreadsTokenIfDue(auth: ThreadsAuth, force = false): Promise<void> {
  const last = auth.refreshedAt ?? auth.savedAt;
  if (!force && Date.now() - last < REFRESH_AFTER_MS) return;
  try {
    const { accessToken, expiresIn } = await callProxy<{ accessToken: string; expiresIn: number }>({
      action: "refresh",
      token: auth.token,
    });
    // 回來的東西不完整就沿用原本的；等的時候已經中斷連結、或換了權杖，也不把舊的寫回去
    if (typeof accessToken !== "string" || !accessToken || loadThreadsAuth()?.token !== auth.token) return;
    const now = Date.now();
    saveThreadsAuth({
      ...auth,
      token: accessToken,
      refreshedAt: now,
      expiresAt: expiresIn > 0 ? now + expiresIn * 1000 : auth.expiresAt,
    });
  } catch {
    // 保留原權杖
  }
}

/** 快取的貼文：確定是別的帳號的（例如還原了備份）就不給；沒記帳號的舊快取照給 */
export function loadCachedThreadsPosts(): ThreadsPost[] {
  const owner = kvGet(POSTS_OWNER_KEY);
  const auth = loadThreadsAuth();
  if (owner && auth?.username && !isOwnTag(owner, auth)) return [];
  const posts = readJson<ThreadsPost[]>(POSTS_KEY, []);
  return normalizeThreadsPosts(posts);
}

/** 給角色看的貼文：解除連結後不再給，存著的留在這台，重新連結就恢復 */
export function loadLinkedThreadsPosts(): ThreadsPost[] {
  return loadThreadsAuth() ? loadCachedThreadsPosts() : [];
}

/** 抓貼文的順序：晚回來的舊請求不能蓋掉已經存好的新清單 */
let fetchSeq = 0;
let savedFetchSeq = 0;

export async function fetchThreadsPosts(): Promise<ThreadsPost[]> {
  const auth = loadThreadsAuth();
  if (!auth) throw new Error("還沒連結脆帳號。");
  const seq = ++fetchSeq;
  await refreshThreadsTokenIfDue(auth);
  const current = loadThreadsAuth();
  // 延長權杖的時候中斷或換了帳號：不再拿舊權杖去抓
  if (!current || current.username !== auth.username || current.savedAt !== auth.savedAt) return loadLinkedThreadsPosts();
  const { posts } = await callProxy<{ posts: ThreadsPost[] }>({ action: "posts", token: current.token, limit: 25 });
  // 沒有貼文清單不等於沒有貼文：留住上次抓到的
  if (!Array.isArray(posts)) throw new Error("回來的貼文不完整，請稍後再試。");
  const clean = normalizeThreadsPosts(posts);
  // 整批都沒有編號：是資料壞了，不是沒有貼文
  if (posts.length > 0 && clean.length === 0) throw new Error("回來的貼文不完整，請稍後再試。");
  const now = loadThreadsAuth();
  // 等的時候中斷或換了帳號：這份是前一個人的，不存也不交出去
  if (!now || now.username !== current.username || now.savedAt !== current.savedAt) return loadLinkedThreadsPosts();
  if (seq < savedFetchSeq) return loadCachedThreadsPosts();
  savedFetchSeq = seq;
  kvSet(POSTS_OWNER_KEY, ownerTag(current));
  kvSet(POSTS_KEY, JSON.stringify(clean));
  return clean;
}

export function loadThreadsReplies(): ThreadsReply[] {
  const replies = readJson<ThreadsReply[]>(REPLIES_KEY, []);
  // 壞掉的項目略過，免得畫面讀欄位時出錯
  return Array.isArray(replies) ? replies.filter(r => r && typeof r.postId === "string" && typeof r.text === "string") : [];
}

/** 同一位在這篇底下最近一次說的，跟這次一模一樣 */
export function isRepeatedReply(replies: readonly ThreadsReply[], next: Pick<ThreadsReply, "postId" | "characterId" | "text">): boolean {
  const last = replies.filter(r => r.postId === next.postId && r.characterId === next.characterId).at(-1);
  // 空白、標點、波浪號不算差別；負號、小數點、數字間的冒號斜線、百分比、運算符號和表情會改變意思，要留
  const plain = (text: string) => text.replace(/(?!-\d|(?<=\d)[.:/]\d|%)[\s\p{P}~～]/gu, "") || text.trim();
  return !!last && plain(last.text) === plain(next.text);
}

export function addThreadsReply(reply: ThreadsReply): ThreadsReply[] {
  const stored = loadThreadsReplies();
  // 空白的不存；同一則重送只留一份
  if (!reply.text.trim() || stored.some(r => r.id === reply.id && r.postId === reply.postId && r.characterId === reply.characterId && r.text === reply.text)) return stored;
  const auth = loadThreadsAuth();
  const account = reply.owner || reply.ownerId ? {} : { owner: auth?.username || undefined, ownerId: auth?.userId };
  const all = [...stored, { ...reply, ...account }];
  const samePost = all.filter(r => r.postId === reply.postId);
  const overflow = new Set(samePost.slice(0, Math.max(0, samePost.length - MAX_REPLIES_PER_POST)));
  // 照項目本身淘汰：新留言撞到舊編號時不會兩則一起不見
  const next = all.filter(r => !overflow.has(r));
  kvSet(REPLIES_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(THREADS_REPLIES_CHANGED_EVENT));
  return next;
}

export function deleteThreadsReply(id: string): ThreadsReply[] {
  const next = loadThreadsReplies().filter(r => r.id !== id);
  kvSet(REPLIES_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(THREADS_REPLIES_CHANGED_EVENT));
  return next;
}

export function threadsTimeAgo(iso: string | undefined, nowMs = Date.now()): string {
  if (!iso) return "";
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const minutes = Math.max(0, Math.round((nowMs - at) / 60000));
  if (minutes < 1) return "剛剛";
  if (minutes < 60) return `${minutes} 分鐘前`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} 小時前`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} 天前`;
  const date = new Date(at);
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}
