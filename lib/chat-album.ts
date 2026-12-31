"use client";
// 聊天裡的「照片和影片」：哪些訊息算、照月份排、刪檔案（訊息留著）。
import { chatDb, unsavedMessageCount } from "./chat-db";
import { isVideoMessage } from "./chat-line-notes";
import { loadChatMessages, loadChatSessions, type ChatMessage } from "./chat-storage";
import { estimateValueBytes } from "./data-management/serializers";
import { isChatImageRegenerating } from "./generated-image-retry";
import { hydrateKvDb, isKvHydrated } from "./kv-db";
import { isMediaStoreRef, loadMediaBlob, MEDIA_STORE_PROTOCOL } from "./media-cache-storage";
import { chatVideoCover, cleanChatMedia, isChatImageMessage, scanAllStorageStrings, scannableSlice, scanValueWithScanner } from "./media-maintenance";
import { parseReplyVersions, readReplyVersions, REPLY_VERSIONS_PREFIX, writeReplyVersions, type ReplyVersions } from "./reply-versions-store";

export type AlbumKind = "photo" | "video";
export type AlbumItem = {
  id: string;
  kind: AlbumKind;
  /** 原檔；影片只留封面時是空的 */
  src: string;
  /** 影片封面，沒有就從影片抓一格 */
  cover?: string;
  seconds?: number;
  name: string;
  at: string;
};
export type AlbumMonth = { key: string; title: string; items: AlbumItem[] };

const VIDEO_NAME = /\.(?:mp4|m4v|mov|webm|3gp)$/i;

function albumKind(message: ChatMessage): AlbumKind | null {
  if (isChatImageMessage(message)) return "photo";
  if (isVideoMessage(message)) return "video";
  if (message.mediaType !== "media_file" || message.mediaData?.fileType === "audio") return null;
  return /^data:video\//i.test(message.mediaUrl ?? "") || VIDEO_NAME.test(message.mediaData?.fileName ?? "") ? "video" : null;
}

/** 有檔案的才算：文字描述的照片、清掉或刪掉的、收回的都不算 */
export function albumItemOf(message: ChatMessage): AlbumItem | null {
  if (message.isRetracted || (message.role !== "user" && message.role !== "assistant")) return null;
  const kind = albumKind(message);
  if (!kind) return null;
  const cover = kind === "video" ? chatVideoCover(message) : undefined;
  const src = message.mediaUrl || (kind === "photo" ? message.mediaData?.imageGenerationMediaRef : "") || "";
  if (!src && !cover) return null;
  const seconds = message.mediaData?.fileDuration;
  return {
    id: message.id, kind, src, at: message.createdAt,
    name: message.mediaData?.fileName || message.mediaData?.label || (kind === "video" ? "影片" : "照片"),
    ...(cover ? { cover } : {}),
    ...(typeof seconds === "number" && seconds > 0 ? { seconds } : {}),
  };
}

/** 最新的在最前面 */
export function listAlbum(sessionId: string): AlbumItem[] {
  return loadChatMessages(sessionId).map(albumItemOf).filter((item): item is AlbumItem => item !== null)
    .map((item, index) => ({ item, index, time: Date.parse(item.at) || 0 }))
    .sort((a, b) => b.time - a.time || b.index - a.index).map(({ item }) => item);
}

export function groupByMonth(items: readonly AlbumItem[]): AlbumMonth[] {
  const months: AlbumMonth[] = [];
  for (const item of items) {
    const date = new Date(item.at);
    const known = Number.isFinite(date.getTime());
    const key = known ? `${date.getFullYear()}-${date.getMonth() + 1}` : "";
    let month = months.at(-1);
    if (!month || month.key !== key) months.push(month = { key, title: known ? `${date.getFullYear()}年${date.getMonth() + 1}月` : "日期不明", items: [] });
    month.items.push(item);
  }
  return months;
}

