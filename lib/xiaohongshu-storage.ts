import { currentDefaultName } from "./old-default-names";
import { clipText } from "./clip-text";
import { halfWidthDigits } from "./number-draft";
import { toLegacyXiaohongshuWording, XIAOHONGSHU_FACTORY_UPGRADES } from "./preset-factory-compat";
import { guardBrokenSave } from "./keep-broken-copy";
import { registerKvMigration } from "./kv-db";
import { resolveUserIdentity } from "./settings-storage";
import {
  DEFAULT_XIAOHONGSHU_PROFILE,
  DEFAULT_XIAOHONGSHU_SETTINGS,
  XIAOHONGSHU_TAG_COUNT_MAX,
  XIAOHONGSHU_TAG_MAX,
  XIAOHONGSHU_TITLE_MAX,
  type XiaohongshuAccount,
  type XiaohongshuComment,
  type XiaohongshuNotification,
  type XiaohongshuNote,
  type XiaohongshuSettings,
  type XiaohongshuSocialGraph,
  type XiaohongshuState,
  type XiaohongshuUserInteractions,
  type XiaohongshuUserPostInput,
  type XiaohongshuUserProfile,
} from "./xiaohongshu-types";

const XHS_STATE_KEY = "ai_phone_xiaohongshu_state_v1";
/** 整份讀不懂的存檔原文 */
const XHS_UNREADABLE_KEY = "ai_phone_xiaohongshu_unreadable_v1";
const LEGACY_DEFAULT_NICKNAME = "我";
const LEGACY_DEFAULT_GENDER = "未設定";

registerKvMigration(XHS_STATE_KEY);
registerKvMigration(XHS_UNREADABLE_KEY);

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return `${prefix}_${crypto.randomUUID()}`;
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/** 照「看得到的字」算上限：表情算一個字，不會被切成半個 */
export function clipXiaohongshuText(text: string, max: number): string {
  return text.length <= max ? text : Array.from(text).slice(0, max).join("");
}

function cleanText(value: unknown, maxLength: number): string {
  return clipXiaohongshuText(String(value ?? "")
    .replace(/\u0000/g, "")
    .trim(), maxLength);
}

function hashString(value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
}

export function makeXiaohongshuNpcId(name: string): string {
  const normalized = cleanText(name, 60) || "小紅書使用者";
  return `npc_${hashString(normalized)}`;
}

