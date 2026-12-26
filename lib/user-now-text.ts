// lib/user-now-text.ts — 給沒有聊天時間軸的 App（小紅書網友、脆）一句「現在」：照現實世界設定的使用者時區，沒設用手機時區。
// 「時間感知」關掉時一律回空字串，呼叫端整段不送。
import { formatZonedChineseDateTime, getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { resolvePromptTimeAware } from "./prompt-time";
import { loadRealWorldSettings } from "./real-world/types";

const PERIODS: ReadonlyArray<[number, string]> = [[5, "凌晨"], [11, "早上"], [13, "中午"], [18, "下午"], [24, "晚上"]];

/** 例：2026年3月5日（星期四）21:30，晚上。日期看不懂或時間感知關閉回空。 */
export function userTimeText(at: Date | string | undefined = new Date()): string {
  if (!resolvePromptTimeAware() || !at) return "";
  // Threads 給的時差是 +0000，補上冒號，舊版 Safari 才讀得懂
  const date = typeof at === "string" ? new Date(at.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")) : at;
  if (Number.isNaN(date.getTime())) return "";
  const timeZone = normalizeTimeZone(loadRealWorldSettings().user.timeZone) || getSystemTimeZone();
  const text = formatZonedChineseDateTime(date, timeZone);
  const weekday = new Intl.DateTimeFormat("zh-TW", { timeZone, weekday: "long" }).format(date);
  const hour = Number(text.match(/(\d{2}):\d{2}$/)?.[1] ?? 0);
  return `${text.replace(/(\d{2}:\d{2})$/, `（${weekday}）$1`)}，${PERIODS.find(([end]) => hour < end)?.[1] ?? "晚上"}`;
}
