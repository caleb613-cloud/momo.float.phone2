// lib/random-visits.ts — 「隨機找你」：每天先抽好他會不會來、幾點來並存著，到點走稍後主動聯絡那一套（本機、雲端兜底）。
// 抽、避開、改時間都在本機算，不呼叫模型；到點那次才用 1 次。
import { isAutoApiPaused } from "./auto-api-pause";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { loadChatMessages, loadChatSessions, type ChatSession } from "./chat-storage";
import { isCharacterGone } from "./gone";
import { nextDay, zonedDay, zonedInstant } from "./letter-post";
import { characterRestingAt } from "./proactive-timing";
import { cancelBailoutKey } from "./push-bailout-client";
import { isWithinPushQuietHours } from "./push-client";
import { isVisitUsed, markVisitUsed, randomVisitIds, saveVisitDays, saveVisitPrefs, visitDays, visitPrefs, visitUses, visitsUsedOn, type Visit, type VisitDay, type VisitPrefs } from "./random-visits-store";
import { loadRealWorldSettings } from "./real-world/types";
import { idleDueAt, isBusy } from "./said-wake";
import { loadTimedWakeSchedules, makeTimedWakeId, removeTimedWakeSchedule, saveTimedWakeSchedule, type TimedWakeSchedule } from "./timed-wake-storage";

const MIN = 60_000;
const HOUR = 60 * MIN;
/** 剛聊完、跟別的主動訊息、同一天的上一次，至少隔這麼久 */
const GAP_MS = 2 * HOUR;
/** 把時段切成這麼長一格來挑 */
const SLOT_MS = 10 * MIN;
/** 過了這麼久還沒送就是錯過了；雲端掛好的，過一分鐘就當它送了 */
const LATE_MS = 10 * MIN;
const CLOUD_TOOK_MS = MIN;
/** 有的日子不來 */
const NO_VISIT = 0.35;
/** 跟前一天差不到這麼久就換一個 */
const SAME_CLOCK_MS = 45 * MIN;
/** 雲端只掛下一次，所以往後抽到有一次為止 */
const LOOKAHEAD_DAYS = 7;

/** 時段是她收得到訊息的時間，照她那邊算；他的睡覺和行程由 char-presence 照他那邊算 */
export const herTimeZone = (): string => normalizeTimeZone(loadRealWorldSettings().user.timeZone) || getSystemTimeZone();

const minutesOf = (clock: string): number => { const [h, m] = clock.split(":").map(Number); return h * 60 + m; };
function windowOf(day: string, prefs: VisitPrefs, zone: string): { start: number; end: number } {
  const from = minutesOf(prefs.from), to = minutesOf(prefs.to);
  const start = zonedInstant(day, from, zone).getTime();
  return { start, end: to > from ? zonedInstant(day, to, zone).getTime() : zonedInstant(nextDay(day), to, zone).getTime() };
}

/** 她沒設安靜、他醒著也沒在忙 */
const isFree = (characterId: string, at: number): boolean =>
  !isWithinPushQuietHours(at) && !isWithinPushQuietHours(at + 15_000) && !characterRestingAt(characterId, at) && !isBusy(characterId, at);

/** 在這段裡隨便挑一個可以的時刻；沒有就 null */
function pick(from: number, to: number, fits: (at: number) => boolean): number | null {
  const slots: number[] = [];
  for (let at = from; at < to; at += SLOT_MS) if (fits(at)) slots.push(at);
  if (!slots.length) return null;
  const slot = slots[Math.floor(Math.random() * slots.length)], at = Math.floor(slot + Math.random() * SLOT_MS);
  return at < to && fits(at) ? at : slot;
}

const apart = (at: number, others: readonly number[], gap = GAP_MS): boolean => others.every(other => Math.abs(other - at) >= gap);

function drawDay(characterId: string, sessionId: string, day: string, prefs: VisitPrefs, zone: string, now: number, before: readonly number[]): VisitDay {
  const wanted = Math.random() < NO_VISIT ? 0 : 1 + Math.floor(Math.random() * prefs.cap);
  const count = Math.min(wanted, prefs.cap - visitsUsedOn(characterId, day)), { start, end } = windowOf(day, prefs, zone);
  const times: number[] = [];
  // 跟前一天同一個鐘點附近先不挑，挑不到才算了
  const yesterday = before.map(at => at + 24 * HOUR);
  for (let i = 0; i < count; i += 1) {
    const free = (at: number) => isFree(characterId, at) && apart(at, times);
    const at = pick(start, end, at => apart(at, yesterday, SAME_CLOCK_MS) && free(at)) ?? pick(start, end, free);
    if (at === null) break;
    times.push(at);
  }
  // 整段一起抽，已經過去的就算今天那次沒來：剛打開不會馬上就來
  return { day, visits: times.sort((a, b) => a - b).filter(at => at > now + SLOT_MS).map(at => ({ id: makeTimedWakeId(sessionId), at })) };
}

