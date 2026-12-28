// lib/reply-count.ts — 回覆則數：線上聊天一次回覆最少、最多傳幾則。只有設定和要多說的那一行，回來多了少了都照收，不重送。
// 全部角色的存在聊天設定，單獨改的存在那個聊天室；沒存過就是不限。

import { findChatSessionById, loadChatAppSettings, type ChatSession } from "./chat-storage";

export type ReplyCountSettings = { limited?: boolean; min?: number; max?: number };
export const REPLY_COUNT_LIMIT = 20;
const DEFAULT = { min: 1, max: 3 };

/** 存著的不管缺什麼、寫壞什麼，都變成能用的一份 */
export function normalizeReplyCount(raw: unknown): Required<ReplyCountSettings> {
    const value = (raw && typeof raw === "object" ? raw : {}) as ReplyCountSettings;
    const within = (number: unknown, fallback: number) => typeof number === "number" && Number.isFinite(number)
        ? Math.min(REPLY_COUNT_LIMIT, Math.max(1, Math.trunc(number))) : fallback;
    const min = within(value.min, DEFAULT.min);
    return { limited: value.limited === true, min, max: Math.max(min, within(value.max, DEFAULT.max)) };
}

/** 這個聊天室現在用哪一份：單獨改過的優先 */
export function replyCountOf(session: Pick<ChatSession, "replyCount"> | null | undefined): Required<ReplyCountSettings> {
    return normalizeReplyCount(session?.replyCount ?? loadChatAppSettings().replyCount);
}

/** 不限就回空字串，提示詞一個字都不多 */
export function buildReplyCountRule(sessionId: string, group = false): string {
    const { limited, min, max } = replyCountOf(findChatSessionById(sessionId));
    if (!limited) return "";
    const range = min === max ? `${min} 則` : `${min} 到 ${max} 則`;
    return (group
        ? `這次回覆，每位開口的成員各自傳 ${range}訊息，各算各的，沒話說的成員可以不開口；`
        : `這次回覆一共傳 ${range}訊息；`)
        + "前面提到則數的地方以這裡為準。"
        + (min === max ? "" : "想說的少，就往最少靠。")
        + "禁止為了湊數把一句話拆碎，禁止灌水。";
}
