// lib/cocreate-chapters.ts — 共創刪章、復原，和「哪些對話還算數」。純函式。
// 刪掉的那章整章記在刪章的修訂裡：對話留在存檔，但不顯示、不送；復原就是把那筆修訂拿掉、章放回去。
import type { CoCreateChapter, CoCreateMessage, CoCreateRevision, CoCreateSession } from "./cocreate-types";

const AUTO_TITLE = /^CHAPTER\s+\d+$/i;
export const isAutoTitleEn = (chapter: CoCreateChapter) => AUTO_TITLE.test(chapter.titleEn || "");
export const ordinal = (index: number) => String(index + 1).padStart(2, "0");
/** 換章號：自動取的英文標題跟著換；內容沒變，不動更新時間（動了會重做摘要） */
export const renumber = (chapter: CoCreateChapter, num: string): CoCreateChapter => chapter.num === num ? chapter
  : { ...chapter, num, titleEn: isAutoTitleEn(chapter) ? `CHAPTER ${num}` : chapter.titleEn };

const deletedOf = (revision: CoCreateRevision) => (revision.deletedChapter?.chapter?.id ? revision.deletedChapter : undefined);

/** 還沒復原的刪章紀錄 */
export function deletedCoCreateChapters(session: Pick<CoCreateSession, "chapters" | "revisions">): CoCreateRevision[] {
  const records = (session.revisions ?? []).filter(deletedOf);
  return records.length ? records.filter((revision) => !session.chapters.some((chapter) => chapter.id === revision.chapterId)) : records;
}

/** 刪掉的章的對話不算；分不出是哪一章的舊訊息照舊算 */
export function shownCoCreateMessages(session: Pick<CoCreateSession, "chapters" | "revisions" | "messages">): CoCreateMessage[] {
  const gone = new Set(deletedCoCreateChapters(session).map((revision) => revision.chapterId));
  return gone.size ? session.messages.filter((message) => !message.chapterId || message.chapterGuessed || !gone.has(message.chapterId)) : session.messages;
}

/** 修訂最多留幾筆；刪章的那筆是復原的唯一依據，不擠掉 */
export function capCoCreateRevisions(revisions: CoCreateRevision[], max = 80): CoCreateRevision[] {
  let extra = revisions.length - max;
  return extra <= 0 ? revisions : revisions.filter((revision) => deletedOf(revision) || extra-- <= 0);
}

/** 畫面上列的修訂：最近幾筆，加上還能復原的刪章；那章不在了的一般修訂先不列 */
export function listedCoCreateRevisions(session: CoCreateSession, recent = 6): CoCreateRevision[] {
  const deleted = new Set(deletedCoCreateChapters(session));
  const usable = session.revisions.filter((revision) => deleted.has(revision) || (!deletedOf(revision) && session.chapters.some((chapter) => chapter.id === revision.chapterId)));
  return usable.filter((revision, index) => deleted.has(revision) || index >= usable.length - recent).reverse();
}

type SummaryNote = { text: string; at: string; from: string; chapterId: string };
/** 每次總結各涵蓋哪段時間：從上一次總結之後，到這一次為止 */
function summaryNotes(session: CoCreateSession): SummaryNote[] {
  const chapters = [...session.chapters, ...deletedCoCreateChapters(session).map((revision) => revision.deletedChapter!.chapter)];
  return chapters.flatMap((chapter) => (chapter.memoryEntries ?? []).map((entry) => ({ text: entry.text.trim(), at: entry.archivedAt, chapterId: chapter.id })))
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((note, index, all) => ({ ...note, from: index ? all[index - 1].at : "" }));
}
const within = (messages: readonly CoCreateMessage[], from: string, to: string) => messages.some((message) => (
  (message.role === "user" || message.role === "assistant") && !message.promptHidden && message.createdAt > from && message.createdAt <= to
));

/** 存著的共創摘要有沒有涵蓋這幾段；舊資料查不到從哪裡開始的，算到最早 */
export function coCreateSummaryCovers(session: CoCreateSession, messages: readonly CoCreateMessage[]): boolean {
  const text = session.rollingSummary?.trim();
  if (!text || messages.length === 0) return false;
  const note = summaryNotes(session).filter((item) => item.text === text).pop();
  return note ? within(messages, note.from, note.at) : within(messages, "", session.lastMemorySummarizedAt || "\uffff");
}

/** 這本作品留給動態的總結裡，哪幾筆含刪掉的章的對話、或這次要換掉的那幾段：這次不帶（紀錄本身不刪） */
export function staleCoCreateEvents(session: CoCreateSession, events: readonly { id: string; sessionId: string; timestamp: string }[], replaced: readonly CoCreateMessage[] = []): Set<string> {
  const gone = deletedCoCreateChapters(session).map((revision) => ({ messages: chapterMessages(session, revision.chapterId), until: revision.createdAt }));
  if (replaced.length) gone.push({ messages: [...replaced], until: "\uffff" });
  const own = gone.length ? events.filter((event) => event.sessionId === session.id) : [];
  return new Set(own.filter((event, index) => gone.some(({ messages, until }) => (
    event.timestamp <= until && within(messages, index ? own[index - 1].timestamp : "", event.timestamp)
  ))).map((event) => event.id));
}

