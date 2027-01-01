// lib/letter-post.ts — 時光信的郵差時間：信照收信人那邊的早上或中午送到，回信當天傍晚前送到。
// 全部是純函式：同一封信每次算都一樣，重開不會變；夏令時間照時區當天的實際偏移。
import { getZonedWeekday } from "./character-time";
import { zonedWallClock } from "./calendar-storage";

/** 郵差送信的時段：09:00～12:30 */
export const POST_FROM_MINUTE = 9 * 60;
export const POST_TO_MINUTE = 12 * 60 + 30;
/** 回信最晚 17:30 送到 */
export const REPLY_LATEST_MINUTE = 17 * 60 + 30;
const MINUTE = 60_000;
/** 寄出後至少隔這麼久才會送到：兩邊差很多小時時，「隔天早上」可能比寄出還早 */
const MIN_TRAVEL_MS = 6 * 60 * MINUTE;
/** 收到之後至少過這麼久，回信才到得了 */
const MIN_REPLY_MS = 45 * MINUTE;

/** 同一個字串永遠得到同一個 0～1 的數 */
function steady(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return ((hash ^ (hash >>> 13)) >>> 0) / 4294967296;
}
const between = (seed: string, from: number, to: number) => from + Math.floor(steady(seed) * (to - from + 1));

const pad = (n: number) => String(n).padStart(2, "0");
export function zonedDay(date: Date, timeZone: string): string {
  const wall = zonedWallClock(date, timeZone);
  return `${wall.getFullYear()}-${pad(wall.getMonth() + 1)}-${pad(wall.getDate())}`;
}
function minuteOfDay(date: Date, timeZone: string): number {
  const wall = zonedWallClock(date, timeZone);
  return wall.getHours() * 60 + wall.getMinutes();
}
export function nextDay(day: string, days = 1): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** 那個時區那一天的第幾分鐘，換成真正的時刻 */
export function zonedInstant(day: string, minute: number, timeZone: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  const wanted = Date.UTC(y, m - 1, d, 0, minute);
  let at = wanted;
  // 偏移要用那個時刻自己的（夏令時間），算兩次就會穩定
  for (let i = 0; i < 3; i += 1) {
    const wall = zonedWallClock(new Date(at), timeZone);
    const shown = Date.UTC(wall.getFullYear(), wall.getMonth(), wall.getDate(), wall.getHours(), wall.getMinutes());
    if (shown === wanted) break;
    at += wanted - shown;
  }
  return new Date(at);
}

/** 真的有這一天 */
const isDay = (day: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(`${day}T00:00:00Z`)) && nextDay(day, 0) === day;

export type PostedLetter = { id: string; writtenAt: string; deliverOn: string };

/** 這封信哪一刻送到：寄達日當天，收信人那邊的 09:00～12:30。寄達日壞掉的回 Invalid Date，不會送、也不擋別封 */
export function letterArrival(letter: PostedLetter, recipientZone: string): Date {
  if (!isDay(letter.deliverOn)) return new Date(NaN);
  const minute = between(letter.id, POST_FROM_MINUTE, POST_TO_MINUTE);
  const written = Date.parse(letter.writtenAt);
  let day = letter.deliverOn;
  let at = zonedInstant(day, minute, recipientZone);
  for (let i = 0; i < 3 && Number.isFinite(written) && at.getTime() < written + MIN_TRAVEL_MS; i += 1) {
    day = nextDay(day);
    at = zonedInstant(day, minute, recipientZone);
  }
  return at;
}

/** 回信哪一刻送到：收到後兩三個小時，寄信人那邊 17:30 以前；當天送不了就是下一個早上 */
export function replyArrival(id: string, receivedAt: Date, senderZone: string): Date {
  const wish = new Date(receivedAt.getTime() + between(`${id}:reply`, 120, 180) * MINUTE);
  const wishMinute = minuteOfDay(wish, senderZone);
  const wishDay = zonedDay(wish, senderZone);
  if (wishMinute >= POST_FROM_MINUTE && wishMinute <= REPLY_LATEST_MINUTE) return wish;
  const morning = (day: string) => zonedInstant(day, between(`${id}:reply-morning`, POST_FROM_MINUTE, POST_TO_MINUTE), senderZone);
  if (wishMinute < POST_FROM_MINUTE) return morning(wishDay);
  // 只差一點就過了傍晚：趕在 17:30 送到
  const latest = zonedInstant(zonedDay(receivedAt, senderZone), REPLY_LATEST_MINUTE, senderZone);
  if (latest.getTime() - receivedAt.getTime() >= MIN_REPLY_MS) return latest;
  return morning(nextDay(wishDay));
}

