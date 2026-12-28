/** 比兩個時間的先後（負的是 a 比較早）：照實際時刻比，不同時區的寫法也對；讀不出來才比文字 */
export function compareTime(a: string, b: string): number {
  if (a === b) return 0;
  const diff = Date.parse(a) - Date.parse(b);
  return Number.isNaN(diff) ? a.localeCompare(b) : diff;
}
