// lib/cancelled-plans.ts — 她說取消了的約定：他自己排的那項留在日曆上、標成已取消，不刪。她說沒取消、開玩笑、收回那句就照原本的恢復。
// 她自己加的、邀約卡約好的完全不動，只在給他看的日程上寫明取消了（見 planContextFor）。不打 API。
import { loadCalendarWeekPlan, loadOwnerCalendarPlans, replaceCalendarWeekItems } from "./calendar-storage";
import { cancellationUndone, matchCancelledPlans, type CancelMark } from "./her-corrections";

/** 對一次他排的約定。回傳有沒有改；沒改就不寫 */
export function settleCancelledPlans(characterId: string, now = Date.now()): boolean {
  try {
    const plans = loadOwnerCalendarPlans("character", characterId);
    const items = plans.flatMap(plan => plan.items).filter(item => item.kind === "meetup" || item.agreed);
    // 先拿全部去對，才看得出是不是有兩件都像
    const found = matchCancelledPlans(characterId, items, now);
    const next = new Map<string, CancelMark | null>();
    for (const item of items) {
      const hit = item.source === "generated" ? found.get(item) : undefined;
      if (hit && hit.id !== item.cancelled?.id) next.set(item.id, { id: hit.id, at: hit.at });
      else if (!hit && item.cancelled && cancellationUndone(characterId, item.cancelled)) next.set(item.id, null);
    }
    if (!next.size) return false;
    for (const { weekStart } of plans) {
      const week = loadCalendarWeekPlan("character", characterId, weekStart);
      if (!week?.items.some(item => next.has(item.id))) continue;
      replaceCalendarWeekItems("character", characterId, weekStart, week.items.map(item => {
        if (!next.has(item.id)) return item;
        const { cancelled: _cancelled, ...rest } = item, mark = next.get(item.id);
        return mark ? { ...rest, cancelled: mark } : rest;
      }));
    }
    return true;
  } catch { return false; }
}
