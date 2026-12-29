// lib/dream-read-position.ts — 寫一場夢：每場夢各自記住讀到哪裡（第幾段＋這段的幾分之幾），離開再回來停在原處。
// 裝置狀態，不進備份；記比例不記像素，換字級或轉向也對得上。
export const DREAM_READ_POSITION_KEY = "float_dream_read_positions_v1";
const MAX_SAVED = 60;

export type DreamReadPosition = { turn: number; ratio: number };
type Stored = Record<string, DreamReadPosition & { at: number }>;

function readAll(): Stored {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(DREAM_READ_POSITION_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    // 壞掉的一筆略過，不擋其他夢記位置
    return Object.fromEntries(Object.entries(parsed as Stored).filter(([, position]) => position && typeof position === "object"));
  } catch {
    return {};
  }
}

export function saveDreamReadPosition(storyId: string, position: DreamReadPosition): void {
  try {
    // 剛存的排最前面：時間一樣時留新的
    const { [storyId]: _old, ...rest } = readAll();
    const all: Array<[string, Stored[string]]> = [[storyId, { ...position, at: Date.now() }], ...Object.entries(rest)];
    const kept = all.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_SAVED);
    window.localStorage.setItem(DREAM_READ_POSITION_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch { /* 存不了就算了，下次停在最新一段 */ }
}

/** 沒有紀錄（或那段已經不在）就停在最新一段的開頭 */
export function resolveDreamReadPosition(storyId: string, turnCount: number): DreamReadPosition {
  const saved = typeof window === "undefined" ? undefined : readAll()[storyId];
  if (saved && Number.isInteger(saved.turn) && saved.turn >= 0 && saved.turn < turnCount && Number.isFinite(saved.ratio)) {
    return { turn: saved.turn, ratio: Math.min(1, Math.max(0, saved.ratio)) };
  }
  return { turn: Math.max(0, turnCount - 1), ratio: 0 };
}

/** 從每段的上緣與高度（相對捲動內容）換算現在讀到哪 */
export function measureDreamReadPosition(turns: ReadonlyArray<{ top: number; height: number }>, scrollTop: number): DreamReadPosition | null {
  if (turns.length === 0) return null;
  let index = 0;
  turns.forEach((turn, i) => { if (turn.top - 16 <= scrollTop + 1) index = i; });
  const turn = turns[index];
  const ratio = turn.height > 0 ? (scrollTop + 16 - turn.top) / turn.height : 0;
  return { turn: index, ratio: Math.min(1, Math.max(0, ratio)) };
}
