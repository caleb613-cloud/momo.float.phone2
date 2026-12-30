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
/** 存不進 localStorage 的，至少這一頁記得；讀的時候跟別的分頁記的合在一起 */
let unsaved: VnDeleted = NONE;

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

function merge(now: VnDeleted, added: VnDeleted): VnDeleted {
  if (added === NONE) return now;
  return {
    sessions: [...new Set([...now.sessions, ...added.sessions])].slice(-KEEP),
    chapters: [...now.chapters.filter((item) => !added.chapters.some((other) => other.id === item.id)), ...added.chapters].slice(-KEEP),
  };
}

/** 沒有變的話每次都是同一個物件 */
export function readVnDeleted(): VnDeleted {
  let now: string | null = null;
  try { now = box()?.getItem(VN_DELETED_KEY) ?? null; } catch { return list; }
  if (now !== raw) { raw = now; list = merge(parse(now), unsaved); }
  return list;
}

export function markVnDeleted(sessions: string[], chapters: VnDeletedChapter[]): void {
  const added = { sessions, chapters };
  list = merge(readVnDeleted(), added);
  try {
    const store = box();
    if (!store) throw new Error("沒有 localStorage");
    const text = JSON.stringify(list);
    store.setItem(VN_DELETED_KEY, text);
    raw = text;
    unsaved = NONE;
  } catch { unsaved = merge(unsaved, added); }
}
