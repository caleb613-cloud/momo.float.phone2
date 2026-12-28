// lib/cancelled-plans.ts — 她說取消了的約定：他自己排的那項拿掉（日程會留「已經取消」的紀錄），綁著的提醒跟著撤。
// 她自己加的、邀約卡約好的都不刪，只在給他看的日程上寫明取消了。不打 API。
import { deleteCalendarScheduleItem, loadOwnerCalendarPlans } from "./calendar-storage";
import { getWeekStartIso } from "./calendar-utils";
import { cancelledPlanItems } from "./her-corrections";

export function settleCancelledPlans(characterId: string, now = Date.now()): string[] {
  try {
    const items = loadOwnerCalendarPlans("character", characterId).flatMap(plan => plan.items).filter(item => item.kind === "meetup" || item.agreed);
    // 先拿全部去對，才看得出是不是有兩件都像
    const mine = cancelledPlanItems(characterId, items, now).filter(item => item.source === "generated");
    for (const item of mine) {
      const [year, month, day] = item.date.split("-").map(Number);
      deleteCalendarScheduleItem("character", characterId, getWeekStartIso(new Date(year, month - 1, day)), item.id);
    }
    return mine.map(item => item.id);
  } catch { return []; }
}