export const formatSeconds = (seconds: number): string => {
  const total = Math.max(0, Math.round(seconds)), hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60;
  const tail = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${tail}` : `${minutes}:${tail}`;
};

/** 「3 張照片、1 部影片」 */
export function countWords(items: readonly Pick<AlbumItem, "kind">[]): string {
  const videos = items.filter(item => item.kind === "video").length, photos = items.length - videos;
  return [photos ? `${photos} 張照片` : "", videos ? `${videos} 部影片` : ""].filter(Boolean).join("、");
}

const refsOf = (message: ChatMessage): string[] =>
  [message.mediaUrl, message.mediaData?.imageGenerationMediaRef, chatVideoCover(message), ...(message.mediaData?.videoFrames ?? [])].filter((ref): ref is string => Boolean(ref));

/** 選起來的大約多大；同一個檔案只算一次 */
export async function albumBytes(sessionId: string, ids: ReadonlySet<string>): Promise<number> {
  const seen = new Set<string>();
  let bytes = 0;
  for (const message of loadChatMessages(sessionId)) {
    if (!ids.has(message.id)) continue;
    for (const ref of refsOf(message)) {
      if (!isMediaStoreRef(ref)) { if (ref.startsWith("data:")) bytes += estimateValueBytes(ref); continue; }
      if (seen.has(ref)) continue;
      seen.add(ref);
      bytes += (await loadMediaBlob(ref).catch(() => null))?.blob.size ?? 0;
    }
  }
  return bytes;
}

// ── 刪之前先查還有誰在用 ──

const MEDIA_ID = /mc_\d+_[a-z0-9]+/g;

/** 拿掉這則自己的檔案欄位；其他欄位照掃 */
function withoutMedia(message: ChatMessage): ChatMessage {
  const mediaData = { ...message.mediaData } as NonNullable<ChatMessage["mediaData"]> & { videoCover?: string };
  delete mediaData.imageGenerationMediaRef;
  delete mediaData.videoCover;
  delete mediaData.videoFrames;
  return { ...message, mediaUrl: undefined, mediaData };
}

/** 重新生成留下的版本裡，同一則訊息（同編號）的副本一起處理；別的版本自己的圖不動 */
function mapVersionCopies(saved: ReplyVersions, ids: ReadonlySet<string>, change: (message: ChatMessage) => ChatMessage): ReplyVersions {
  return { ...saved, versions: saved.versions.map(version => ({ ...version, messages: version.messages.map(message => (ids.has(message.id) ? change(message) : message)) })) };
}

/**
 * 這些檔案除了要刪的這幾則，還有沒有別處在用：
 * 掃整支手機存的每一段文字（設定、朋友圈、日記、頭像、聊天背景、收藏、別的聊天、其他版本的回覆…），找檔案編號。
 * 名單跟「殘留媒體」共用 data-management/modules.ts。有一處讀不到就丟錯，什麼都不刪。
 */
export async function mediaUsedElsewhere(refs: ReadonlySet<string>, ids: ReadonlySet<string>): Promise<Set<string>> {
  const used = new Set<string>();
  const wanted = new Map<string, string>();
  for (const ref of refs) {
    const id = ref.slice(MEDIA_STORE_PROTOCOL.length);
    if (id.match(MEDIA_ID)?.[0] === id) wanted.set(id, ref);
    else used.add(ref); // 編號認不出來就找不到誰在用，留著
  }
  if (wanted.size === 0) return used;
  await hydrateKvDb().catch(() => undefined);
  if (!isKvHydrated()) throw new Error("手機資料還沒讀完");
  const scan = (raw: string) => {
    if (!raw.includes("mc_")) return;
    for (const match of scannableSlice(raw).matchAll(MEDIA_ID)) {
      const ref = wanted.get(match[0]);
      if (ref) used.add(ref);
    }
  };
  await scanAllStorageStrings(scan, ["AiPhoneMediaCacheDB", "AiPhoneChatDB"], (key, value) => {
    if (!key.startsWith(REPLY_VERSIONS_PREFIX)) return value;
    const saved = parseReplyVersions(value);
    return saved ? JSON.stringify(mapVersionCopies(saved, ids, withoutMedia)) : value;
  });
  const scanMessage = (message: ChatMessage) => scanValueWithScanner(ids.has(message.id) ? withoutMedia(message) : message, scan);
  await chatDb.messages.each(scanMessage);
  await chatDb.sessions.each(row => scanValueWithScanner(row, scan));
  await chatDb.contacts.each(row => scanValueWithScanner(row, scan));
  // 還沒寫進手機的那幾則只在記憶體裡
  if (unsavedMessageCount() > 0) for (const session of loadChatSessions()) loadChatMessages(session.id).forEach(scanMessage);
  return used;
}

export type AlbumDeleteResult = {
  deleted: number;
  freedBytes: number;
  /** 訊息這邊刪了，檔案因為別處在用而留著的有幾個 */
  kept: number;
  failed: number;
};

/** 她按下確認才會跑。只動檔案：訊息、前後對話和記憶都不碰 */
export async function deleteAlbumMedia(sessionId: string, picked: ReadonlySet<string>): Promise<AlbumDeleteResult> {
  const result: AlbumDeleteResult = { deleted: 0, freedBytes: 0, kept: 0, failed: 0 };
  const targets: ChatMessage[] = [];
  for (const message of loadChatMessages(sessionId)) {
    if (!picked.has(message.id) || !albumItemOf(message)) continue;
    if (isChatImageRegenerating(message.id)) result.failed += 1; // 正在重新生成，等它好了再刪
    else targets.push(message);
  }
  if (targets.length === 0) return result;
  const refs = new Set(targets.flatMap(refsOf).filter(isMediaStoreRef));
  const used = await mediaUsedElsewhere(refs, new Set(targets.map(message => message.id)));

  // 同一個檔案在選起來的兩則裡都有：有一則沒刪成就不能動檔案，所以最後一則才刪
  const left = new Map<string, number>();
  for (const target of targets) for (const ref of new Set(refsOf(target))) left.set(ref, (left.get(ref) ?? 0) + 1);
  const nowIso = new Date().toISOString();
  const done = new Set<string>();
  const kept = new Set<string>();
  for (const target of targets) {
    const own = new Set(refsOf(target));
    const keep = new Set([...own].filter(ref => used.has(ref) || (left.get(ref) ?? 0) > 1));
    try {
      const freed = await cleanChatMedia(target, nowIso, keep, true);
      if (freed === null) { result.failed += 1; continue; }
      result.freedBytes += freed;
      done.add(target.id);
      for (const ref of own) {
        left.set(ref, (left.get(ref) ?? 1) - 1);
        if (used.has(ref)) kept.add(ref);
      }
    } catch {
      result.failed += 1;
    }
  }
  result.deleted = done.size;
  result.kept = kept.size;

  if (done.size > 0) {
    const saved = readReplyVersions(sessionId);
    if (saved?.versions.some(version => version.messages.some(message => done.has(message.id)))) {
      const mark = (message: ChatMessage): ChatMessage => {
        const bare = withoutMedia(message);
        return { ...bare, mediaData: { ...bare.mediaData, mediaCleanedAt: nowIso, mediaDeletedAt: nowIso } };
      };
      writeReplyVersions(sessionId, mapVersionCopies(saved, done, mark));
    }
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId } }));
  }
  return result;
}
