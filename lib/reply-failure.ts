// lib/reply-failure.ts — 聊天裡「⚠️ 回覆失敗：…」那一行：同一時間只留最新的一行，下面放得上「重新生成」。
import { deleteChatMessagesByIds, loadChatMessages, pushChatMessage, type ChatMessage } from "./chat-storage";

/** 沒收到回覆的那幾種。不含：收到一半的、動作沒做成的、會自己再試或自己發生的（追發、主動聯絡、經期關心…） */
const REPLY_FAILED = /^\s*⚠️\s*(?:回覆失敗|沒有收到回覆|傳送失敗|重試失敗|後臺回覆失敗|上次的回覆還沒收到|這次沒有收到他說的話|這次的回覆沒有一段對得上)/;
export const isReplyFailureLine = (content: string | undefined): boolean => REPLY_FAILED.test(content ?? "");
export const isReplyFailure = (msg: Pick<ChatMessage, "role" | "content" | "mediaType" | "toolExecutionId">): boolean =>
    msg.role === "system" && (!msg.mediaType || msg.mediaType === "tool_notice") && !msg.toolExecutionId && isReplyFailureLine(msg.content);

/** 他上一次說話之後留下的失敗說明 */
export function openReplyFailures(sessionId: string): string[] {
    const all = loadChatMessages(sessionId);
    const since = all.map(item => item.role).lastIndexOf("assistant");
    return all.slice(since + 1).filter(isReplyFailure).map(item => item.id);
}

/** 記一行失敗；前面還留著的那行換掉，不累積。dropped 是換掉的那幾行 */
export function pushReplyFailure(sessionId: string, content: string, mediaType?: "tool_notice"): { message: ChatMessage; dropped: string[] } {
    const dropped = openReplyFailures(sessionId);
    if (dropped.length) deleteChatMessagesByIds(sessionId, dropped);
    return { message: pushChatMessage({ sessionId, role: "system", content, ...(mediaType ? { mediaType } : {}) }), dropped };
}

/** 失敗那行現在按得到「重新生成」嗎：它後面沒有人再說話才算 */
export function failureToRetry<T extends Pick<ChatMessage, "id" | "role" | "content" | "mediaType" | "toolExecutionId">>(messages: readonly T[]): T | null {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        if (isReplyFailure(messages[i])) return messages[i];
        if (messages[i].role !== "system") return null;
    }
    return null;
}