const isTalk = (role: string) => role === "user" || role === "assistant";
/** 最近一次聊到什麼時候。手機時間調過、排在很後面的訊息不算 */
function lastTalkAt(sessionId: string, now: number): number {
  return Math.max(0, ...loadChatMessages(sessionId, 60).filter(item => isTalk(item.role) && !item.isRetracted).map(item => Date.parse(item.createdAt)).filter(at => at <= now + GAP_MS));
}

const wakesOf = (characterId: string): TimedWakeSchedule[] => loadTimedWakeSchedules().filter(item => item.source === "random" && item.characterId === characterId);
function drop(wake: TimedWakeSchedule): void {
  removeTimedWakeSchedule(wake.id);
  cancelBailoutKey(`timedwake:${wake.id}`);
}

/** 排在前面的那一次放進排程並掛上雲端；換掉的撤掉 */
function place(characterId: string, session: ChatSession, days: VisitDay[], now: number): VisitDay[] {
  const next = days.flatMap(item => item.visits).sort((a, b) => a.at - b.at)[0];
  const current = wakesOf(characterId), same = next && current.find(item => item.id === next.id && item.fireAt === next.at && item.sessionId === session.id);
  for (const wake of current) if (wake.id !== next?.id) drop(wake);
  const placed = days.map(item => ({ ...item, visits: item.visits.map(({ set: _set, ...visit }): Visit => visit.id === next?.id ? { ...visit, set: true } : visit) }));
  if (!next || same) return placed;
  const wake: TimedWakeSchedule = { id: next.id, sessionId: session.id, characterId, createdAt: now, fireAt: next.at, delayMinutes: Math.max(1, Math.round((next.at - now) / MIN)), intent: "隨機找你", source: "random" };
  for (const old of saveTimedWakeSchedule(wake)) cancelBailoutKey(`timedwake:${old.id}`);
  return placed;
}

function sync(characterId: string, session: ChatSession, now: number, mayCatchUp: () => boolean): void {
  const prefs = visitPrefs(characterId), zone = herTimeZone(), today = zonedDay(new Date(now), zone);
  const wakes = wakesOf(characterId), others = loadTimedWakeSchedules().filter(item => item.sessionId === session.id && item.source !== "random" && !item.cancelled).map(item => item.fireAt);
  const idle = idleDueAt(session.id), talked = lastTalkAt(session.id, now);
  if (idle !== null) others.push(idle);
  const clear = (at: number, rest: readonly number[]) => at - talked >= GAP_MS && apart(at, others) && apart(at, rest) && isFree(characterId, at);

  const days = visitDays(characterId).filter(item => windowOf(item.day, prefs, zone).end > now).sort((a, b) => a.day.localeCompare(b.day));
  for (const item of days) {
    const { start, end } = windowOf(item.day, prefs, zone), kept: Visit[] = [];
    for (const [index, visit] of item.visits.entries()) {
      // 送過了、雲端替他送了、她刪掉了
      if (isVisitUsed(visit.id) || (visit.set && !wakes.some(wake => wake.id === visit.id))) {
        markVisitUsed({ id: visit.id, characterId, day: item.day, at: Math.min(visit.at, now) });
        continue;
      }
      const rest = [...kept, ...item.visits.slice(index + 1)].map(other => other.at);
      const late = now - visit.at;
      if (visit.armed && late > CLOUD_TOOK_MS) { markVisitUsed({ id: visit.id, characterId, day: item.day, at: visit.at }); continue; }
      let from = Math.max(start, now);
      if (late > LATE_MS) {
        // 錯過了：雲端沒掛上才晚一點補來，全部角色加起來只補一次；當天還有下一次就不用補
        if (rest.some(at => at > now) || !mayCatchUp()) continue;
        from = now + 3 * MIN;
        const at = pick(from, Math.min(end, from + 25 * MIN), time => clear(time, rest));
        if (at !== null) kept.push({ id: visit.id, at });
        continue;
      }
      if (clear(Math.max(visit.at, now), rest)) { kept.push(visit); continue; }
      // 剛聊完、他改去忙、跟別的撞到：同一天換個時間，換不到就不來了
      from = Math.max(from + 5 * MIN, talked + GAP_MS);
      const at = pick(from, end, time => clear(time, rest));
      if (at !== null) kept.push({ id: visit.id, at });
    }
    item.visits = kept;
  }

  for (let offset = 0, day = today; offset <= LOOKAHEAD_DAYS; offset += 1, day = nextDay(day)) {
    let plan = days.find(item => item.day === day);
    if (!plan) {
      const eve = nextDay(day, -1);
      const before = [...days.filter(item => item.day === eve).flatMap(item => item.visits), ...visitUses().filter(item => item.characterId === characterId && item.day === eve)].map(item => item.at);
      plan = drawDay(characterId, session.id, day, prefs, zone, now, before);
      days.push(plan);
    }
    if (plan.visits.length) break;
  }
  const placed = place(characterId, session, days, now);
  if (JSON.stringify(placed) !== JSON.stringify(visitDays(characterId))) saveVisitDays(characterId, placed);
  const [wake] = wakesOf(characterId);
  if (wake && !wakes.some(item => item.id === wake.id && item.fireAt === wake.fireAt)) void import("./push-bailout-client").then(mod => mod.armTimedWakeBailout(wake)).catch(() => undefined);
}