/** 他寫回信的時刻：收到後過一會兒，一定在送到之前 */
export function replyWrittenAt(id: string, receivedAt: Date, arrival: Date): Date {
  const at = receivedAt.getTime() + between(`${id}:write`, 25, 70) * MINUTE;
  return new Date(Math.min(at, arrival.getTime() - 10 * MINUTE));
}

export function dayPart(date: Date, timeZone: string): string {
  const hour = minuteOfDay(date, timeZone) / 60;
  if (hour < 5) return "凌晨";
  if (hour < 11) return "早上";
  if (hour < 13) return "中午";
  if (hour < 18) return "下午";
  return hour < 23 ? "晚上" : "深夜";
}

/** 「2026-12-29（週二）早上」 */
export function describeMoment(date: Date, timeZone: string): string {
  return `${zonedDay(date, timeZone)}（${getZonedWeekday(date, timeZone)}）${dayPart(date, timeZone)}`;
}

const TIME_WORDS = "「今晚」「明天」這類話可以寫，一律從你寫信的那一天算起。問候和時間要跟寫信的時段一致：禁止把白天寫的信寫成晚上，禁止道晚安或說半夜才收到，除非寫信當下真的是晚上。";

/** 寫給未來的信：對方要到寄達日才讀到。她請他寫的、他自己主動寫的共用；pick：怎麼選日子、日子選好了沒 */
export function readLaterRule(userName: string, pick = "先決定寄達日再寫正文，"): string {
  return `照寫信當下的日子和心情寫，同時記得${userName}要到寄達日才會讀到，中間可能隔了幾天、幾週或幾個月。寫信這幾天的事，${userName}讀到時已經是以前的事；可以寫，但要讓${userName}看得懂那是你寫信那時候的事。禁止當成${userName}馬上就會讀到：禁止問${userName}此刻、今天的狀況，好像等著馬上回答。可以想到${userName}收到信的那天，但那天會發生什麼你還不知道，禁止寫成已經發生。${pick}正文要跟這個日期對得上。`;
}

/** 寫信當下是哪一天、什麼時段，對方哪天讀到（寫給未來的信）。deliverOn：接著寫時，已經選好的寄達日 */
export function writingMomentRule(now: Date, writerZone: string, userName: string, deliverOn?: string): string {
  const left = deliverOn ? Math.round((Date.parse(deliverOn) - Date.parse(zonedDay(now, writerZone))) / 86_400_000) : 0;
  return `你寫這封信的當下，你那邊是 ${describeMoment(now, writerZone)}。信會在寄達日的早上或中午送到${userName}手上。${TIME_WORDS}${readLaterRule(userName, deliverOn ? `寄達日已經選好是 ${deliverOn}，離寫信那天 ${left} 天，` : undefined)}`;
}

/** 收到、寫信、送到各是什麼時候（慢信的回信） */
export function replyMomentRule(input: { receivedAt: Date; writtenAt: Date; arrival: Date; writerZone: string; userZone: string; userName: string }): string {
  const { receivedAt, writtenAt, arrival, writerZone, userZone, userName } = input;
  const sameDay = zonedDay(receivedAt, userZone) === zonedDay(arrival, userZone);
  return `你在你那邊的 ${describeMoment(receivedAt, writerZone)}收到這封信。你寫回信的當下，你那邊是 ${describeMoment(writtenAt, writerZone)}。回信會在${userName}那邊的${sameDay ? "當天" : "隔天"}${dayPart(arrival, userZone)}送到。${TIME_WORDS}`;
}
