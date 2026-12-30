// lib/said-wake-prompt.ts — 他說過晚點會來，到了時間給模型看的那一段。
import { PROACTIVE_LIMITS } from "./chat-alive";
import { restedTopicsOf } from "./rested-topics";
import { resolveUserIdentity } from "./settings-storage";
import type { TimedWakeSchedule } from "./timed-wake-storage";

const agoText = (ms: number): string => {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return minutes < 90 ? `約 ${minutes} 分鐘前` : minutes < 36 * 60 ? `約 ${Math.round(minutes / 60)} 小時前` : "前兩天";
};

/** 每次都帶的規則。只寫規則，不放例句 */
export const SAID_WAKE_RULES = [
  "- 這是接著剛才那段對話往下說：從你們剛才聊到的，或你剛去做的那件事接起。禁止重新打招呼，禁止當成新的一次開場。",
  "- 禁止解釋你為什麼現在來，禁止提到你說過會來，禁止把那句話再講一遍。",
  "- 這次要傳訊息，禁止不發。",
];

export function buildSaidWakePrompt(wake: TimedWakeSchedule, at: number): string {
  const userName = resolveUserIdentity(wake.characterId, "chat")?.name?.trim() || "對方";
  const quote = wake.said?.quote ?? "";
  // 她後來說不要再提的，不把那句貼出來
  const shown = quote && !restedTopicsOf(wake.characterId).some(item => quote.includes(item.word)) ? `「${quote}」` : "晚點會再找對方";
  return [
    "<timed_wake_instruction>",
    `${agoText(at - wake.createdAt)}你跟${userName}說過${shown}。現在到了那個時候，換你傳訊息給${userName}。`,
    ...SAID_WAKE_RULES,
    `- ${PROACTIVE_LIMITS.replaceAll("{{user}}", userName)}`,
    "- 內容照 chat_output_format 的格式，禁止重複之前說過的話。",
    "</timed_wake_instruction>",
  ].join("\n");
}
