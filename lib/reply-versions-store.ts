// lib/reply-versions-store.ts — 重新生成留下的舊版本放在哪。
// 沒選中的版本不進聊天紀錄，只放在這裡，所以提示詞、記憶、搜尋、匯出、通知、清單本來就讀不到它。
// 每個聊天室只留最近重新生成的那一輪，一輪最多幾版見 reply-versions.ts。這支只管讀寫，不依賴聊天紀錄。

import { DELETED_PREVIEW } from "./chat-line-notes";
import { kvGet, kvRemove, kvSet, registerDynamicPrefix } from "./kv-db";
import { clearReplaced } from "./replaced-replies";
import type { ChatMessage } from "./chat-storage";
import type { FeelingRecord } from "./feeling-aftermath";
import type { FutureLetter } from "./future-letters";

export const REPLY_VERSIONS_PREFIX = "float_reply_versions_v1:";
registerDynamicPrefix(REPLY_VERSIONS_PREFIX);
/** 他在回覆裡順便發了朋友圈、傳了訊息到別處的時間：訊息上看不出來，另外記 */
export const REPLY_ACTIONS_PREFIX = "float_reply_actions_v1:";
registerDynamicPrefix(REPLY_ACTIONS_PREFIX);
const KEEP_ACTIONS = 20;

/** 不能切換的原因 */
export type VersionLock = "action" | "memory" | "cloud";
export const VERSION_LOCK_TEXT: Record<VersionLock, string> = {
    action: "這輪他有做別的事（收錢、寄信這類），不能切換",
    memory: "這輪已經整理進記憶，不能切換",
    cloud: "這個聊天有接微信，不能切換",
};
export type ReplyVersion = {
    messages: ChatMessage[];
    /** 這一版從什麼時候開始算（之後做的事算它的） */
    from: string;
    lock?: VersionLock;
    /** 這一版記下的情緒餘波（feeling-aftermath.ts） */
    feelings?: FeelingRecord[];
};
export type ReplyVersions = {
    /** 這一輪前面那則；這一輪就是開頭時是空的 */
    anchorId: string;
    current: number;
    versions: ReplyVersion[];
    /** 正在重新生成：沒生出來（失敗、停止、App 被關掉）就照這份放回去 */
    pending?: { at: string; removed: ChatMessage[]; /** 一起收走的信 */ letters?: FutureLetter[] };
};

const cache = new Map<string, { raw: string; value: ReplyVersions | null }>();

export function parseReplyVersions(raw: string): ReplyVersions | null {
    try {
        const saved = JSON.parse(raw) as ReplyVersions;
        if (saved && Array.isArray(saved.versions) && saved.versions.length > 0 && saved.versions.every(item => Array.isArray(item?.messages)) && saved.versions[saved.current]) return saved;
    } catch { /* 壞掉當作沒有 */ }
    return null;
}

export function readReplyVersions(sessionId: string): ReplyVersions | null {
    const raw = kvGet(REPLY_VERSIONS_PREFIX + sessionId);
    if (!raw) return null;
    const known = cache.get(sessionId);
    if (known?.raw === raw) return known.value;
    const value = parseReplyVersions(raw);
    cache.set(sessionId, { raw, value });
    return value;
}

export function writeReplyVersions(sessionId: string, value: ReplyVersions | null): void {
    if (value) kvSet(REPLY_VERSIONS_PREFIX + sessionId, JSON.stringify(value));
    else if (kvGet(REPLY_VERSIONS_PREFIX + sessionId) !== null) kvRemove(REPLY_VERSIONS_PREFIX + sessionId);
}

/** 這一版的訊息：編號一樣，或同一次回覆（改過回覆內容時編號會換） */
export function ownsMessage(version: ReplyVersion, message: Pick<ChatMessage, "id" | "responseBatchId" | "responseRoundId">): boolean {
    return version.messages.some(item => item.id === message.id
        || Boolean(item.responseBatchId && item.responseBatchId === message.responseBatchId)
        || Boolean(item.responseRoundId && item.responseRoundId === message.responseRoundId));
}

/** 刪了選中的那一版裡的訊息：其他版本一起刪。重新生成時自己拿掉的不算。 */
export function forgetReplyVersions(sessionId: string, deleted: readonly ChatMessage[]): void {
    const saved = readReplyVersions(sessionId);
    if (!saved || saved.pending) return;
    if (deleted.some(message => ownsMessage(saved.versions[saved.current], message))) writeReplyVersions(sessionId, null);
}

/** 沒選中的版本引用過的話，後來被收回、改掉、刪掉：引用框裡的字跟著改，切回去才不會又露出原文 */
export function syncVersionQuotes(sessionId: string, quoted: ReadonlySet<string>, preview: string): void {
    const saved = readReplyVersions(sessionId);
    if (!saved) return;
    // 重新生成時自己拿掉的那幾則還會放回來，不算刪掉
    const own = new Set([...saved.versions.flatMap(item => item.messages), ...(saved.pending?.removed ?? [])].map(item => item.id));
    let changed = false;
    const fix = (message: ChatMessage): ChatMessage => {
        const id = message.mediaData?.quoteMessageId;
        if (!id || !quoted.has(id) || (preview === DELETED_PREVIEW && own.has(id)) || message.mediaData!.quotePreview === preview) return message;
        changed = true;
        return { ...message, mediaData: { ...message.mediaData, quotePreview: preview } };
    };
    const next: ReplyVersions = { ...saved, versions: saved.versions.map(item => ({ ...item, messages: item.messages.map(fix) })), ...(saved.pending ? { pending: { ...saved.pending, removed: saved.pending.removed.map(fix) } } : {}) };
    if (changed) writeReplyVersions(sessionId, next);
}

/** 聊天紀錄清空、聊天室刪掉 */
export function clearReplyVersions(sessionId: string): void {
    writeReplyVersions(sessionId, null);
    clearReplaced(sessionId);
    if (kvGet(REPLY_ACTIONS_PREFIX + sessionId) !== null) kvRemove(REPLY_ACTIONS_PREFIX + sessionId);
}

export function noteReplyAction(sessionId: string): void {
    kvSet(REPLY_ACTIONS_PREFIX + sessionId, JSON.stringify([...replyActionTimes(sessionId), new Date().toISOString()].slice(-KEEP_ACTIONS)));
}
export function replyActionTimes(sessionId: string): string[] {
    try {
        const saved: unknown = JSON.parse(kvGet(REPLY_ACTIONS_PREFIX + sessionId) ?? "[]");
        return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : [];
    } catch { return []; }
}
