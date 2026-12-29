// lib/story-phone-transcript.ts — 小手機聊完接回劇情的那段逐字稿，送給模型前照現在的聊天室再看一次。
// 「聊天接進劇情」自己關掉的：整段不送（沒碰過的照送）。原句在聊天室收回、刪掉、改過：只拿掉那一句。只改送出的那一份，存著的不動。
import { isChatStorageHydrated, loadChatMessages, loadChatSessions, type ChatMessage } from "./chat-storage";
import { STORY_PHONE_TRANSCRIPT_PREFIX } from "./story-failure";
import type { StoryMessage, StoryPhoneSource } from "./story-storage";
import { compareTime } from "./time-order";

export const isPhoneTranscript = (message: Pick<StoryMessage, "role" | "rawContent">): boolean =>
  message.role === "system" && message.rawContent.startsWith(STORY_PHONE_TRANSCRIPT_PREFIX);

/** 跟寫進逐字稿時一樣的那句字：照片這類沒有字的寫描述 */
const shownText = (message: ChatMessage): string =>
  (message.content ?? "").trim() || message.mediaData?.label || (message.mediaType ? `[${message.mediaType}]` : "");

/** 記得是哪幾則的：收回、改過、不在了的那幾句 */
function goneLines(source: StoryPhoneSource): Set<number> {
  const byId = new Map(loadChatMessages(source.sessionId).map(message => [message.id, message]));
  return new Set(source.lines.flatMap((line, i) => {
    const message = byId.get(line.id);
    // 聊天室還沒讀進來時看不到，不能當成刪掉了
    const gone = message ? Boolean(message.isRetracted) || (message.content ?? "") !== line.content : isChatStorageHydrated();
    return gone ? [i] : [];
  }));
}

/** 以前存的沒記是哪幾則：照字比對，跟收回的那則一模一樣才算；刪掉、改過的原句已經找不到，對不上就留著 */
function dropRetractedByText(body: string, at: string, characterIds: readonly string[]): string {
  const before = loadChatSessions()
    .filter(session => session.isGroup || characterIds.includes(session.contactId))
    .map(session => loadChatMessages(session.id).filter(message => message.origin === "story_floating_phone" && compareTime(message.createdAt, at) <= 0))
    .filter(messages => messages.length > 0);
  // 逐字稿是那次聊完馬上接的：前面最近在小手機說過話的那間就是它
  const lastAt = (messages: ChatMessage[]) => messages.reduce((last, message) => compareTime(message.createdAt, last) > 0 ? message.createdAt : last, messages[0].createdAt);
  const said = before.sort((a, b) => compareTime(lastAt(b), lastAt(a)))[0];
  if (!said?.some(message => message.isRetracted)) return body;
  const speakers = new Set(said.flatMap(message => message.role === "assistant" && message.senderName ? [message.senderName] : []));
  const lines: string[] = [];
  for (const line of body.split("\n")) {
    // 一句話裡有換行的，後面幾行跟著同一句
    if (!lines.length || [...speakers].some(name => line.startsWith(`${name}：`))) lines.push(line);
    else lines[lines.length - 1] += `\n${line}`;
  }
  const sources = lines.map((line, i) => said.filter(message => i === 0
    ? message.role === "user" && line.slice(line.indexOf("：") + 1) === shownText(message)
    : message.role === "assistant" && line === `${message.senderName}：${shownText(message)}`));
  return lines.filter((line, i) => {
    // 同一句說過好幾次：這段裡倒數第幾句，就看那幾則裡倒數第幾則
    const later = i === 0 ? 0 : lines.slice(i + 1).filter(other => other === line).length;
    return !sources[i].at(-1 - later)?.isRetracted;
  }).join("\n");
}

function forSend(message: StoryMessage, characterIds: readonly string[]): string {
  const [head, ...rest] = message.rawContent.split("\n");
  const body = rest.join("\n");
  let kept = body;
  if (message.phone) {
    const { lines } = message.phone, gone = goneLines(message.phone);
    if (body === lines.map(line => line.text).join("\n")) kept = lines.filter((_, i) => !gone.has(i)).map(line => line.text).join("\n");
    // 這段逐字稿她自己改過：還是原句的那幾句才拿掉
    else kept = [...gone].reduce((text, i) => text.replace(`\n${lines[i].text}\n`, () => "\n"), `\n${body}\n`).replace(/^\n|\n$/g, "");
  } else kept = dropRetractedByText(body, message.createdAt, characterIds);
  return kept.trim() ? `${head}\n${kept}` : "";
}

/** 要送出去的前文：則數不變；整段不送的逐字稿內容是空的（空的系統訊息後面會濾掉） */
export function storyHistoryForSend(history: StoryMessage[], options: { phoneInContext: boolean; characterIds: readonly string[] }): StoryMessage[] {
  if (!history.some(isPhoneTranscript)) return history;
  return history.map(message => isPhoneTranscript(message)
    ? { ...message, rawContent: options.phoneInContext ? forSend(message, options.characterIds) : "" }
    : message);
}
