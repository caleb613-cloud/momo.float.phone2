// lib/settings-drafts.ts — 設定編輯視窗的草稿：打勾才寫回清單，取消就當沒發生。
// 寫回時一律拿最新的清單來換這一筆，不用打開視窗當時的整份清單，免得蓋掉別的地方剛改的。

type WithId = { id: string };

/** 草稿寫回清單：有同一筆就換掉，沒有就是新增。 */
export function commitDraft<T extends WithId>(latest: readonly T[], draft: T, position: "start" | "end" = "end"): T[] {
  if (latest.some(item => item.id === draft.id)) return latest.map(item => (item.id === draft.id ? draft : item));
  return position === "start" ? [draft, ...latest] : [...latest, draft];
}

/** 只改清單裡某一筆的某幾欄；那一筆已經不在就不動。 */
export function patchById<T extends WithId>(latest: readonly T[], id: string, updates: Partial<T>): T[] {
  return latest.map(item => (item.id === id ? { ...item, ...updates } : item));
}
