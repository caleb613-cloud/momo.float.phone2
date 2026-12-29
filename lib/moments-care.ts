// lib/moments-care.ts — 朋友圈跟聊天共用的規矩：約好的事不重提、說話合常理、誰對誰做不寫反。
// 讀寫同一份冷卻紀錄：聊天提過的，朋友圈不再主動寫；朋友圈寫過的，聊天那邊也不會馬上再講。只做字串比對，不打 API。
import { CHAT_SENSE_RULE } from "./chat-alive";
import { loadCharGoals } from "./char-goals";
import type { Character } from "./character-types";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { loadChatMessages, loadChatSessions, type ChatMessage } from "./chat-storage";
import { coolingLines, coolingPlans, promisedPlans, type CoolingPlan } from "./plan-cooldown";
import { isAiSelfCharacter } from "./real-world/prompt";
import { loadRealWorldSettings } from "./real-world/types";
import { KNOWN_PLANS_RULE, peekRestedTopics, restedTopicLines } from "./rested-topics";
import { HELPER_RULE, WHO_DOES_WHAT_RULE } from "./who-does-what";

export type MomentsCareInput = {
  character: Pick<Character, "id" | "name" | "persona" | "personality">;
  userName: string;
  /** 這次送出的核心記憶和想起的記憶：從裡面找便利貼和約定 */
  memories: string;
  /** 她在這則動態或留言裡寫的：她自己提到的事照常回答 */
  hers?: readonly string[];
};

const line = (role: "user" | "assistant", content: string): ChatMessage => ({ id: "", sessionId: "", role, content, createdAt: new Date().toISOString(), status: "sent" }) as ChatMessage;
const privateHistory = (characterId: string): ChatMessage[] => {
  const session = loadChatSessions().find(item => !item.isGroup && item.contactId === characterId);
  return session ? loadChatMessages(session.id).slice(-160) : [];
};

function cooling({ character, userName, memories }: MomentsCareInput, history: ChatMessage[]): CoolingPlan[] {
  const pins = (memories.match(/【近期要記得】[^\n]*/g) ?? []).flatMap(text => text.replace("【近期要記得】", "").split("；")).filter(Boolean);
  const { goals, events = [] } = isAiSelfCharacter(character.id) ? { goals: [] } : loadCharGoals(character.id);
  return coolingPlans({
    characterId: character.id,
    plans: [...pins.map(text => ({ text, loose: true })), ...promisedPlans(memories), ...goals.map(goal => ({ text: goal.text })), ...events.map(event => ({ text: event.what }))],
    history,
    now: Date.now(),
    timeZone: normalizeTimeZone(loadRealWorldSettings().user.timeZone) || getSystemTimeZone(),
    skip: [character.name, userName, character.persona ?? "", character.personality ?? ""],
  });
}

/** 角色自己發文、留言、回覆時帶的那一段 */
export function momentsCareBlock(input: MomentsCareInput): string {
  const lines = [KNOWN_PLANS_RULE, HELPER_RULE];
  try {
    const chat = privateHistory(input.character.id);
    const history = [...chat, ...(input.hers ?? []).filter(text => text.trim()).map(text => line("user", text))];
    // 她在這則動態或留言裡自己寫到的，這次照她寫的；存著的清單只由聊天更新
    lines.push(...restedTopicLines(peekRestedTopics(input.character.id, chat, input.hers), [], input.userName), ...coolingLines(cooling(input, history), input.userName));
  } catch { /* 讀不到就只帶規則 */ }
  return momentsRules(lines);
}

/** 路人留言只帶共同的規則，不知道你們的約定 */
export const momentsRules = (lines: readonly string[] = []): string => `### 寫之前\n${[...lines, CHAT_SENSE_RULE, WHO_DOES_WHAT_RULE].map(text => `- ${text}`).join("\n")}`;

/** 朋友圈寫出去之後記一筆：今天已經提過了。她剛問起才答的不算 */
export function noteMomentsMention(input: MomentsCareInput, written: string): void {
  if (!written.trim()) return;
  try {
    cooling(input, [...privateHistory(input.character.id), ...(input.hers ?? []).filter(text => text.trim()).map(text => line("user", text)), line("assistant", written)]);
  } catch { /* 記不到不影響發文 */ }
}
