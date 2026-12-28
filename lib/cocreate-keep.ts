// lib/cocreate-keep.ts — 共創寫完要存的時候，跟現在存著的合起來：
// 重寫、改字重送在寫成之前不動存檔；寫成才換掉舊的那段。等的時候她另外寫的、改的都留著。純函式。
import type { CoCreateMessage, CoCreateSession } from "./cocreate-types";

/**
 * 寫成之後的訊息：現在存著的，拿掉要換掉的那幾段（removed），改過字的那句用這次送出的，
 * 新寫的（live）接在這次送出的最後一段後面；等的時候她又寫的排在最後，不會被蓋掉。
 */
export function settleCoCreateMessages(stored: readonly CoCreateMessage[], sent: readonly CoCreateMessage[], removed: ReadonlySet<string>, live: readonly CoCreateMessage[]): CoCreateMessage[] {
  const sentById = new Map(sent.map((message) => [message.id, message]));
  const liveIds = new Set(live.map((message) => message.id));
  const kept = stored.filter((message) => !removed.has(message.id) && !liveIds.has(message.id)).map((message) => sentById.get(message.id) ?? message);
  let last = kept.length - 1;
  while (last >= 0 && !sentById.has(kept[last].id)) last -= 1;
  return [...kept.slice(0, last + 1), ...live, ...kept.slice(last + 1)];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 人已經離開這本作品、寫完才存：這次真的改到的欄位和章節才寫進去，其他照現在存著的。
 * 同一章兩邊都改過時留她改的。
 */
export function mergeCoCreateInBackground(stored: CoCreateSession, sent: CoCreateSession, written: CoCreateSession): CoCreateSession {
  const next: CoCreateSession = { ...stored };
  for (const key of Object.keys(written) as (keyof CoCreateSession)[]) {
    if (key === "messages" || key === "chapters" || key === "settings" || key === "updatedAt") continue;
    if (!same(written[key], sent[key]) && same(stored[key], sent[key])) (next as Record<string, unknown>)[key] = written[key];
  }
  const was = new Map(sent.chapters.map((chapter) => [chapter.id, chapter])), now = new Map(written.chapters.map((chapter) => [chapter.id, chapter]));
  const chapters = stored.chapters.map((chapter) => {
    const mine = was.get(chapter.id), theirs = now.get(chapter.id);
    return theirs && mine && same(chapter, mine) ? theirs : chapter;
  });
  const added = written.chapters.filter((chapter) => !was.has(chapter.id) && !stored.chapters.some((item) => item.id === chapter.id));
  return { ...next, chapters: [...chapters, ...added] };
}
