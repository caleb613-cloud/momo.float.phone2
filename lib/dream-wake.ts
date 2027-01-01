// lib/dream-wake.ts — 夢醒之後：他在自己真實的此刻醒來（所在地、時間、日程、世界觀照真實設定），寫一段他自己的反應。
// 偷看一場夢與寫一場夢共用。醒來段落只存在夢境劇場，不寫回聊天與記憶。
import { lengthLimitText } from "./length-limits";
import { formatZonedChineseDateTime, getSystemTimeZone, getZonedWeekday, normalizeTimeZone } from "./character-time";
import { getCurrentCalendarScheduleForPrompt, loadCalendarWeekPlan, zonedWallClock } from "./calendar-storage";
import { formatIsoDate, getWeekStartIso } from "./calendar-utils";
import { getScheduleNow } from "./schedule-now";
import { isUnagreedUserPlan, loadUserPlanContext, USER_PLAN_TAG } from "./schedule-user-plan";
import { dreamCastWakeRule, type DreamCast } from "./dream-variety";
import { buildAppRealWorldBlock, isAiSelfCharacter } from "./real-world/prompt";

export const DREAM_WAKE_MIN_CHARS = 300;
export const DREAM_WAKE_MAX_CHARS = 500;
/** 入夢（偷看一場夢）的醒來固定這麼長：夢本身就短，不跟著設定裡的夢境字數變長 */
export const DREAM_PEEK_WAKE_MIN_CHARS = 200;
export const DREAM_PEEK_WAKE_MAX_CHARS = 300;
const PEEK_WAKE_LENGTH = `這一段只寫 ${DREAM_PEEK_WAKE_MIN_CHARS}～${DREAM_PEEK_WAKE_MAX_CHARS} 字，禁止超過 ${DREAM_PEEK_WAKE_MAX_CHARS} 字`;
/** 寫一場夢的醒來寫多長：設定裡填了夢境字數就照填的 */
export const dreamWakeLengthText = (): string => lengthLimitText("dream") || `${DREAM_WAKE_MIN_CHARS}～${DREAM_WAKE_MAX_CHARS} 字`;

/** 他醒來的這一刻：時間、正在進行的日程、今天接下來的安排，加上現實世界段（世界觀、所在地、天氣）。讀不到的就不寫。 */
export function buildDreamWakeReality(input: { characterId: string; name: string; userName: string; timeZone?: string | null; now?: Date }): string {
  const now = input.now ?? new Date();
  const tz = normalizeTimeZone(input.timeZone) || getSystemTimeZone();
  const lines: string[] = [];
  if (isAiSelfCharacter(input.characterId)) {
    // 本體角色沒有真的睡覺：當成一起想像的醒來
    return buildAppRealWorldBlock({ characterId: input.characterId, characterName: input.name, characterTimeZone: tz, userName: input.userName, imaginative: true });
  }
  try {
    lines.push(`你醒來的時間：${formatZonedChineseDateTime(now, tz)}，${getZonedWeekday(now, tz)}`);
  } catch { /* 時區有問題就不寫時間 */ }
  try {
    const current = getCurrentCalendarScheduleForPrompt("character", input.characterId, now, tz);
    if (current && current !== "無") lines.push(`你日程上這個時段：${current}`);
    const place = getScheduleNow(input.characterId, now, tz).place;
    if (place && current === "無") lines.push(`你人在：${place}`);
    const wall = zonedWallClock(now, tz);
    const names = loadUserPlanContext(input.characterId);
    const date = formatIsoDate(wall);
    const minutes = wall.getHours() * 60 + wall.getMinutes();
    const plan = loadCalendarWeekPlan("character", input.characterId, getWeekStartIso(wall));
    const upcoming = (plan?.items ?? [])
      .filter(item => item.date === date && !item.cancelled && toMinutes(item.startTime) > minutes)
      .sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime))
      .slice(0, 3)
      .map(item => `${item.startTime} ${item.title}${isUnagreedUserPlan(item, names) ? USER_PLAN_TAG : ""}${item.location ? `＠${item.location}` : ""}`);
    if (upcoming.length) lines.push(`你今天接下來的安排：${upcoming.join("；")}`);
  } catch { /* 沒有日程不擋 */ }
  const realWorldRaw = buildAppRealWorldBlock({ characterId: input.characterId, characterName: input.name, characterTimeZone: tz, userName: input.userName });
  // 關係已在夢的素材裡寫過；醒來不是跟她互動，不帶「照這個關係互動」那行
  const realWorld = realWorldRaw.split(/\r?\n/).filter(l => !/^- 你和.{1,20}的關係：/.test(l)).join("\n");
  return [lines.length ? `### 你醒來的此刻\n${lines.map(l => `- ${l}`).join("\n")}` : "", realWorld].filter(Boolean).join("\n\n");
}

