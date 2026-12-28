// lib/chat-search-text.ts — 「查詢聊天記錄」每一則顯示和拿來比對的字。收回的跟聊天室一樣，只看得到收回了。
import { getChatMessagePreview, type ChatMessage } from "./chat-storage";

const SCAN_LIMIT_FALLBACK = 1_000_000;

export function searchTextOf(msg: ChatMessage): string {
  if (msg.isRetracted) return getChatMessagePreview(msg);
  return (msg.content.trim() || getChatMessagePreview(msg)).trim();
}

export function searchHaystackOf(msg: ChatMessage, limit = SCAN_LIMIT_FALLBACK): string {
  if (msg.isRetracted) return getChatMessagePreview(msg);
  return [msg.content, getChatMessagePreview(msg), msg.mediaData?.label, msg.mediaData?.musicTitle, msg.mediaData?.xiaohongshuTitle, msg.mediaData?.giftName, msg.senderName]
    .map(value => String(value ?? "").slice(0, limit)).filter(Boolean).join("\n");
}
