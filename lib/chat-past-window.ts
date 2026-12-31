// lib/chat-past-window.ts — 跳到很久以前的訊息：只拿那一則前後的一小段來畫，不從那則一路畫到最新。
// 記頭尾是哪兩則，不記第幾則：看的時候有新訊息、刪掉幾則，都還是同一段。
import type { ChatMessage } from "./chat-storage";

type Edge = { id: string; at: string };
export type PastWindow = { first: Edge; last: Edge };

const edge = (msg: ChatMessage): Edge => ({ id: msg.id, at: msg.createdAt });

/** 那一則前後各 around 則 */
export function pastWindowAround(all: readonly ChatMessage[], index: number, around: number): PastWindow {
  return { first: edge(all[Math.max(0, index - around)]), last: edge(all[Math.min(all.length - 1, index + around)]) };
}

// 舊手機沒有 findLastIndex
function lastIndexWhere(all: readonly ChatMessage[], ok: (msg: ChatMessage) => boolean): number {
  let i = all.length - 1;
  while (i >= 0 && !ok(all[i])) i -= 1;
  return i;
}

/** 頭尾現在是第幾則；頭尾那則被刪掉了，用時間找最近的 */
function rangeOf(all: readonly ChatMessage[], { first, last }: PastWindow): [number, number] {
  const from = all.findIndex(msg => msg.id === first.id), to = lastIndexWhere(all, msg => msg.id === last.id);
  return [from >= 0 ? from : all.findIndex(msg => msg.createdAt >= first.at), to >= 0 ? to : lastIndexWhere(all, msg => msg.createdAt <= last.at)];
}

/** 這一段現在的內容；整段都刪光了回 null */
export function pastSlice(all: readonly ChatMessage[], past: PastWindow): { messages: ChatMessage[]; hasOlder: boolean; hasNewer: boolean } | null {
  const [from, to] = rangeOf(all, past);
  return from < 0 || to < from ? null : { messages: all.slice(from, to + 1), hasOlder: from > 0, hasNewer: to < all.length - 1 };
}

/** 往前或往後多看 count 則；那邊沒有了回 null */
export function widenPastWindow(all: readonly ChatMessage[], past: PastWindow, side: "older" | "newer", count: number): PastWindow | null {
  const [from, to] = rangeOf(all, past);
  if (from < 0 || to < from) return null;
  if (side === "older") return from > 0 ? { ...past, first: edge(all[Math.max(0, from - count)]) } : null;
  return to < all.length - 1 ? { ...past, last: edge(all[Math.min(all.length - 1, to + count)]) } : null;
}
