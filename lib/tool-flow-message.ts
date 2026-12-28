// 用工具時夾在聊天裡的紀錄（呼叫、結果、提示、記憶確認）：不是誰說的話。
// 要拿「最近聊了什麼」的地方用這個跳過；聊天室和送給模型的歷史各有自己的規則。
import type { ChatMessage } from "./chat-storage";

const TOOL_FLOW_TYPES = new Set(["tool_call", "tool_result", "tool_notice", "memory_write_request"]);

export function isToolFlowMessage(m: Pick<ChatMessage, "role" | "content" | "mediaType" | "nativeToolCalls">): boolean {
    return m.role === "tool" || TOOL_FLOW_TYPES.has(m.mediaType ?? "") || Boolean(m.nativeToolCalls?.length && !m.content?.trim());
}
