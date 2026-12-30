/** 比兩個時間的先後（負的是 a 比較早）：照實際時刻比，不同時區的寫法也對；讀不出來才比文字 */
export function compareTime(a: string, b: string): number {
  if (a === b) return 0;
  // 都是 App 自己寫的格式（…Z）：文字先後就是時間先後，長清單不必一筆筆解析
  if (a.length === 24 && b.length === 24 && a[23] === "Z" && b[23] === "Z") return a < b ? -1 : 1;
  const diff = Date.parse(a) - Date.parse(b);
  return Number.isNaN(diff) ? a.localeCompare(b) : diff;
}
