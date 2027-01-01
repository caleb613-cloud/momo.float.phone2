// lib/group-schedule.ts — 短版日程，約好的事不管哪天都留。群聊每位成員、私聊線下、劇情：此刻、今天剩下的、明天的重點；日記、朋友圈、查手機這些 App：昨天和今天。
// 私聊線上照舊帶整週（calendar-storage 的 buildCalendarScheduleMarker）。只讀日程，不呼叫模型。
import { asideLines, formatCalendarScheduleForPrompt, loadCalendarWeekPlan, planContextFor, zonedWallClock } from "./calendar-storage";
import type { CalendarScheduleItem } from "./calendar-types";
import { formatIsoDate, getWeekStartIso, getWeekdayLabel, sortScheduleItems, timeToMinutes } from "./calendar-utils";
import { scheduleTimeZoneOf } from "./char-routine";
import { loadCharacters } from "./character-storage";
import { CALENDAR_MEETUP_LABEL } from "./calendar-utils";
import { describeScheduleNow, getScheduleNow } from "./schedule-now";
import { isTogetherItem } from "./schedule-relations";
import { isUnagreedUserPlan, isUserPromise, planTitle, USER_PLAN_NOTE, USER_PLAN_TAG, type UserPlanContext } from "./schedule-user-plan";

/** 明天只帶這麼多件（約好的不算在內） */
const TOMORROW_KEY_ITEMS = 3;

const isSleep = (item: CalendarScheduleItem): boolean => /^(?:睡|就寢|補眠)/.test(item.title.trim());
const isMove = (item: CalendarScheduleItem): boolean => item.location.includes("→");
const isMeal = (item: CalendarScheduleItem): boolean => /早餐|午餐|晚餐|早午餐|宵夜|吃飯/.test(item.title);

/** 約好的：跟使用者的、手動加的、標了約好的，還有寫明跟別的角色一起的 */
function agreedPlans(characterId: string, context: UserPlanContext): (item: CalendarScheduleItem) => boolean {
  const others = loadCharacters().filter(character => character.id !== characterId).map(character => character.name?.trim() ?? "").filter(Boolean);
  return item => Boolean(item.agreed) || item.kind === "meetup" || isUserPromise(item, context)
    || others.some(name => isTogetherItem(`${item.title} ${item.location} ${item.detail ?? ""}`, name));
}

/** 日記、朋友圈、查手機這些 App 用：只帶昨天和今天；這週之後的日子只留約好的。取消、改期、下週以後約好的照舊 */
export function buildRecentDaysSchedule(characterId: string, now: Date = new Date()): string {
  const wall = zonedWallClock(now, scheduleTimeZoneOf(characterId)), day = (offset: number) => new Date(wall.getFullYear(), wall.getMonth(), wall.getDate() + offset);
  const today = formatIsoDate(day(0)), yesterday = formatIsoDate(day(-1)), week = getWeekStartIso(day(0)), before = getWeekStartIso(day(-1));
  const context = planContextFor(characterId), agreed = agreedPlans(characterId, context);
  const items = sortScheduleItems(loadCalendarWeekPlan("character", characterId, week)?.items ?? []);
  const lines = formatCalendarScheduleForPrompt("character", characterId, week).split("\n").flatMap(line => {
    const date = /^(\d{4}-\d{2}-\d{2}) /.exec(line)?.[1];
    if (!date || date === today || date === yesterday) return [line];
    if (date < today) return [];
    const kept = items.filter(item => item.date === date && agreed(item));
    return kept.length ? [`${line.slice(0, line.indexOf("：") + 1)}${kept.map(item => lineOf(item, context)).join("；")}`] : [];
  });
  const last = before === week ? [] : formatCalendarScheduleForPrompt("character", characterId, before).split("\n").filter(line => line.startsWith(`${yesterday} `));
  const clock = `${String(wall.getHours()).padStart(2, "0")}:${String(wall.getMinutes()).padStart(2, "0")}`;
  return [`你昨天和今天的日程（現在是 ${clock}，今天這之後的時段還沒到）：`, ...last, ...lines].join("\n");
}