/** 使用者自己打的字：打了反斜線 n 就是那兩個字 */
function cleanTyped(value: unknown, maxLength: number): string {
  return cleanText(value, maxLength)
    .replace(/\r\n?/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n");
}

/** 模型寫的字：字面上的 \n 當換行 */
function cleanMultiline(value: unknown, maxLength: number): string {
  return cleanTyped(cleanText(value, maxLength).replace(/\\n/g, "\n"), maxLength);
}

/** 讀「1,200／１２００／1.2萬／1萬2／1萬2000／2千300／12 likes」；讀不出數字回 null */
export function readXiaohongshuCount(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? Math.max(0, Math.round(value)) : null;
  const text = halfWidthDigits(String(value ?? "")).replace(/[,，\s]/g, "");
  const united = /(-?\d+(?:\.\d+)?)([wW萬kK千])(?:(\d+(?:\.\d+)?)([kK千百])?)?/.exec(text);
  if (united) {
    const [, main, unit, tail, tailUnit] = united;
    const base = /[wW萬]/.test(unit) ? 10000 : 1000;
    // 「1萬2」是一萬二，「1萬2000」照字面加
    const tailScale = tailUnit === "百" ? 100 : tailUnit ? 1000 : tail?.length === 1 ? base / 10 : 1;
    return Math.max(0, Math.round(Number(main) * base + Number(tail ?? 0) * tailScale));
  }
  const digits = text.replace(/[^\d.-]/g, "");
  const parsed = digits ? Number(digits) : Number.NaN;
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : null;
}

function numberOr(value: unknown, fallback: number): number {
  return readXiaohongshuCount(value) ?? fallback;
}

function optionalPositiveNumber(value: unknown): number | undefined {
  const parsed = numberOr(value, 0);
  return parsed > 0 ? parsed : undefined;
}

export function splitXiaohongshuTags(text: string): string[] {
  return text.split(/[,，、#\s]+/).filter(Boolean);
}

function normalizeTags(value: unknown): string[] {
  const items = Array.isArray(value) ? value : typeof value === "string" ? splitXiaohongshuTags(value) : [];
  return Array.from(new Set(items.map(item => cleanText(item, XIAOHONGSHU_TAG_MAX)).filter(Boolean))).slice(0, XIAOHONGSHU_TAG_COUNT_MAX);
}

/** 她打的標題和標籤離上限多近：還遠是空字串；over＝存的時候會被截掉，先不能發布 */
export function readXiaohongshuDraftLimits(title: string, tagText: string): { title: string; tags: string; over: boolean } {
  const lengthOf = (text: string) => Array.from(text).length;
  const titleLeft = XIAOHONGSHU_TITLE_MAX - lengthOf(title.trim());
  const tags = Array.from(new Set(splitXiaohongshuTags(tagText)));
  const tagsLeft = XIAOHONGSHU_TAG_COUNT_MAX - tags.length;
  const longest = tags.reduce((left, tag) => lengthOf(tag) > lengthOf(left) ? tag : left, "");
  const tagLeft = XIAOHONGSHU_TAG_MAX - lengthOf(longest);
  const longName = `「${clipXiaohongshuText(longest, 6)}…」`;
  const notes = [
    tagsLeft < 0 ? `標籤最多 ${XIAOHONGSHU_TAG_COUNT_MAX} 個，多了 ${-tagsLeft} 個，刪掉才能發布`
      : tagsLeft === 0 ? `標籤已經 ${XIAOHONGSHU_TAG_COUNT_MAX} 個，到上限了`
        : tagsLeft === 1 ? "標籤還能加 1 個" : "",
    tagLeft < 0 ? `標籤${longName}最多 ${XIAOHONGSHU_TAG_MAX} 字，超過 ${-tagLeft} 字，刪短才能發布`
      : tagLeft === 0 ? `標籤${longName}已經 ${XIAOHONGSHU_TAG_MAX} 字，到上限了`
        : tagLeft <= 3 ? `標籤${longName}還能打 ${tagLeft} 字` : "",
  ];
  return {
    title: titleLeft < 0 ? `標題最多 ${XIAOHONGSHU_TITLE_MAX} 字，超過 ${-titleLeft} 字，刪短才能發布`
      : titleLeft === 0 ? `標題已經 ${XIAOHONGSHU_TITLE_MAX} 字，到上限了`
        : titleLeft <= 10 ? `標題還能打 ${titleLeft} 字` : "",
    tags: notes.filter(Boolean).join("；"),
    over: titleLeft < 0 || tagsLeft < 0 || tagLeft < 0,
  };
}

function normalizeNameList(value: unknown): string[] {
  const items = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,，、\n]+/)
      : [];
  return Array.from(new Set(items.map(item => cleanText(item, 24)).filter(Boolean))).slice(0, 2);
}

function normalizeIdList(value: unknown): string[] {
  const items = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,，、\n]+/)
      : [];
  return Array.from(new Set(items.map(item => cleanText(item, 180)).filter(Boolean)));
}

export function parseXiaohongshuNotificationCount(text: string): number {
  const match = halfWidthDigits(text).match(/等\s*([0-9][\d.,，]*\s*(?:[kKwW萬千]\s*(?:\d+[千百]?)?)?)\s*人/);
  return match ? Math.max(1, numberOr(match[1], 1)) : 1;
}

function getDefaultXiaohongshuProfile(): XiaohongshuUserProfile {
  const identity = resolveUserIdentity(undefined, "xiaohongshu") ?? resolveUserIdentity();
  return {
    ...DEFAULT_XIAOHONGSHU_PROFILE,
    nickname: cleanText(identity?.name, 40) || DEFAULT_XIAOHONGSHU_PROFILE.nickname,
    gender: DEFAULT_XIAOHONGSHU_PROFILE.gender,
  };
}

