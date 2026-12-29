// 還原漫卷：兩支手機同一個角色的存檔編號一樣、章都從第一章編起，照編號放會把兩邊的第一章混成一章。
// 這裡先認章（每章自己的 id），不是同一章的就排到後面、換一個沒用過的編號，它的訊息跟著換。
import { compareTime } from "./time-order";
import { autoVnChapterTitle } from "./vn-chapter";
import type { VnChapterMeta, VnMessage, VnSession } from "./vn-types";

type Placed = Pick<VnMessage, "id" | "sessionId" | "chapterIndex">;
export type VnRestorePlan = {
  /** 合好、要直接存的 */
  sessions: VnSession[];
  /** 已經處理掉的備份存檔編號（含不用動的） */
  handled: Set<string>;
  /** 備份裡的一則訊息要放到哪 */
  place: <T extends Placed>(message: T) => T;
};

const chaptersOf = (session: VnSession): VnChapterMeta[] => Array.isArray(session.chapters) ? session.chapters : [];
const newest = (sessions: VnSession[]) => [...sessions].sort((a, b) => compareTime(b.updatedAt ?? "", a.updatedAt ?? ""))[0];

function mergeInto(mine: VnSession, theirs: VnSession, stored: Placed[], incoming: Placed[], overwrite: boolean) {
  const own = chaptersOf(mine), other = [...chaptersOf(theirs)].sort((a, b) => a.index - b.index);
  const incomingIds = new Map(incoming.map((message) => [message.id, message.chapterIndex]));
  const storedAt = new Map(stored.map((message) => [message.id, message.chapterIndex]));
  const out = [...own];
  const indexes = new Map<number, number>();
  let next = Math.max(0, mine.nextChapterIndex ?? 0, theirs.nextChapterIndex ?? 0, ...[...own, ...other].map((item) => item.index + 1),
    ...stored.map((message) => message.chapterIndex + 1), ...incoming.map((message) => message.chapterIndex + 1));
  const taken = (index: number) => out.some((item) => item.index === index)
    || stored.some((message) => message.chapterIndex === index && incomingIds.get(message.id) !== index);
  // 兩邊都有對方沒有的章：分頭寫的兩條，記下來，刪一邊的「以下」才不會連另一邊一起刪
  const apart = own.some((item) => !other.some((chapter) => chapter.id === item.id));
  let moved = false;
  for (const chapter of other) {
    const at = out.findIndex((item) => item.id === chapter.id);
    if (at >= 0) {
      const known = out[at], branch = known.branch ?? chapter.branch;
      indexes.set(chapter.index, known.index);
      if (overwrite) {
        const title = chapter.title === autoVnChapterTitle(other.indexOf(chapter)) ? autoVnChapterTitle(at) : chapter.title;
        out[at] = { ...chapter, title, index: known.index, ...(branch ? { branch } : {}) };
      } else if (branch !== known.branch) out[at] = { ...known, branch };
      continue;
    }
    // 只補沒有的時候，已經存著的訊息不搬家：它們在哪一章，剩下的就跟到那一章
    const there = overwrite ? undefined : incoming.find((message) => message.chapterIndex === chapter.index && storedAt.has(message.id));
    const settled = there && storedAt.get(there.id);
    if (settled !== undefined && out.some((item) => item.index === settled)) { indexes.set(chapter.index, settled); continue; }
    let index = settled ?? chapter.index;
    if (settled === undefined && (moved || taken(index))) { index = next++; moved = true; }
    indexes.set(chapter.index, index);
    const title = chapter.title === autoVnChapterTitle(other.indexOf(chapter)) ? autoVnChapterTitle(out.length) : chapter.title;
    const branch = chapter.branch ?? (apart ? other[0].id : undefined);
    out.push({ ...chapter, title, index, ...(branch ? { branch } : {}) });
  }
  // 沒有章的訊息（那章在備份那邊刪過）：不能接到這邊的章上
  for (const { chapterIndex } of incoming) if (!indexes.has(chapterIndex)) indexes.set(chapterIndex, taken(chapterIndex) ? next++ : chapterIndex);

  const chapters = out.sort((a, b) => a.index - b.index);
  const later = compareTime(theirs.updatedAt ?? "", mine.updatedAt ?? "") > 0;
  const changed = overwrite || chapters.length !== own.length || chapters.some((item) => !own.includes(item));
  const session: VnSession = {
    ...mine, ...(overwrite ? theirs : {}), id: mine.id, characterId: mine.characterId, chapters,
    updatedAt: later ? theirs.updatedAt : mine.updatedAt,
    activeChapterIndex: later ? indexes.get(theirs.activeChapterIndex) ?? theirs.activeChapterIndex : mine.activeChapterIndex,
    lastMessageId: (later ? theirs : mine).lastMessageId,
    lastMessagePreview: (later ? theirs : mine).lastMessagePreview,
  };
  if (moved || mine.nextChapterIndex || theirs.nextChapterIndex) session.nextChapterIndex = next;
  return { session, changed, indexes };
}

/** local 是這支手機存著的；storedIn 讀某一份存檔現有的訊息（用得到才讀） */
export async function planVnRestore(
  local: VnSession[],
  storedIn: (sessionId: string) => Promise<Placed[]>,
  incoming: VnSession[],
  messages: Placed[],
  overwrite: boolean,
): Promise<VnRestorePlan> {
  const now = new Map(local.map((session) => [session.id, session]));
  const homes = new Map<string, { id: string; indexes: Map<number, number> }>();
  const changed = new Set<string>();
  const handled = new Set<string>();
  for (const theirs of incoming) {
    const who = theirs.characterId?.trim();
    const same = [...local].filter((session) => session.characterId?.trim() === who);
    // 舊版的存檔編號每支手機不同：畫面上只看得到最近那份，也要合進來。備份裡本來就看不到的舊份照原樣放
    const latest = newest(incoming.filter((session) => session.characterId?.trim() === who)) === theirs;
    const target = local.find((session) => session.id === theirs.id)
      ?? (latest ? same.find((session) => chaptersOf(session).some((chapter) => chaptersOf(theirs).some((item) => item.id === chapter.id))) ?? newest(same) : undefined);
    if (!target) continue;
    const own = messages.filter((message) => message.sessionId === theirs.id);
    const done = mergeInto(now.get(target.id)!, theirs, await storedIn(target.id), own, overwrite);
    handled.add(theirs.id);
    homes.set(theirs.id, { id: target.id, indexes: done.indexes });
    if (!done.changed) continue;
    now.set(target.id, done.session);
    changed.add(target.id);
  }
  return {
    sessions: [...changed].map((id) => now.get(id)!),
    handled,
    place: (message) => {
      const home = homes.get(message.sessionId);
      if (!home) return message;
      const chapterIndex = home.indexes.get(message.chapterIndex) ?? message.chapterIndex;
      return home.id === message.sessionId && chapterIndex === message.chapterIndex ? message : { ...message, sessionId: home.id, chapterIndex };
    },
  };
}
