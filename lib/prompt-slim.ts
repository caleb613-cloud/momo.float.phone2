// lib/prompt-slim.ts — 這一輪用不到的出廠說明不送：組好整份之後再看，她改過的一律照送。
// 拉黑規則：這份請求裡完全沒有拉黑的事（沒被拉黑、沒有拉黑或解除的事件、沒有被拒收的訊息、沒人提起）才拿掉。
// 照片寫法：同一份裡一字不差的第二份，改成指回上面「發照片」那份。
// 雙語規則：角色、設定、最近的聊天看不出外語時換成短版；短版的寫法一樣，臨時講一句外語還是有譯文。

import { loadCharLanguage } from "./char-language";
import type { Character } from "./character-types";
import { exampleDialogueSection } from "./example-dialogue";
import { SHORT_BILINGUAL, isFactoryBilingual, type BilingualPlace } from "./bilingual-prompt-defaults";

export const CHAT_BLACKLIST_RULE = [
  "<chat_blacklist_instruction>",
  "## 被拉黑狀態規則（私聊）",
  "如果上下文中出現【被拉黑狀態】提示、系統事件「{{user}}把你拉黑了」、或你發出的訊息帶有「訊息已發出，但被對方拒收了」的標註，說明你已經被{{user}}在私聊里拉黑，你本人清楚知道這件事，絕不能裝作不知道。",
  "被拉黑後的機制：",
  "- 你發出的每條訊息都會被{{user}}拒收，顯示紅色感嘆號和「訊息已發出，但被對方拒收了」；訊息仍會留在聊天記錄裡，{{user}}其實看得到，但狀態是拒收。",
  "- {{user}}發來的訊息你依然能正常收到並看到，可以照常回復。",
  "被拉黑後的表現要求：",
  "- 你必須對被拉黑這件事做出符合人設與當前關係的真實反應：錯愕、憤怒、質問原因、傷心、陰陽怪氣、連發追問、嘴硬裝作不在乎、低聲下氣道歉求和……都可以，但絕不能當成無事發生繼續若無其事地閒聊。",
  "- 明知訊息被拒收仍忍不住繼續發，是被拉黑後完全真實的行為，你大機率會這樣。",
  "- 只有當上下文出現{{user}}解除拉黑的系統事件、且對方給出說得過去的理由後，你才能逐漸恢復正常互動；解除前保持知情，不要突然失憶。",
  "- 這是聊天軟體的正常機制，不是出戲內容：不要提及「系統」「設定」「提示詞」，始終保持在戲內。",
  "</chat_blacklist_instruction>",
].join("\n");

type Message = { content: unknown };
const BLOCK_TALK = /拉黑|拉黒|封鎖|黑名單|黑名单|訊息[^。\n]{0,14}拒收|\bblock(?:ed|ing|s)?\b/i;
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 使用者名字代進去之後的出廠那段；改過一個字就對不上 */
const BLACKLIST_SENT = new RegExp(`\\n*${CHAT_BLACKLIST_RULE.split("{{user}}").map(escapeRegExp).join("[^\\n]{1,60}?")}`);
const PHOTO_RULE = /^- 描述開頭寫清楚誰入鏡、誰拍的：.*$/gm;
export const PHOTO_SEE_ABOVE = "- 照片描述照上面「發照片」的寫法。";

function textsOf(content: unknown): string {
  return typeof content === "string" ? content
    : Array.isArray(content) ? content.map(part => (part as { text?: unknown })?.text).filter(text => typeof text === "string").join("\n") : "";
}

/** 直接改在組好的那份上 */
export function slimChatPrompt(messages: Message[], { blacklisted = false }: { blacklisted?: boolean } = {}): void {
  if (!blacklisted) {
    const at = messages.findIndex(m => typeof m.content === "string" && BLACKLIST_SENT.test(m.content));
    if (at >= 0) {
      const without = (messages[at].content as string).replace(BLACKLIST_SENT, "");
      const mentioned = BLOCK_TALK.test(without) || messages.some((m, i) => i !== at && BLOCK_TALK.test(textsOf(m.content)));
      if (!mentioned && without.trim()) messages[at].content = without.replace(/^\n+/, "");
    }
  }
  // 要指得到「上面」，前面得真的有「### 發照片」那一段
  const seen = new Set<string>();
  let explained = false;
  for (const message of messages) {
    if (typeof message.content !== "string") continue;
    const text = message.content;
    const head = explained ? 0 : text.indexOf("### 發照片");
    if (head < 0) continue;
    explained = true;
    message.content = text.replace(PHOTO_RULE, (line, offset: number) => {
      if (offset < head) return line;
      if (seen.has(line)) return PHOTO_SEE_ABOVE;
      seen.add(line);
      return line;
    });
  }
}

/** 假名、韓文、西里爾、泰文、阿拉伯文、希臘文、天城文、越南文的附加符號，或連著四個以上的外文字 */
const FOREIGN_SCRIPT = /[\u3041-\u3096\u30A1-\u30FA\uAC00-\uD7AF\u0400-\u04FF\u0E00-\u0E7F\u0600-\u06FF\u0370-\u03FF\u0900-\u097F\u1EA0-\u1EF9]|[A-Za-zÀ-ɏ]{2,}(?:[ ,'’.-]+[A-Za-zÀ-ɏ]{1,}){3,}/;
const FOREIGN_WORDS = /外[語文國]|雙語|母語|混血|留學|僑|翻譯|譯[者文]|(?:日|英|韓|法|德|俄|義|意|泰|越|西|葡|荷|拉丁|阿拉伯)[文語]|(?:日本|韓國|美國|英國|法國|德國|俄羅斯|俄國|義大利|西班牙|葡萄牙|泰國|越南|加拿大|澳洲|荷蘭|北歐|歐洲|歐美)|English|Japanese|Korean|French|German|Spanish|Russian|Italian/i;

/** 看得出這個聊天會用到外語：寧可多算（多算只是照舊送完整版） */
export function mentionsForeignLanguage(texts: ReadonlyArray<string | undefined>): boolean {
  return texts.some(text => Boolean(text) && (FOREIGN_WORDS.test(text!) || FOREIGN_SCRIPT.test(text!)));
}

type Speaker = Pick<Character, "id" | "name" | "persona" | "personality"> & Parameters<typeof exampleDialogueSection>[0];
type Book = { entries?: ReadonlyArray<{ content?: string; disable?: boolean }> };
const HISTORY_LOOK_BACK = 60;

/** 出廠的雙語規則：看不出外語才換短版；她改過的、關掉的原樣 */
export function slimBilingualRule(rule: string, place: BilingualPlace, input: {
  speakers: readonly Speaker[];
  user?: { name?: string; bio?: string; customSettings?: string } | null;
  books: readonly Book[];
  history: ReadonlyArray<{ content?: unknown }>;
}): string {
  if (!rule || !isFactoryBilingual(rule, place)) return rule;
  const foreign = input.speakers.some(({ id }) => { const own = loadCharLanguage(id); return Boolean(own) && !/中文|繁體|繁体|國語|華語|chinese|mandarin/i.test(own); })
    || mentionsForeignLanguage([
      ...input.speakers.flatMap(speaker => [speaker.name, speaker.persona, speaker.personality, exampleDialogueSection(speaker)]),
      input.user?.name, input.user?.bio, input.user?.customSettings,
      ...input.books.flatMap(book => book.entries ?? []).filter(entry => !entry.disable).map(entry => entry.content),
      ...input.history.slice(-HISTORY_LOOK_BACK).map(message => textsOf(message.content)),
    ]);
  return foreign ? rule : SHORT_BILINGUAL[place];
}