export function normalizeXiaohongshuProfile(raw: unknown): XiaohongshuUserProfile {
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const defaults = getDefaultXiaohongshuProfile();
  const nickname = cleanText(record.nickname, 40);
  const gender = cleanText(record.gender, 20);
  return {
    nickname: !nickname || nickname === LEGACY_DEFAULT_NICKNAME ? defaults.nickname : nickname,
    handle: cleanText(record.handle, 40) || defaults.handle,
    ipLocation: cleanText(record.ipLocation ?? record.ip_location, 40) || defaults.ipLocation,
    // 清空簽名也是一種填法；只有舊資料沒這一欄才用預設
    signature: typeof (record.signature ?? record.bio) === "string" ? cleanTyped(record.signature ?? record.bio, 160) : defaults.signature,
    gender: !gender || gender === LEGACY_DEFAULT_GENDER ? defaults.gender : gender,
    followingCount: numberOr(record.followingCount ?? record.following_count, defaults.followingCount),
    followerCount: numberOr(record.followerCount ?? record.follower_count, defaults.followerCount),
    likedAndSavedCount: numberOr(record.likedAndSavedCount ?? record.liked_and_saved_count, defaults.likedAndSavedCount),
    coverImageAssetId: cleanText(record.coverImageAssetId ?? record.cover_image_asset_id, 160) || defaults.coverImageAssetId,
  };
}

/** [現在的字, 上一版出廠的字]：用來把存著的舊出廠行對回現在這行 */
const NPC_WORDS: ReadonlyArray<readonly [string, string]> = [
  ["離題", "跑題"], ["硬槓", "抬槓"], ["說到我心坎裡了", "說到我心趴上了"], ["不寫長篇大論", "不寫小作文"], ["、小小吐槽、", "、輕懟、"],
  ["也不要用「原PO」「樓主」", "也不要用「樓主」"], ["誇原PO", "誇樓主"], ["吹捧原PO", "吹捧樓主"], ["- 私訊也要口語自然", "- 私信也要口語自然"],
  ["針對對方那句話自然", "接住對方的具體那句話自然"],
];
/** 全部退回最早那版的字，兩邊都退了再比：中間哪一版存的都對得上 */
export const olderNpcLine = (line: string): string => toLegacyXiaohongshuWording(NPC_WORDS.reduce((text, [now, old]) => text.split(now).join(old), line));

/** 存檔裡的提示詞：整行仍是舊出廠用字才換新，使用者改過的行原樣保留 */
function readNpcPrompt(value: unknown, fallback: string): string {
  const saved = cleanMultiline(value, 8000);
  if (!saved) return fallback;
  const now = new Map(fallback.split("\n").map(line => [olderNpcLine(line), line]));
  return saved.split("\n").map(line => now.get(olderNpcLine(XIAOHONGSHU_FACTORY_UPGRADES.get(line) ?? line)) ?? line).join("\n");
}

