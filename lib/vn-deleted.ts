// 刪掉的漫卷和章節先記在 localStorage：別的分頁馬上看得到，刪到一半關掉、重開後也會接著刪完。
// 用暫存的前綴：匯入、還原備份前會一起清掉（ensureNoPendingWrites），還原回來的不會又被刪。
import { RESCUE_PREFIX } from "./durable-table";

export const VN_DELETED_KEY = `${RESCUE_PREFIX}AiPhoneVnDB-deleted`;
export type VnDeletedChapter = { id: string; sessionId: string; index: number };
export type VnDeleted = { sessions: string[]; chapters: VnDeletedChapter[] };

const KEEP = 500;
const NONE: VnDeleted = { sessions: [], chapters: [] };
let raw: string | null = null;
let list: VnDeleted = NONE;
/** 存不進 localStorage 時，至少這一頁記得 */
let unsaved = false;

function box(): Storage | null {
  try { return typeof window === "undefined" ? null : window.localStorage ?? null; } catch { return null; }
}

function parse(text: string | null): VnDeleted {
  if (!text) return NONE;
  try {
    const value = JSON.parse(text) as Partial<VnDeleted> | null;
    return { sessions: Array.isArray(value?.sessions) ? value.sessions : [], chapters: Array.isArray(value?.chapters) ? value.chapters : [] };
  } catch { return NONE; }
}

/** 沒有變的話每次都是同一個物件 */
export function readVnDeleted(): VnDeleted {
  let now: string | null = null;
  try { now = box()?.getItem(VN_DELETED_KEY) ?? null; } catch { return list; }
  // 這一頁還有存不進去的：別的分頁後來刪的也要一起算
  if (now !== raw) { raw = now; list = unsaved ? merge(parse(now), list) : parse(now); }
  return list;
}

const merge = (now: VnDeleted, more: VnDeleted): VnDeleted => ({
  sessions: [...new Set([...now.sessions, ...more.sessions])].slice(-KEEP),
  chapters: [...now.chapters.filter((item) => !more.chapters.some((added) => added.id === item.id)), ...more.chapters].slice(-KEEP),
});

export function markVnDeleted(sessions: string[], chapters: VnDeletedChapter[]): void {
  const next = merge(readVnDeleted(), { sessions, chapters });
  const text = JSON.stringify(next);
  list = next;
  try {
    const store = box();
    if (!store) { unsaved = true; return; }
    store.setItem(VN_DELETED_KEY, text);
    raw = text;
    unsaved = false;
  } catch { unsaved = true; }
}
