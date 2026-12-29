// 從一句話裡讀出約定的時間（「晚上七點」「下午3點半」「19:30」）。讀不出唯一一個就回 null，不猜。

import { halfWidthDigits } from "./number-draft";

const DIGITS: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function toNumber(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  const [tens, ones] = text.includes("十") ? text.split("十") : ["", text];
  const one = ones ? DIGITS[ones] ?? NaN : 0;
  return text.includes("十") ? (tens ? DIGITS[tens] ?? NaN : 1) * 10 + one : one;
}

const PART = "凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|今晚|明晚|後晚|晚間|夜裡|半夜|深夜";
const NUM = "\\d{1,2}|[零〇一二兩三四五六七八九十]{1,3}";
const MINUTES = "[二三四五]?十[一二三四五六七八九]?|零[一二三四五六七八九]";
// 「晚上七點」；中間隔幾個字、一個空格也算（「晚上 我們七點」），隔著標點不算
const TIME_RE = new RegExp(`(?:(${PART})(?:[ 　](?=[^，。！？、,.!?\\s\\d零〇一二兩三四五六七八九十]))?[^，。！？、,.!?\\s\\d零〇一二兩三四五六七八九十]{0,6})?\\s*(?<!\\d)(?:(\\d{1,2})[:：](\\d{2})(?!\\d)|(${NUM})\\s*點(?!心|餐|歌|滴|名|頭|開)(?:\\s*(半|整|一刻|三刻)|\\s*(\\d{2}|${MINUTES})(?!\\d)|\\s*(\\d|[一二三四五六七八九])\\s*分(?!鐘))?)`, "g");
/** 後面接這些的是別件事的時間，不是約的時間 */
const OTHER_EVENT_RE = /^\s*(?:半|多|左右|才|就|要|以前|以後|之前|之後)*\s*(?:下班|上班|下課|上課|放學|開會|會議|結束|起床|關門|打烊|截止)/;

function to24(part: string | undefined, hour: number): number | null {
  if (hour > 23) return null;
  // 「上午 19:00」自己就對不上，不猜
  if (hour > 12) return part && /凌晨|清晨|早上|上午/.test(part) ? null : hour;
  if (!part) return null;
  if (/凌晨|清晨|早上|上午/.test(part)) return hour === 12 ? (part === "凌晨" ? 0 : 12) : hour;
  if (part === "中午") return hour >= 11 ? hour : hour <= 2 ? hour + 12 : null;
  if (/下午|傍晚/.test(part)) return hour === 12 ? 12 : hour + 12;
  // 晚上、半夜：過了十二點算隔天，日期會不清楚
  return hour >= 5 && hour <= 11 ? hour + 12 : null;
}

export function readSpokenTime(input: string): string | null {
  const text = halfWidthDigits(input);
  const found = new Set<string>();
  for (const m of text.matchAll(TIME_RE)) {
    if (OTHER_EVENT_RE.test(text.slice((m.index ?? 0) + m[0].length))) return null;
    // 「有一點想你」不是時間
    if (!m[1] && m[4] === "一") continue;
    const clock = m[2] !== undefined;
    const rawHour = clock ? Number(m[2]) : toNumber(m[4]);
    // 「19:30」「09:30」本身就說清楚了；「7:30」沒說上午下午，不猜
    const hour = clock && !m[1] && /^0\d$/.test(m[2]) ? rawHour : to24(m[1], rawHour);
    const minute = clock ? Number(m[3]) : m[5] === "半" ? 30 : m[5] === "一刻" ? 15 : m[5] === "三刻" ? 45 : (m[6] ?? m[7]) ? toNumber((m[6] ?? m[7]).replace(/^零/, "")) : 0;
    if (hour === null || !Number.isFinite(hour) || !(minute >= 0 && minute <= 59)) return null;
    found.add(`${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`);
  }
  return found.size === 1 ? [...found][0] : null;
}
