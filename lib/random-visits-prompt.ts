// lib/random-visits-prompt.ts — 「隨機找你」到了時間給模型看的那一段。開口、限制沿用主動訊息原有的規則，這裡只多說由頭從哪來。
import { PREV_PROACTIVE_CONTENT_LINES, PROACTIVE_LIMITS, PROACTIVE_OPEN_RULE } from "./chat-alive";
import { reword } from "./prompt-wording";
import { loadChatMessages } from "./chat-storage";
import { resolveUserIdentity } from "./settings-storage";
import type { TimedWakeSchedule } from "./timed-wake-storage";

export const RANDOM_VISIT_REASON = "由頭從你自己這邊來：你此刻的行程、剛發生的事，或剛看到、聽到的東西，挑一件具體的。要跟「當前正在進行的日程」和「此刻」對得上。";

export function buildRandomVisitPrompt(wake: Pick<TimedWakeSchedule, "characterId" | "sessionId">): string {
  const userName = resolveUserIdentity(wake.characterId, "chat")?.name?.trim() || "對方";
  const last = loadChatMessages(wake.sessionId, 60).filter(item => (item.role === "user" || item.role === "assistant") && !item.isRetracted).pop();
  return [
    "<random_visit_instruction>",
    `這會兒你想起${userName}，主動傳訊息過去。這次要傳。`,
    RANDOM_VISIT_REASON,
    ...(last?.role === "user" ? [`${userName}上次傳的你還沒回，先接著回，再說你的事。`] : []),
    reword(PROACTIVE_OPEN_RULE).replaceAll("{{user}}", userName),
    `${PREV_PROACTIVE_CONTENT_LINES[0]}${PROACTIVE_LIMITS}`.replaceAll("{{user}}", userName),
    "</random_visit_instruction>",
  ].join("\n");
}