export const SCENE_NOW = "照場景裡正在發生的事";
/** 線下、劇情是面對面的場景：場景演起來了（started）就照場景；第一段才看日曆，這時在睡覺的不算數（人就在場上），其他的也讓給場景自己寫的時段和地方 */
export function sceneCurrentSchedule(characterId: string, now: Date, current: string, started = false): string {
  if (!current) return "";
  if (started) return SCENE_NOW;
  const { current: item } = getScheduleNow(characterId, now, scheduleTimeZoneOf(characterId));
  if (current === "無" || (item && /^(?:睡(?!前)|午睡|小睡|就寢|補眠)/.test(item.title.trim()))) return SCENE_NOW;
  return `${current}（場景裡寫了別的時段或地方，就照場景，這條不算）`;
}

/** scene：線下、劇情，此刻那一項由「當前正在進行的日程」講，這裡不再放 */
export function buildGroupMemberSchedule(characterId: string, now: Date = new Date(), { scene = false }: { scene?: boolean } = {}): string {
  const timeZone = scheduleTimeZoneOf(characterId);
  const wall = zonedWallClock(now, timeZone);
  const minute = wall.getHours() * 60 + wall.getMinutes();
  const today = formatIsoDate(wall);
  const next = new Date(wall.getFullYear(), wall.getMonth(), wall.getDate() + 1);
  const tomorrow = formatIsoDate(next);
  const weekStart = getWeekStartIso(wall);
  const context = planContextFor(characterId);
  const week = sortScheduleItems(loadCalendarWeekPlan("character", characterId, weekStart)?.items ?? []);
  const nextWeek = getWeekStartIso(next) === weekStart ? week : sortScheduleItems(loadCalendarWeekPlan("character", characterId, getWeekStartIso(next))?.items ?? []);
  const agreed = agreedPlans(characterId, context);

  const remaining = week.filter(item => item.date === today && timeToMinutes(item.startTime) > minute);
  const ahead = nextWeek.filter(item => item.date === tomorrow);
  const ordinary = ahead.filter(item => !agreed(item) && !isSleep(item) && !isMove(item));
  const weight = (item: CalendarScheduleItem) => (item.availability === "dnd" ? 2 : item.availability === "busy" ? 1 : 0) - (isMeal(item) ? 1 : 0);
  const key = new Set([...ordinary].sort((a, b) => weight(b) - weight(a)).slice(0, TOMORROW_KEY_ITEMS));
  const tomorrowItems = ahead.filter(item => agreed(item) || key.has(item));
  const shown = new Set([...remaining, ...tomorrowItems]);
  const kept = week.filter(item => agreed(item) && !shown.has(item));

  const lines: string[] = [];
  const current = scene ? "無" : describeScheduleNow(characterId, now, timeZone);
  if (current !== "無") lines.push(`你此刻的日程：${current}`);
  const day = (date: string) => `${date} ${getWeekdayLabel(date)}`;
  const list = (items: CalendarScheduleItem[], dated = false) => items.map(item => `${dated ? `${day(item.date)} ` : ""}${lineOf(item, context)}`).join("；");
  if (remaining.length) lines.push(`今天剩下的（${day(today)}）：${list(remaining)}`);
  if (tomorrowItems.length) lines.push(`明天的重點（${day(tomorrow)}）：${list(tomorrowItems)}`);
  if (kept.length) lines.push(`這週其他約好的：${list(kept, true)}`);
  if ([...shown, ...kept].some(item => isUnagreedUserPlan(item, context))) lines.push(USER_PLAN_NOTE);
  // 下週以後：約好的全部列
  lines.push(...asideLines(characterId, weekStart, context, new Set(tomorrowItems.map(item => item.id))));
  return lines.length ? `你自己的日程：\n${lines.join("\n")}` : "你自己的日程：暫無明確安排。";
}

const lineOf = (item: CalendarScheduleItem, context: UserPlanContext): string =>
  `${item.startTime}-${item.endTime} @${item.location || "未定"} ${item.kind === "meetup" && isUserPromise(item, context) ? `【${CALENDAR_MEETUP_LABEL}】` : ""}${planTitle(item, context)}${isUnagreedUserPlan(item, context) ? USER_PLAN_TAG : ""}`;
