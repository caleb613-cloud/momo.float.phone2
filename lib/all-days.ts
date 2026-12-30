// lib/all-days.ts — 「全部角色」的天數：平常只說大家現在是幾天，要一次改才打開來填。
export type Days = { min: number; max: number };
export type DaysPerson = { id: string; name: string; days: Days };
export const sameDays = (a: Days, b: Days): boolean => a.min === b.min && a.max === b.max;
/** 超過一半的人一樣才算「大多數人」 */
const mostly = (people: readonly DaysPerson[], common: Days): boolean => people.filter(person => sameDays(person.days, common)).length * 2 > people.length;

/** single：只有「至少隔幾天」一個數字 */
export const sayDays = (days: Days, single?: boolean): string => single ? `至少隔 ${days.min} 天` : days.min === days.max ? `隔 ${days.min} 天` : `${days.min}～${days.max} 天`;
export function describeAllDays(people: readonly DaysPerson[], common: Days, single?: boolean): string {
  if (!mostly(people, common)) return "每個人不一樣";
  return `${people.every(person => sameDays(person.days, common)) ? "每一位都是" : "大多數人是"}${single ? "" : " "}${sayDays(common, single)}`;
}

/** 改成 next 會動到誰：usual＝先改的，own＝跟大多數人不一樣、預設留著的。每個人都不一樣時沒有誰算例外。本來就是這個天數的不算 */
export function planAllDays(people: readonly DaysPerson[], common: Days, next: Days): { usual: DaysPerson[]; own: DaysPerson[] } {
  const change = people.filter(person => !sameDays(person.days, next)), most = mostly(people, common);
  return { usual: change.filter(person => !most || sameDays(person.days, common)), own: change.filter(person => most && !sameDays(person.days, common)) };
}

/** 「3 位：阿澈、小晴、許和」；太多人只列前五位 */
export const whoList = (people: readonly { name: string }[]): string => `${people.length} 位：${people.slice(0, 5).map(person => person.name).join("、")}${people.length > 5 ? "…" : ""}`;
