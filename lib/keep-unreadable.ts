// lib/keep-unreadable.ts — 存著的東西有幾筆讀不懂時：畫面照常顯示讀得懂的，讀不懂的原樣留著，存檔時不蓋掉。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const UNREADABLE_SAVES_KEY = "float_unreadable_saves_v1";
registerKvMigration(UNREADABLE_SAVES_KEY);

/** 清單裡讀不懂的那幾筆；存新的清單時接在後面 */
export function unreadableRows(raw: string | null, rowsOf: (parsed: unknown) => unknown, ok: (row: unknown) => boolean): unknown[] {
  if (!raw) return [];
  try {
    const rows = rowsOf(JSON.parse(raw));
    return Array.isArray(rows) ? rows.filter(row => !ok(row)) : [];
  } catch {
    return [];
  }
}

/** 把原文加進「留著的」那一格：以前留過別份的不蓋掉，往後排；同一份、或這個鍵已經留滿 max 份就原樣回傳 */
export function withUnreadableSave(stored: string | null, key: string, raw: string, max = Infinity): string {
  const kept = JSON.parse(stored || "{}") as Record<string, string>;
  let slot = key;
  for (let n = 2; kept[slot] !== undefined; n += 1) {
    if (kept[slot] === raw || n > max) return stored!;
    slot = `${key}#${n}`;
  }
  return JSON.stringify({ ...kept, [slot]: raw });
}

/** 整份都讀不懂：先把原文另存一份，之後存新的才不會弄丟。不進雲端的資料要另外給 store，原文才不會跟著別的一起上傳 */
export function keepUnreadableSave(key: string, store = UNREADABLE_SAVES_KEY): void {
  try {
    const raw = kvGet(key);
    if (!raw) return;
    const stored = kvGet(store);
    const next = withUnreadableSave(stored, key, raw);
    if (next !== stored) kvSet(store, next);
  } catch { /* 留不了就算了，原本那份還在 */ }
}
