// lib/not-for-user.ts — 會寫到使用者的 App：整包一定有「禁止替她決定或說話」。
// 看這一包真的有沒有送，不看內建文風的開關；已經有不代寫那句的不再講一次。
import { NOT_FOR_USER_RULE } from "./chat-offline-bridge";
import { PROSE_NOT_FOR_USER } from "./house-prose";
import { pack, type Message, type Names } from "./prompt-pack";

export const SPEAK_FOR_USER_BAN = "- 禁止替{{user}}決定或說話。";
const TITLE = "**不代寫{{user}}**";

/** 整包沒有就在後面補一則 */
export function banSpeakingForUser<T extends Message>(messages: T[], names: Names): void {
  const p = pack(messages, names);
  if (p.has(PROSE_NOT_FOR_USER) || p.has(TITLE) || p.has(NOT_FOR_USER_RULE)) return;
  messages.push({ role: "system", content: SPEAK_FOR_USER_BAN.split("{{user}}").join(names.user) } as T);
}

/** 自己組字串的 App：這些行裡沒有才給 */
export const speakForUserBanFor = (lines: readonly string[], user: string): string =>
  lines.some(line => line.includes(PROSE_NOT_FOR_USER)) ? "" : SPEAK_FOR_USER_BAN.split("{{user}}").join(user);