const roomOf = (characterId: string): ChatSession | undefined => loadChatSessions().find(item => !item.isGroup && item.contactId === characterId && !item.isBlacklisted);
/** 還沒聊過的人不會來 */
export const canVisit = (characterId: string): boolean => Boolean(roomOf(characterId));

/** 對一次：該抽的抽，不能來的時間換掉。sessionId：只看這個聊天室的那一位 */
export function syncRandomVisits(now = Date.now(), sessionId?: string): void {
  const people = randomVisitIds();
  if (!people.length || isAutoApiPaused() || !loadChatSessions().length) return; // 聊天還沒讀進來，不能當成沒聊過
  let caughtUp = false;
  const mayCatchUp = () => { if (caughtUp) return false; caughtUp = true; return true; };
  // 每次換個順序：補來的不會總是同一位
  for (const characterId of people.map(id => ({ id, order: Math.random() })).sort((a, b) => a.order - b.order).map(item => item.id)) {
    const room = roomOf(characterId);
    if (sessionId && room?.id !== sessionId) continue;
    if (!room || isCharacterGone(characterId)) { forgetVisits(characterId); continue; }
    sync(characterId, room, now, mayCatchUp);
  }
}

/** 還沒來的都拿掉；來過的紀錄留著，一天幾次才算得準 */
function forgetVisits(characterId: string): void {
  for (const wake of wakesOf(characterId)) drop(wake);
  if (visitDays(characterId).length) saveVisitDays(characterId, []);
}

/** 她改了開關、時段或次數：照新的重抽 */
export function setRandomVisit(characterId: string, change: Partial<VisitPrefs>, now = Date.now()): void {
  saveVisitPrefs(characterId, change);
  forgetVisits(characterId);
  syncRandomVisits(now, roomOf(characterId)?.id);
}

/** 到點了，現在還能不能來：先對過一次，剛聊完、在忙的已經換了時間 */
export function randomVisitReady(wake: TimedWakeSchedule, now: number): boolean {
  syncRandomVisits(now, wake.sessionId);
  return wakesOf(wake.characterId).some(item => item.id === wake.id && item.fireAt <= now);
}
export function markRandomVisitCame(wake: TimedWakeSchedule, now = Date.now()): void {
  const days = visitDays(wake.characterId), day = days.find(item => item.visits.some(visit => visit.id === wake.id))?.day ?? zonedDay(new Date(wake.fireAt), herTimeZone());
  markVisitUsed({ id: wake.id, characterId: wake.characterId, day, at: now });
  saveVisitDays(wake.characterId, days.map(item => ({ ...item, visits: item.visits.filter(visit => visit.id !== wake.id) })));
}

/** 設定頁那一列：不說幾點，也不說今天到底會不會來 */
export function visitHint(characterId: string, now = Date.now()): string {
  const prefs = visitPrefs(characterId);
  if (!prefs.on) return "";
  if (!canVisit(characterId)) return "先聊過才會來";
  const zone = herTimeZone(), today = zonedDay(new Date(now), zone);
  if (visitsUsedOn(characterId, today) >= prefs.cap) return "今天來過了";
  return windowOf(today, prefs, zone).end > now ? "今天可能會來" : "明天可能會來";
}