function toMinutes(t: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
}

/** 醒來段落的寫法。lastWake：上一次醒來寫的（節錄），用來避開同樣的動作。aware：他在夢裡知不知道是夢。lengthByUser：寫一場夢時才是 true，她寫明醒來要多長就照她的，字數只是沒寫明時的預設；入夢是 false，固定短短一段。alone：這次請求前面沒有「禁止照抄聊天」那一條（補寫醒來），這裡自己帶。 */
export function dreamWakeRules(names: { char: string; user: string }, aware: boolean, cast?: DreamCast, lengthByUser = false, lastWake = "", alone = true, noThoughts = false): string[] {
  const { char, user } = names;
  // 她填了字數：先照她寫明的、沒寫明照填的，整包最後那段會講，這裡不再講一次
  const length = !lengthByUser
    ? `，第三人稱。${PEEK_WAKE_LENGTH}，分成幾段。`
    : lengthLimitText("dream")
      ? "。長短照最後那段寫的，分成幾段；短到一句就不用分段。"
      : `。長短先照${user}的：主題或夢裡寫明醒來要多長、幾句，就照那個寫，禁止湊到下面的字數，短到一句就不用分段；沒有寫明才是 ${dreamWakeLengthText()}，分成幾段。`;
  return [
    `- 這一段寫的是夢結束後，${char}在現實裡醒來${length}`,
    `- 醒來只有${char}一個人：這一段可以完全沒有對白；禁止為了湊句數編出旁人、電話或對話。`,
    `- 醒來的地點、時間、狀態照上面「你醒來的此刻」與現實世界的設定：在自己平常會在的地方、這個時間該做的事（例如快遲到、該去上班、還能再賴一下）；不要另編地點。`,
    `- ${user}不在身邊：${char}是一個人在自己的世界醒來；如果你們隔著世界，就更不可能在身邊。不要寫${user}出現、說話或做任何事，也不要替${user}編造現實裡的言行。`,
    `- 內容是${char}自己的反應：夢的餘韻、剛醒的恍惚、零碎想起的夢裡畫面（用畫面帶過${alone ? "，不引用聊天原句，也不提聊天紀錄" : ""}），以及起床後做的一兩件小事。`,
    ...(lastWake ? [`- 上一次醒來寫的是「${lastWake}」。這次醒來後的動作禁止跟上一次一樣，換個說法也算；地點照舊合理，不用為了不同換地方。`] : []),
    aware
      ? `- ${char}在夢裡就知道是夢：醒來時是「果然是夢」的心情，可以有一點捨不得或好笑。`
      : `- ${char}在夢裡一直以為是真的：醒來那一刻才發現原來是夢，寫出這個落差。`,
    `- 夢裡換過的身分、世界、年代和兩人怎麼認識，醒來就不算數：${char}是角色設定裡的自己，跟${user}的關係照設定；禁止當成真的發生過，也禁止說成前世或回憶。`,
    ...dreamCastWakeRule(cast, names),
    `- 現實什麼都沒改變，不要讓夢裡的事延續到現實；結尾停在他自己的一個小動作${noThoughts ? "" : "或念頭"}上，不要總結、不要說教。`,
  ];
}
