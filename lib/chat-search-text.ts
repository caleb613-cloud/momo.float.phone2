// lib/chat-search-text.ts — 「查詢聊天記錄」每一則顯示和拿來比對的字。收回的跟聊天室一樣，只看得到收回了。
import { getChatMessagePreview, getSystemInstructionDisplayContent, isSystemInstructionMessage, type ChatMessage } from "./chat-storage";

const SCAN_LIMIT_FALLBACK = 1_000_000;

/** 通知裡只給他看的那段不顯示、也不給搜 */
const shownContent = (msg: ChatMessage) => isSystemInstructionMessage(msg) || msg.mediaData?.letterEvent ? getSystemInstructionDisplayContent(msg.content) : msg.content;

export function searchTextOf(msg: ChatMessage): string {
  if (msg.isRetracted) return getChatMessagePreview(msg);
  return (shownContent(msg).trim() || getChatMessagePreview(msg)).trim();
}

export function searchHaystackOf(msg: ChatMessage, limit = SCAN_LIMIT_FALLBACK): string {
  if (msg.isRetracted) return getChatMessagePreview(msg);
  return [shownContent(msg), getChatMessagePreview(msg), msg.mediaData?.label, msg.mediaData?.musicTitle, msg.mediaData?.xiaohongshuTitle, msg.mediaData?.giftName, msg.senderName]
    .map(value => String(value ?? "").slice(0, limit)).filter(Boolean).join("\n");
}
