// lib/plan-wakes.ts — 角色替約定設的提醒（稍後主動聯絡）跟著那筆行程走：改期一起改，取消就不送、不花請求。
// 只認得出來的才綁：建立提醒時剛好有一筆「約好的」行程對得上時間和內容。對不上、以前設的都照原樣到點送。
import { loadOwnerCalendarPlans } from "./calendar-storage";
import type { CalendarScheduleItem } from "./calendar-types";
import { settleCancelledPlans } from "./cancelled-plans";
import { cancellationOf, cancellationUndone, matchCancelledPlans } from "./her-corrections";
import { loadCharacters } from "./character-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { zonedInstant } from "./letter-post";
import { loadTimedWakeSchedules, removeTimedWakeSchedule, updateTimedWakeSchedule, type TimedWakeSchedule } from "./timed-wake-storage";

export type WakePlan = {
  /** 哪一筆行程 */
  id: string;
  /** 綁的時候（或上次跟著改的時候）約在什麼時候、哪裡 */
  date: string;
  startTime: string;
  location: string;
};

const minutes = (time: string) => { const [h, m] = time.split(":").map(Number); return h * 60 + m; };
const zoneOf = (characterId: string) => normalizeTimeZone(loadCharacters().find(c => c.id === characterId)?.timeZone) ?? getSystemTimeZone();
const startsAt = (plan: Pick<WakePlan, "date" | "startTime">, zone: string) => zonedInstant(plan.date, minutes(plan.startTime), zone).getTime();
const spotOf = (item: CalendarScheduleItem): WakePlan => ({ id: item.id, date: item.date, startTime: item.startTime, location: item.location.trim() });
const agreedPlans = (characterId: string) => loadOwnerCalendarPlans("character", characterId).flatMap(plan => plan.items).filter(item => !item.cancelled && (item.kind === "meetup" || item.agreed));

const HOUR = 3_600_000;
/** 提醒最早在約定前多久 */
const AHEAD_MS = 24 * HOUR;
const letters = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");

/** 目的裡提到地點，或跟標題有兩個以上連著的字一樣 */
function mentions(intent: string, item: CalendarScheduleItem): boolean {
  const said = letters(intent), place = letters(item.location), title = letters(item.title);
  if (place.length >= 2 && said.includes(place)) return true;
  for (let i = 0; i + 2 <= title.length; i += 1) if (!/見面|一起|提醒|[你妳我他她您和跟與陪]/.test(title.slice(i, i + 2)) && said.includes(title.slice(i, i + 2))) return true;
  return false;
}

/** 這個提醒是為哪一筆約定設的；剛好一筆對得上才算，兩筆都像就不猜 */
export function planForWake(characterId: string, intent: string, fireAt: number): WakePlan | undefined {
  const zone = zoneOf(characterId);
  const hits = agreedPlans(characterId).filter(item => {
    const start = startsAt(item, zone);
    return fireAt >= start - AHEAD_MS && fireAt <= start + HOUR && mentions(intent, item);
  });
  return hits.length === 1 ? spotOf(hits[0]) : undefined;
}

/** held：她說取消了，留著不送 */
export type PlanWakeChange = { removed: TimedWakeSchedule[]; held: TimedWakeSchedule[]; moved: TimedWakeSchedule[] };
/** 恢復時已經過了原本的時間：沒綁行程的，這麼久以內還補送 */
const LATE_MS = 6 * HOUR;

/** 對一次行程：約定不在了就拿掉提醒，時間地點改了就跟著改。沒綁的不看。 */
export function syncPlanWakes(now = Date.now()): PlanWakeChange {
  const change: PlanWakeChange = { removed: [], held: [], moved: [] };
  const wakes = loadTimedWakeSchedules().filter(wake => wake.source !== "said" && wake.source !== "random" && (wake.source !== "user" || wake.plan));
  for (const id of new Set(wakes.map(wake => wake.characterId))) settleCancelledPlans(id, now);
  for (const saved of wakes) {
    let wake = saved;
    const item = wake.plan ? loadOwnerCalendarPlans("character", wake.characterId).flatMap(plan => plan.items).find(entry => entry.id === wake.plan!.id) : undefined;
    // 她說取消了的：他自己設的提醒留著、不送。她自己預約的不動
    if (wake.source !== "user") {
      const said = item?.cancelled ?? (item ? matchCancelledPlans(wake.characterId, [item], now).get(item) : undefined) ?? cancellationOf(wake.characterId, wake.intent, wake.createdAt, now, wake.plan?.date);
      if (said) {
        if (wake.cancelled?.id !== said.id) {
          const held = { ...wake, cancelled: { id: said.id, at: said.at } };
          updateTimedWakeSchedule(held);
          change.held.push(held);
        }
        continue;
      }
      if (wake.cancelled) {
        if (!cancellationUndone(wake.characterId, wake.cancelled)) continue;
        // 沒取消了：照原本的時間送；時間已經過了的，約定還沒開始或才剛過才補送
        const { cancelled: _cancelled, ...rest } = wake;
        if (rest.fireAt <= now && !(item ? startsAt(spotOf(item), zoneOf(rest.characterId)) > now : now - rest.fireAt <= LATE_MS)) {
          removeTimedWakeSchedule(rest.id);
          change.removed.push(rest);
          continue;
        }
        wake = rest;
        updateTimedWakeSchedule(wake);
        change.moved.push(wake);
      }
    }
    if (!wake.plan) continue;
    if (!item) {
      removeTimedWakeSchedule(wake.id);
      change.removed.push(wake);
      continue;
    }
    const next = spotOf(item);
    if (next.date === wake.plan.date && next.startTime === wake.plan.startTime && next.location === wake.plan.location) continue;
    const zone = zoneOf(wake.characterId);
    const start = startsAt(next, zone);
    const fireAt = wake.fireAt + start - startsAt(wake.plan, zone);
    // 改到提醒的時間已經過了：約定還沒開始就馬上提醒，開始了就不用了
    if (fireAt <= now && start <= now) {
      removeTimedWakeSchedule(wake.id);
      change.removed.push(wake);
      continue;
    }
    const moved: TimedWakeSchedule = { ...wake, plan: next, planMoved: true, fireAt: Math.max(fireAt, now) };
    updateTimedWakeSchedule(moved);
    change.moved.push(moved);
  }
  return change;
}

/** 送給他看的目的：改過期的寫明現在約在什麼時候，免得照舊的時間說 */
export function wakeIntentText(wake: TimedWakeSchedule): string {
  if (!wake.plan || !wake.planMoved) return wake.intent;
  const { date, startTime, location } = wake.plan;
  return `${wake.intent}（那個約定後來改過，現在是 ${Number(date.slice(5, 7))}/${Number(date.slice(8))} ${startTime}${location ? `，${location}` : ""}；以這個為準，禁止說原本的時間地點）`;
}

