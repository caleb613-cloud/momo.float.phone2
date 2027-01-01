// 日曆排失敗的原因：留在那天的卡片上，直到再排成功，或那天的行程有變。只留在這次開 App 期間，不寫進存檔。
import type { CalendarScheduleItem } from "./calendar-types";

export type ScheduleFailure = { text: string; scope: "week" | "today" };
const failures = new Map<string, ScheduleFailure & { seen: string }>();

const keyOf = (ownerKey: string, date: string) => `${ownerKey}|${date}`;
const seenOf = (items: readonly CalendarScheduleItem[]) => items.map(item => `${item.id}:${item.updatedAt ?? ""}`).sort().join();

export function noteScheduleFailure(ownerKey: string, dates: readonly string[], failure: ScheduleFailure, itemsOn: (date: string) => readonly CalendarScheduleItem[]): void {
  for (const date of dates) failures.set(keyOf(ownerKey, date), { ...failure, seen: seenOf(itemsOn(date)) });
}

export function clearScheduleFailures(ownerKey: string, dates: readonly string[]): void {
  for (const date of dates) failures.delete(keyOf(ownerKey, date));
}

export function scheduleFailureOn(ownerKey: string, date: string, items: readonly CalendarScheduleItem[]): ScheduleFailure | null {
  const found = failures.get(keyOf(ownerKey, date));
  return found && found.seen === seenOf(items) ? { text: found.text, scope: found.scope } : null;
}