const chapterMessages = (session: CoCreateSession, chapterId: string) => session.messages.filter((message) => message.chapterId === chapterId && !message.chapterGuessed);
const placeOf = (ids: readonly string[], before: readonly string[]) => Math.max(-1, ...before.map((id) => ids.indexOf(id))) + 1;

/** 刪一章：手動刪、搭檔刪都走這裡 */
export function deleteCoCreateChapter(session: CoCreateSession, chapterId: string, by: { toolName: string; summary: string }): CoCreateSession {
  const index = session.chapters.findIndex((chapter) => chapter.id === chapterId);
  if (index < 0) return session;
  const chapter = session.chapters[index];
  // 連同之前刪掉、還沒復原的一起排，記下這章前面有誰；之後不管先復原哪一章，順序都對
  const order = session.chapters.map((item) => item.id);
  for (const revision of deletedCoCreateChapters(session).reverse()) order.splice(placeOf(order, revision.deletedChapter!.after), 0, revision.chapterId);
  const remaining = session.chapters.filter((item) => item.id !== chapterId).map((item, at) => renumber(item, ordinal(at)));
  const createdAt = new Date().toISOString();
  const mine = chapterMessages(session, chapterId);
  const covered = coCreateSummaryCovers(session, mine)
    || Boolean(session.rollingSummary && chapter.memoryEntries?.some((entry) => entry.text.trim() === session.rollingSummary!.trim()));
  const next: CoCreateSession = {
    ...session,
    chapters: remaining,
    // 刪的不是目前這章就留在原地
    activeChapterId: session.activeChapterId !== chapterId ? session.activeChapterId : (remaining[index] || remaining[index - 1])?.id || "",
    revisions: capCoCreateRevisions([...session.revisions.filter((revision) => revision.chapterId !== chapterId || !deletedOf(revision)), {
      id: `cocreate_revision_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      chapterId,
      toolName: by.toolName,
      summary: by.summary,
      createdAt,
      deletedChapter: { chapter, after: order.slice(0, order.indexOf(chapterId)), ...(covered ? { rollingSummary: session.rollingSummary, summarizedAt: session.lastMemorySummarizedAt } : {}) },
    }]),
    pendingMutations: session.pendingMutations.filter((mutation) => mutation.chapterId !== chapterId),
    toolArtifacts: session.toolArtifacts.filter((artifact) => artifact.chapterId !== chapterId),
  };
  if (!covered) return next;
  // 摘要裡有這章的對話：退回沒有它的上一份，都有就先不帶
  const kept = summaryNotes(next).reverse().find((note) => remaining.some((item) => item.id === note.chapterId) && note.text !== session.rollingSummary?.trim() && !within(mine, note.from, note.at));
  return { ...next, rollingSummary: kept?.text };
}

/** 把刪掉的那章放回原本的位置，後面的章號往後排 */
export function restoreCoCreateChapter(session: CoCreateSession, revision: CoCreateRevision): CoCreateSession | null {
  const deleted = deletedOf(revision);
  if (!deleted || session.chapters.some((chapter) => chapter.id === revision.chapterId)) return null;
  const chapters = [...session.chapters];
  chapters.splice(placeOf(chapters.map((chapter) => chapter.id), deleted.after), 0, { ...deleted.chapter, restoredAt: new Date().toISOString() });
  const next: CoCreateSession = {
    ...session,
    chapters: chapters.map((chapter, index) => renumber(chapter, ordinal(index))),
    activeChapterId: session.activeChapterId || revision.chapterId,
    revisions: session.revisions.filter((item) => item.chapterId !== revision.chapterId || !deletedOf(item)),
  };
  // 刪了以後沒再總結過，才換回當時的摘要；摘要裡還有別的刪掉的章，就等那章也復原再換
  if (!deleted.rollingSummary || deleted.summarizedAt !== session.lastMemorySummarizedAt) return next;
  const whole = { ...next, rollingSummary: deleted.rollingSummary };
  const waiting = deletedCoCreateChapters(next).find((item) => coCreateSummaryCovers(whole, chapterMessages(next, item.chapterId)));
  if (!waiting) return whole;
  const { rollingSummary, summarizedAt } = deleted;
  return { ...next, revisions: next.revisions.map((item) => (item === waiting ? { ...item, deletedChapter: { ...item.deletedChapter!, rollingSummary, summarizedAt } } : item)) };
}
