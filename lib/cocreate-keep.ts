// lib/cocreate-keep.ts — 共創寫完要存的時候，跟現在存著的合起來：
// 重寫、改字重送在寫成之前不動存檔；寫成才換掉舊的那段。等的時候她另外寫的、改的都留著。純函式。
import { capCoCreateRevisions, deletedCoCreateChapters, isAutoTitleEn, ordinal, renumber } from "./cocreate-chapters";
import type { CoCreateMessage, CoCreateSession } from "./cocreate-types";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 寫成之後的訊息：現在存著的，拿掉要換掉的那幾段（removed），改過字的那句（edited）用這次送出的，
 * 新寫的（live）接在這次送出的最後一段後面；等的時候她又寫的排在最後，不會被蓋掉。
 */
export function settleCoCreateMessages(stored: readonly CoCreateMessage[], sent: readonly CoCreateMessage[], removed: ReadonlySet<string>, live: readonly CoCreateMessage[], changes: { edited?: ReadonlySet<string>; original?: readonly CoCreateMessage[] } = {}): CoCreateMessage[] {
  const sentById = new Map(sent.map((message) => [message.id, message]));
  const liveIds = new Set(live.map((message) => message.id));
  const was = new Map((changes.original ?? []).map((message) => [message.id, message]));
  // 要換掉的那段如果等的時候在別處改過，留著
  const dropped = (message: CoCreateMessage) => removed.has(message.id) && (!was.has(message.id) || (message.content === was.get(message.id)!.content && Boolean(message.promptHidden) === Boolean(was.get(message.id)!.promptHidden)));
  const kept = stored.filter((message) => !dropped(message) && !liveIds.has(message.id)).map((message) => {
    const mine = changes.edited?.has(message.id) ? sentById.get(message.id) : undefined;
    return mine ? { ...message, content: mine.content, mode: mine.mode, authorName: mine.authorName } : message;
  });
  let last = kept.length - 1;
  while (last >= 0 && !sentById.has(kept[last].id)) last -= 1;
  return [...kept.slice(0, last + 1), ...live, ...kept.slice(last + 1)];
}

/** 清單照 id 合：現在的，加上這次新寫出來的（送出時沒有、也還沒被處理掉的） */
function addNew<T extends { id: string }>(stored: readonly T[], sent: readonly T[], written: readonly T[], handled: ReadonlySet<string>): T[] {
  const known = new Set([...stored, ...sent].map((item) => item.id));
  return [...stored, ...written.filter((item) => !known.has(item.id) && !handled.has(item.id))];
}

type Chapter = CoCreateSession["chapters"][number];
/** 只看內容，不看章號：刪了別章重排不算改過這一章 */
const chapterBody = (chapter: Chapter) => ({ ...chapter, num: "", updatedAt: "", titleEn: isAutoTitleEn(chapter) ? "" : chapter.titleEn });
const inOrder = (chapters: readonly Chapter[]) => chapters.every((chapter, index) => chapter.num === ordinal(index));

/**
 * 寫完（或寫到一半）要合進現在這份：這次真的改到的欄位和章節才寫進去，其他照現在的。
 * 同一章兩邊都改過時留她改的。earlier 是這次已經套過的中間版本，跟它一樣就不算她改的。
 */
export function mergeCoCreateInBackground(stored: CoCreateSession, sent: CoCreateSession, written: CoCreateSession, earlier: readonly CoCreateSession[] = [], handled: ReadonlySet<string> = new Set()): CoCreateSession {
  const next: CoCreateSession = { ...stored };
  const versions = [sent, ...earlier];
  const untouched = <K extends keyof CoCreateSession>(key: K) => versions.some((version) => same(stored[key], version[key]));
  const lists = <T extends { id: string }>(key: "pendingMutations" | "revisions" | "toolArtifacts", max: number) => {
    const now = (stored[key] ?? []) as unknown as T[], mine = (written[key] ?? []) as unknown as T[];
    // 沒人動過就整份換（到期的工具紀錄照樣清掉）；動過就只補這次新寫的
    return (untouched(key) ? mine : addNew(now, (sent[key] ?? []) as unknown as T[], mine, handled)).slice(-max);
  };
  for (const key of Object.keys(written) as (keyof CoCreateSession)[]) {
    if (["messages", "chapters", "settings", "updatedAt", "pendingMutations", "revisions", "toolArtifacts"].includes(key)) continue;
    if (!same(written[key], sent[key]) && untouched(key)) (next as Record<string, unknown>)[key] = written[key];
  }
  next.pendingMutations = lists<CoCreateSession["pendingMutations"][number]>("pendingMutations", 12);
  next.revisions = capCoCreateRevisions(lists<CoCreateSession["revisions"][number]>("revisions", Infinity));
  next.toolArtifacts = lists<CoCreateSession["toolArtifacts"][number]>("toolArtifacts", 20);
  const now = new Map(written.chapters.map((chapter) => [chapter.id, chapter]));
  const versionsOf = (id: string) => versions.flatMap((version) => version.chapters.filter((item) => item.id === id));
  const sentIds = new Set(sent.chapters.map((chapter) => chapter.id));
  const chapters = stored.chapters.flatMap((chapter) => {
    const theirs = now.get(chapter.id), before = versionsOf(chapter.id);
    if (!before.some((item) => same(chapterBody(chapter), chapterBody(item)))) {
      // 刪了別章、後面重排：她沒動過的章號跟著換
      return [theirs && before.some((item) => item.num === chapter.num) ? renumber(chapter, theirs.num) : chapter];
    }
    // 這次動作刪掉的章節
    if (!theirs) return sentIds.has(chapter.id) ? [] : [chapter];
    // 等的時候她刪了別章，章號照現在的
    return [before.some((item) => item.num === chapter.num) ? theirs : renumber(theirs, chapter.num)];
  });
  const added = written.chapters.filter((chapter) => !sentIds.has(chapter.id) && !stored.chapters.some((item) => item.id === chapter.id)
    && !earlier.some((version) => version.chapters.some((item) => item.id === chapter.id)));
  const all = [...chapters, ...added];
  // 兩邊都照順序編號的，或合起來有兩章同號，就照現在的順序重編
  const reorder = (inOrder(stored.chapters) && inOrder(written.chapters)) || new Set(all.map((chapter) => chapter.num)).size < all.length;
  if (next.revisions.some((revision) => revision.deletedChapter)) {
    const present = new Set(all.map((chapter) => chapter.id)), seen = new Set<string>();
    next.revisions = next.revisions.flatMap((revision) => {
      if (!revision.deletedChapter) return [revision];
      // 那章其實還在，或兩邊都刪了同一章：不留多的刪章紀錄
      if (present.has(revision.chapterId) || seen.has(revision.chapterId)) return [];
      seen.add(revision.chapterId);
      // 她刪掉的那章，等的時候搭檔又寫了字：復原時看得到
      const theirs = now.get(revision.chapterId), kept = revision.deletedChapter;
      return [theirs && versionsOf(revision.chapterId).some((item) => same(chapterBody(item), chapterBody(kept.chapter))) ? { ...revision, deletedChapter: { ...kept, chapter: renumber(theirs, kept.chapter.num) } } : revision];
    });
  }
  // 搭檔想刪、但她改過所以留下來的章：摘要也照現在的
  if (deletedCoCreateChapters(written).some((revision) => all.some((chapter) => chapter.id === revision.chapterId))) next.rollingSummary = stored.rollingSummary;
  return { ...next, chapters: reorder ? all.map((chapter, index) => renumber(chapter, ordinal(index))) : all };
}
