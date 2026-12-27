// lib/chat-info-return.ts — 從聊天資訊跳去別的 App 再返回時，回到同一間聊天的資訊頁、同一個捲動位置。
// 去：記下聊天和位置；目標頁按返回時標成「要回去」；聊天室重新打開時讀一次就清掉。
type ChatInfoReturn = { sessionId: string; scrollTop: number };
const KEY = "float-chat-info-return";
const READY_KEY = "float-chat-info-return-ready";

function read(key: string): ChatInfoReturn | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || "null") as Partial<ChatInfoReturn> | null;
    return value && typeof value.sessionId === "string" ? { sessionId: value.sessionId, scrollTop: Number(value.scrollTop) || 0 } : null;
  } catch {
    return null;
  }
}

export function rememberChatInfo(sessionId: string, scrollTop: number): void {
  try { sessionStorage.setItem(KEY, JSON.stringify({ sessionId, scrollTop })); } catch { /* 無痕模式略過 */ }
}

/** 目標頁一打開就拿走，之後從桌面進來不會誤判成要回聊天 */
export function takeChatInfoOrigin(): ChatInfoReturn | null {
  const value = read(KEY);
  try { sessionStorage.removeItem(KEY); } catch { /* 略過 */ }
  return value;
}

export function returnToChatInfo(origin: ChatInfoReturn): void {
  try { sessionStorage.setItem(READY_KEY, JSON.stringify(origin)); } catch { /* 略過：只回到聊天室 */ }
  window.dispatchEvent(new CustomEvent("open-app", { detail: { appId: "chat", sessionId: origin.sessionId } }));
}

export function isReturningToChatInfo(sessionId: string): boolean {
  return typeof window !== "undefined" && read(READY_KEY)?.sessionId === sessionId;
}

export function takeChatInfoScroll(): number | null {
  const value = read(READY_KEY);
  try { sessionStorage.removeItem(READY_KEY); } catch { /* 略過 */ }
  return value ? value.scrollTop : null;
}
