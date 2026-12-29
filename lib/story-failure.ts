// 劇情生成失敗的那一行（系統訊息）。小手機接回來的線上聊天也是系統訊息，但那是內容，不算。
import type { StoryMessage, StoryRetry } from "./story-storage";

type StoryRow = Pick<StoryMessage, "id" | "role" | "rawContent" | "retry">;

export const STORY_PHONE_TRANSCRIPT_PREFIX = "【線上聊天";

export function isStoryFailureNotice(message: Pick<StoryMessage, "role" | "rawContent">): boolean {
  return message.role === "system" && !message.rawContent.startsWith(STORY_PHONE_TRANSCRIPT_PREFIX);
}

/** 最後停在失敗訊息、前面是使用者寫的那段：回傳那段的 id，重試就是替它再寫一次回應，不會多一句 */
export function storyRetryMessageId(messages: StoryRow[]): string | null {
  const last = messages[messages.length - 1];
  if (!last || !isStoryFailureNotice(last)) return null;
  const before = [...messages].reverse().find(message => !isStoryFailureNotice(message));
  return before?.role === "user" ? before.id : null;
}

/** 停在失敗訊息時，重新生成要做什麼；不知道該怎麼再做就回 null，不放按鈕 */
export function storyRetryPlan(messages: StoryRow[], autoStartRetry?: string): StoryRetry | null {
  const last = messages[messages.length - 1];
  if (!last || !isStoryFailureNotice(last)) return null;
  const saved = last.retry;
  if (saved && "msgId" in saved && messages.some(message => message.id === saved.msgId)) return saved;
  if (saved && "auto" in saved && autoStartRetry?.trim()) return saved;
  const asked = storyRetryMessageId(messages);
  if (asked) return { msgId: asked, keepSelf: false, resumeCut: false };
  // 以前留下的：一段都還沒寫，就是開場沒成
  return autoStartRetry?.trim() && messages.every(isStoryFailureNotice) ? { auto: true } : null;
}

/** 拿掉結尾連著的失敗訊息；中間的、線上聊天的都不動 */
export function withoutTrailingFailures<T extends Pick<StoryMessage, "role" | "rawContent">>(messages: T[]): T[] {
  let end = messages.length;
  while (end > 0 && isStoryFailureNotice(messages[end - 1])) end -= 1;
  return end === messages.length ? messages : messages.slice(0, end);
}