export function normalizeXiaohongshuSettings(raw: unknown): XiaohongshuSettings {
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const participantCharacterIds = Array.isArray(record.participantCharacterIds)
    ? record.participantCharacterIds.map(id => cleanText(id, 120)).filter(Boolean)
    : [];
  const probability = numberOr(record.sendToCharacterProbability, DEFAULT_XIAOHONGSHU_SETTINGS.sendToCharacterProbability);
  const npcFeedPrompt = readNpcPrompt(record.npcFeedPrompt, DEFAULT_XIAOHONGSHU_SETTINGS.npcFeedPrompt);
  return {
    bilingualTranslationEnabled: record.bilingualTranslationEnabled !== false,
    collapseBilingualTranslation: record.collapseBilingualTranslation !== false,
    bilingualTranslationPrompt: cleanMultiline(record.bilingualTranslationPrompt, 8000) || DEFAULT_XIAOHONGSHU_SETTINGS.bilingualTranslationPrompt,
    npcIdentityGuardPrompt: readNpcPrompt(record.npcIdentityGuardPrompt, DEFAULT_XIAOHONGSHU_SETTINGS.npcIdentityGuardPrompt),
    // 只換掉還沒有「附近」那版的出廠提示詞；使用者自己寫的照留
    npcFeedPrompt: npcFeedPrompt.startsWith(DEFAULT_XIAOHONGSHU_SETTINGS.npcFeedPrompt.split("\n")[0]) && !npcFeedPrompt.includes("附近")
      ? DEFAULT_XIAOHONGSHU_SETTINGS.npcFeedPrompt
      : npcFeedPrompt,
    npcUserPostReactionPrompt: readNpcPrompt(record.npcUserPostReactionPrompt, DEFAULT_XIAOHONGSHU_SETTINGS.npcUserPostReactionPrompt),
    npcCommentReplyPrompt: readNpcPrompt(record.npcCommentReplyPrompt, DEFAULT_XIAOHONGSHU_SETTINGS.npcCommentReplyPrompt),
    npcMoreCommentsPrompt: readNpcPrompt(record.npcMoreCommentsPrompt, DEFAULT_XIAOHONGSHU_SETTINGS.npcMoreCommentsPrompt),
    npcDmReplyPrompt: readNpcPrompt(record.npcDmReplyPrompt, DEFAULT_XIAOHONGSHU_SETTINGS.npcDmReplyPrompt),
    participantCharacterIds: Array.from(new Set(participantCharacterIds)),
    sendToCharacterProbability: Math.max(0, Math.min(100, probability)),
  };
}

export function normalizeXiaohongshuUserInteractions(raw: unknown): XiaohongshuUserInteractions {
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  return {
    likedNoteIds: normalizeIdList(record.likedNoteIds ?? record.liked_note_ids),
    savedNoteIds: normalizeIdList(record.savedNoteIds ?? record.saved_note_ids),
    commentedNoteIds: normalizeIdList(record.commentedNoteIds ?? record.commented_note_ids),
  };
}

function normalizeXiaohongshuAccount(raw: unknown): XiaohongshuAccount | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const type = record.type === "user" || record.type === "character" || record.type === "npc" ? record.type : "npc";
  const name = cleanText(record.name ?? record.authorName ?? record.nickname, 60);
  if (!name) return null;
  const id = cleanText(record.id ?? record.authorId ?? record.author_id, 120) || (type === "npc" ? makeXiaohongshuNpcId(name) : type);
  return {
    type,
    id,
    name,
    avatar: cleanText(record.avatar, 500) || undefined,
    followedAt: typeof record.followedAt === "string" ? record.followedAt : new Date().toISOString(),
  };
}

function dedupeAccounts(accounts: XiaohongshuAccount[]): XiaohongshuAccount[] {
  const seen = new Set<string>();
  return accounts.filter((account) => {
    const key = `${account.type}:${account.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function normalizeXiaohongshuSocialGraph(raw: unknown): XiaohongshuSocialGraph {
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const following = Array.isArray(record.following)
    ? record.following.map(normalizeXiaohongshuAccount).filter((account): account is XiaohongshuAccount => Boolean(account))
    : [];
  const followers = Array.isArray(record.followers)
    ? record.followers.map(normalizeXiaohongshuAccount).filter((account): account is XiaohongshuAccount => Boolean(account))
    : [];
  return {
    following: dedupeAccounts(following),
    followers: dedupeAccounts(followers),
  };
}

export function normalizeXiaohongshuComment(raw: unknown, fallbackNoteId = ""): XiaohongshuComment | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const noteId = cleanText(record.noteId ?? record.note_id, 160) || fallbackNoteId;
  const text = (record.authorType === "user" ? cleanTyped : cleanMultiline)(record.text ?? record.content ?? record.body, 600);
  const authorName = cleanText(record.authorName ?? record.author_name, 60);
  if (!noteId || !text || !authorName) return null;
  const id = cleanText(record.id, 180) || makeId("xhs_comment");
  const createdAt = typeof record.createdAt === "string" ? record.createdAt : new Date().toISOString();
  return {
    id,
    noteId,
    authorType: record.authorType === "user" || record.authorType === "character" ? record.authorType : "npc",
    authorId: cleanText(record.authorId ?? record.author_id, 120) || makeXiaohongshuNpcId(authorName),
    authorName,
    text,
    replyTo: cleanText(record.replyTo ?? record.reply_to, 80) || undefined,
    replyToCommentId: cleanText(record.replyToCommentId ?? record.reply_to_comment_id, 180) || undefined,
    likeCount: numberOr(record.likeCount ?? record.like_count, 0),
    dislikeCount: numberOr(record.dislikeCount ?? record.dislike_count, 0),
    liked: record.liked === true,
    disliked: record.disliked === true,
    createdAt,
    unread: record.unread === true,
  };
}

function normalizeAssetIdList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids = value.map(id => cleanText(id, 160)).filter(Boolean);
  return ids.length > 0 ? ids : undefined;
}

export function normalizeXiaohongshuNote(raw: unknown): XiaohongshuNote | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id = cleanText(record.id, 160) || makeId("xhs_note");
  const title = currentDefaultName(cleanText(record.title, XIAOHONGSHU_TITLE_MAX));
  const body = (record.source === "user" ? cleanTyped : cleanMultiline)(record.body ?? record.content ?? record.text, 3000);
  const authorName = currentDefaultName(cleanText(record.authorName ?? record.author_name, 60));
  if (!title && !body) return null;
  const comments = Array.isArray(record.comments)
    ? record.comments.map(comment => normalizeXiaohongshuComment(comment, id)).filter((comment): comment is XiaohongshuComment => Boolean(comment))
    : [];
  const createdAt = typeof record.createdAt === "string" ? record.createdAt : new Date().toISOString();
  return {
    id,
    type: record.type === "video" ? "video" : "post",
    feedScope: record.feedScope === "nearby" || record.feed_scope === "nearby" ? "nearby" : "discover",
    source: record.source === "user" || record.source === "character" ? record.source : "npc",
    authorId: cleanText(record.authorId ?? record.author_id, 120) || makeXiaohongshuNpcId(authorName || "小紅書使用者"),
    authorName: authorName || "小紅書使用者",
    title: title || clipText(body, 18) || "未命名筆記",
    body,
    videoDescription: cleanMultiline(record.videoDescription ?? record.video_description, 500) || undefined,
    coverIcon: cleanText(record.coverIcon ?? record.cover_icon, 8) || "✦",
    tone: record.tone === "mist" || record.tone === "blush" || record.tone === "graphite" ? record.tone : "ivory",
    tags: normalizeTags(record.tags),
    likeCount: numberOr(record.likeCount ?? record.like_count, 0),
    saveCount: numberOr(record.saveCount ?? record.save_count, 0),
    commentCount: Math.max(numberOr(record.commentCount ?? record.comment_count, comments.length), comments.length),
    liked: record.liked === true,
    saved: record.saved === true,
    recentLikeNames: normalizeNameList(record.recentLikeNames ?? record.recent_like_names),
    recentSaveNames: normalizeNameList(record.recentSaveNames ?? record.recent_save_names),
    comments,
    likedByCharacterIds: Array.isArray(record.likedByCharacterIds) ? normalizeIdList(record.likedByCharacterIds) : undefined,
    savedByCharacterIds: Array.isArray(record.savedByCharacterIds) ? normalizeIdList(record.savedByCharacterIds) : undefined,
    imageAssetId: cleanText(record.imageAssetId ?? record.image_asset_id, 160) || undefined,
    imageAssetIds: normalizeAssetIdList(record.imageAssetIds ?? record.image_asset_ids),
    imageDescription: (record.source === "user" ? cleanTyped : cleanMultiline)(record.imageDescription ?? record.image_description, 500) || undefined,
    imageWidth: optionalPositiveNumber(record.imageWidth ?? record.image_width),
    imageHeight: optionalPositiveNumber(record.imageHeight ?? record.image_height),
    imageCompressedAt: typeof record.imageCompressedAt === "string" ? record.imageCompressedAt : undefined,
    imageCleanedAt: typeof record.imageCleanedAt === "string" ? record.imageCleanedAt : undefined,
    createdAt,
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : createdAt,
  };
}

function normalizeNotification(raw: unknown): XiaohongshuNotification | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const text = record.direction === "outgoing" ? cleanTyped(record.text, Infinity) : cleanMultiline(record.text, 600);
  const actorName = cleanText(record.actorName ?? record.actor_name, 60);
  if (!text || !actorName) return null;
  const type = record.type === "save" || record.type === "comment" || record.type === "dm" || record.type === "follow"
    ? record.type
    : "like";
  const createdAt = typeof record.createdAt === "string" ? record.createdAt : new Date().toISOString();
  const parsedCount = numberOr(
    record.count ?? record.actorCount ?? record.actor_count,
    type === "like" || type === "save" ? parseXiaohongshuNotificationCount(text) : 1,
  );
  return {
    id: cleanText(record.id, 160) || makeId("xhs_notice"),
    type,
    noteId: cleanText(record.noteId ?? record.note_id, 160) || undefined,
    commentId: cleanText(record.commentId, 180) || undefined,
    actorName,
    text,
    count: type === "like" || type === "save" ? Math.max(1, Math.round(parsedCount)) : undefined,
    thumbnailText: cleanText(record.thumbnailText ?? record.thumbnail_text, 80) || undefined,
    direction: record.direction === "outgoing" ? "outgoing" : record.direction === "incoming" ? "incoming" : undefined,
    threadId: cleanText(record.threadId ?? record.thread_id, 180) || undefined,
    threadName: cleanText(record.threadName ?? record.thread_name, 60) || undefined,
    unread: record.unread !== false,
    createdAt,
  };
}

export function createDefaultXiaohongshuState(): XiaohongshuState {
  return {
    profile: getDefaultXiaohongshuProfile(),
    settings: { ...DEFAULT_XIAOHONGSHU_SETTINGS, participantCharacterIds: [] },
    notes: [],
    feedHiddenNoteIds: [],
    notifications: [],
    userInteractions: normalizeXiaohongshuUserInteractions(null),
    socialGraph: normalizeXiaohongshuSocialGraph(null),
    updatedAt: new Date().toISOString(),
  };
}

/** 外層格式不對的照樣盡量讀，whole 是 false；完全讀不懂會丟錯 */
function readState(raw: string): { state: XiaohongshuState; whole: boolean } {
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  const notes = Array.isArray(parsed.notes)
    ? parsed.notes.map(normalizeXiaohongshuNote).filter((note): note is XiaohongshuNote => Boolean(note))
    : [];
  const noteSourceById = new Map(notes.map(note => [note.id, note.source]));
  const notifications = Array.isArray(parsed.notifications)
    ? parsed.notifications
      .map(normalizeNotification)
      .filter((notice): notice is XiaohongshuNotification => Boolean(notice))
      .filter((notice) => {
        if (!notice.noteId) return true;
        const source = noteSourceById.get(notice.noteId);
        return !source || source === "user";
      })
    : [];
  const rawInteractions = parsed.userInteractions ?? parsed.user_interactions;
  const userInteractions = normalizeXiaohongshuUserInteractions(rawInteractions);
  if (!rawInteractions) {
    userInteractions.likedNoteIds = notes.filter(note => note.liked).map(note => note.id);
    userInteractions.savedNoteIds = notes.filter(note => note.saved).map(note => note.id);
    userInteractions.commentedNoteIds = notes.filter(note => note.comments.some(comment => comment.authorType === "user")).map(note => note.id);
  }
  const state = {
    profile: normalizeXiaohongshuProfile(parsed.profile),
    settings: normalizeXiaohongshuSettings(parsed.settings),
    notes,
    feedHiddenNoteIds: normalizeIdList(parsed.feedHiddenNoteIds ?? parsed.feed_hidden_note_ids),
    notifications,
    userInteractions,
    socialGraph: normalizeXiaohongshuSocialGraph(parsed.socialGraph ?? parsed.social_graph),
    updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
  };
  const whole = Array.isArray(parsed.notes) && parsed.notes.every(note => note && typeof note === "object")
    && (parsed.notifications === undefined || Array.isArray(parsed.notifications));
  return { state, whole };
}

const stateSave = guardBrokenSave({ key: XHS_STATE_KEY, copyKey: XHS_UNREADABLE_KEY, readable: raw => readState(raw).whole, what: "小紅書" });

export function loadXiaohongshuState(): XiaohongshuState {
  if (typeof window === "undefined") return createDefaultXiaohongshuState();
  try {
    const raw = stateSave.read();
    if (!raw) return createDefaultXiaohongshuState();
    const { state, whole } = readState(raw);
    if (whole) stateSave.ok(raw);
    return state;
  } catch {
    return createDefaultXiaohongshuState();
  }
}

export function saveXiaohongshuState(state: XiaohongshuState): XiaohongshuState {
  const next = { ...state, updatedAt: new Date().toISOString() };
  stateSave.write(JSON.stringify(next));
  return next;
}

export function createUserXiaohongshuNote(input: XiaohongshuUserPostInput, profile: XiaohongshuUserProfile): XiaohongshuNote {
  const now = new Date().toISOString();
  const imageAssetIds = (input.images && input.images.length > 0)
    ? input.images.map(img => img.assetId).filter((id): id is string => Boolean(id))
    : (input.image?.assetId ? [input.image.assetId] : undefined);
  const primaryImage = input.images?.[0] || input.image;
  return {
    id: makeId("xhs_user_note"),
    type: "post",
    source: "user",
    authorId: "user",
    authorName: profile.nickname || "我",
    title: cleanText(input.title, XIAOHONGSHU_TITLE_MAX) || clipText(cleanTyped(input.body, 120), 24) || "新的筆記",
    body: cleanTyped(input.body, 3000),
    coverIcon: (imageAssetIds && imageAssetIds.length > 0) || input.image?.assetId ? "▧" : "✎",
    tone: "ivory",
    tags: normalizeTags(input.tags),
    likeCount: 0,
    saveCount: 0,
    commentCount: 0,
    liked: false,
    saved: false,
    recentLikeNames: [],
    recentSaveNames: [],
    comments: [],
    imageAssetId: primaryImage?.assetId,
    imageAssetIds: imageAssetIds && imageAssetIds.length > 0 ? imageAssetIds : undefined,
    imageDescription: cleanTyped(primaryImage?.description, 500) || undefined,
    imageWidth: optionalPositiveNumber(primaryImage?.width),
    imageHeight: optionalPositiveNumber(primaryImage?.height),
    createdAt: now,
    updatedAt: now,
  };
}

export function makeXiaohongshuComment(input: {
  noteId: string;
  authorType: "user" | "npc" | "character";
  authorId: string;
  authorName: string;
  text: string;
  replyTo?: string;
  replyToCommentId?: string;
  unread?: boolean;
}): XiaohongshuComment {
  return {
    id: makeId("xhs_comment"),
    noteId: input.noteId,
    authorType: input.authorType,
    authorId: input.authorId || (input.authorType === "npc" ? makeXiaohongshuNpcId(input.authorName) : input.authorType),
    authorName: cleanText(input.authorName, 60) || "小紅書使用者",
    text: (input.authorType === "user" ? cleanTyped : cleanMultiline)(input.text, 600),
    replyTo: cleanText(input.replyTo, 80) || undefined,
    replyToCommentId: cleanText(input.replyToCommentId, 180) || undefined,
    likeCount: 0,
    dislikeCount: 0,
    liked: false,
    disliked: false,
    createdAt: new Date().toISOString(),
    unread: input.unread === true,
  };
}

export function makeXiaohongshuNotification(input: Omit<XiaohongshuNotification, "id" | "createdAt">): XiaohongshuNotification {
  return {
    ...input,
    id: makeId("xhs_notice"),
    createdAt: new Date().toISOString(),
  };
}

export function addNames(existing: string[], names: string[]): string[] {
  return Array.from(new Set([...names, ...existing].map(name => cleanText(name, 24)).filter(Boolean))).slice(0, 2);
}
