// lib/letter-notices.ts — 信的動靜留在私聊裡的那幾行淡淡的小字，和「她一直沒提起」時能不能問一次。
// 誰知道什麼：
// - sent（她寄出）、reply／letter（他的信送到她手上）只給她看，提示詞、記憶整理都讀不到。
// - arrived（她的信送到他手上）他讀得到全文。
// - wrote（他寫好寄出）畫面上沒有這一行，只讓他記得自己寫過什麼；她收到沒他不會知道。
import { deleteChatMessagesByIds, loadChatMessages, loadChatSessions, createOrGetSession, pushChatMessage, updateChatMessage, type ChatMessage, type LetterEvent } from "./chat-storage";
import { loadChatOfflineTurns } from "./chat-offline-storage";
import { isCharacterGone } from "./gone";
import { loadCharacters } from "./character-storage";
import { compareTime } from "./time-order";
import { nextDay, zonedDay } from "./letter-post";

/** 同一封信的同一件事只有一個編號：兩個分頁、還原備份都不會多出一行 */
export const letterNoticeId = (letterId: string, event: LetterEvent) => `letter_${letterId}_${event}`;

const LINE: Record<Exclude<LetterEvent, "wrote">, (name: string) => string> = {
  sent: name => `你寄出一封信給${name}`,
  arrived: name => `${name}收到你的信了`,
  reply: name => `${name}回信了`,
  letter: name => `${name}寄來一封信`,
};

export function pushLetterNotice(input: { characterId: string; letterId: string; event: LetterEvent; name: string; at: Date; /** 接在他的信後面寫的 */ answering?: boolean; /** 只給他和記憶整理讀的 */ told?: string }): void {
  const { characterId, letterId, event, name, at, told } = input;
  const id = letterNoticeId(letterId, event);
  const content = [
    event === "wrote" ? "" : event === "sent" && input.answering ? "你回信了" : LINE[event](name),
    told ? `<hidden-system>\n${told.replace(/<\/?hidden-system>/gi, "")}\n</hidden-system>` : "",
  ].filter(Boolean).join("\n");
  // 角色刪掉了：不為了一行小字把私聊重新建起來
  if (isCharacterGone(characterId)) return;
  const session = createOrGetSession(characterId);
  if (loadChatMessages(session.id).some(message => message.id === id)) {
    // 寫到一半的回信後來寫完了：他記得的是完整的那封
    if (event === "wrote") updateChatMessage(id, { content });
    return;
  }
  pushChatMessage({
    id,
    sessionId: session.id,
    role: "system",
    mediaType: told ? "system_instruction" : "tool_notice",
    mediaData: { letterEvent: event, letterId, ...(told ? { compactSystemInstruction: true, shortTermMemoryEvent: true } : {}) },
    content,
    createdAt: new Date(Math.min(at.getTime(), Date.now())).toISOString(),
  });
  // 正開著這個聊天室：那一行馬上出現
  if (event !== "wrote" && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: session.id } }));
}

/** 那封信不要了：這一行也不留 */
export function removeLetterNotice(characterId: string, letterId: string, event: LetterEvent): void {
  const session = loadChatSessions().find(item => !item.isGroup && item.contactId === characterId);
  if (session) deleteChatMessagesByIds(session.id, [letterNoticeId(letterId, event)]);
}

/** 他讀到的：她的信送到了 */
export function receivedLetterNote(userName: string, body: string, writtenOn: string, receivedAt: string): string {
  return [
    `${userName}在 ${writtenOn} 寫給你的慢信，你在你那邊的 ${receivedAt}收到。${userName}在信裡寫：`,
    `「${body}」`,
    `你會另外寫一封回信寄回去。禁止為了這封信在聊天裡另外回一次。${userName}自己提起這封信時可以聊。`,
  ].join("\n");
}

/** 他記得自己寫過、寄出過；收到沒是她的事 */
export function writtenLetterNote(userName: string, letter: { title?: string; body: string; reply: boolean; writtenOn: string; /** 他自己想寫的，她不知道有這封 */ own?: boolean }): string {
  return [
    `你在 ${letter.writtenOn} 寫了一封${letter.reply ? "回信" : "信"}寄給${userName}${letter.title ? `，標題「${letter.title}」` : ""}。你在信裡寫：`,
    `「${letter.body}」`,
    ...(letter.own ? [`這封是你自己想寫的，${userName}事先不知道。禁止先說或暗示你寫了信；${userName}問起就照個性回，在${userName}自己說出信裡寫了什麼以前，禁止透露內容。`] : []),
    `${userName}收到沒、拆了沒、讀了沒，你都不知道，也禁止從日期推論。${userName}自己提起以前，禁止在聊天裡先講信的內容，禁止說得像知道已經收到。整理記憶時只記你寫過、寄出過和信的內容，禁止寫${userName}已經收到或讀過。`,
  ].join("\n");
}

// ── 隔天起可以問一次 ─────────────────────────────

/** 帶「信」字但不是在說信的詞 */
const NOT_A_LETTER = /相信|微信|簡訊|短信|電信|自信|迷信|誠信|守信|通信|確信|堅信|輕信|威信|信(?:任|用|心|號|仰|念|息|義|徒|託|賴|奉|貸)|信不信|不信|[我你妳他她]信[我你妳他她]|信(?:了|得過)(?=[我你妳他她])/g;
/** 她在說她自己寄的那封、他在說她寄來的那封，都不算提到他的信 */
const HERS_FROM_HER = /(?:我|剛)(?:有|剛|又|也|才)?(?:寄|寫)(?:了|過|的)?(?:給你的|一封)?信(?:給你)?|(?:寄|寫)(?:了)?(?:一封)?信給你|(?<!給)我的(?:慢)?信|給你的信/g;
const HERS_FROM_HIM = /(?:你|妳)(?:寄|寫)?(?:來|給我)?的(?:慢)?信/g;

/** 別人寄的、公事的信：不是在說他寄的那封 */
const OTHER_MAIL = /(?:銀行|學校|公司|法院|政府|醫院|電信|保險|房東|客戶|老闆|老師|同事|朋友|媽媽|爸爸|家裡|國稅局|郵局)[^，,。！？!?\n]{0,6}信(?:件|函)?|(?:錄取|通知|推薦|介紹|辭職|求職|感謝|確認|催繳|存證|電子|垃圾|廣告)(?:通知)?的?信(?:件|函)?|信件/g;
/** 他問她收到寄的東西沒，沒說「信」字也算問過了 */
const ASKED_ARRIVED = /寄(?:出去|過去|給|去給|的)[^。！？!?\n]{0,14}(?:收到|拿到|看|到了?[沒嗎])|收到了?[沒嗎]|有沒有收到/;

/** 寄的是別的東西：「寄給妳的包裹」不是在說信 */
const NOT_OTHER = "(?![^，,。！？!?\\n]{0,6}(?:包裹|快遞|外送|禮物|照片|圖片|檔案|衣服|東西到))";
const HIS_FROM_HER = new RegExp(`那封|[你他]寄(?:來|給我)?的${NOT_OTHER}`), HIS_FROM_HIM = new RegExp(`那封|寄(?:給|去給)[你妳]的${NOT_OTHER}`);

/** 問的是別的東西收到沒，不算問過信 */
const ASKED_OTHER = /(?:轉帳|匯款|紅包|包裹|禮物|衣服|快遞|外送|照片|圖片|檔案|訊息|驗證碼|薪水|錢)[^。！？!?\n]{0,14}(?:收到|拿到|看到?了?[沒嗎]|到了?[沒嗎])|(?:有沒有)?收到[^。！？!?\n]{0,8}(?:轉帳|匯款|紅包|包裹|禮物|衣服|快遞|外送|照片|圖片|檔案|訊息|驗證碼|薪水|錢)/g;

/** 「你寫給我的信件」就是他的信，不是公事的信件 */
const HIS_AS_MAIL = /((?:[你他]|我)(?:寫|寄)(?:來|給[我你妳])的(?:那封)?)信件/g;

export function mentionsHisLetter(said: string, speaker: "user" | "character"): boolean {
  const text = said.replace(HIS_AS_MAIL, "$1信");
  // 拿掉這些之後還有「信」字，說的就是他寄的那封：「信有收到嗎」「妳看了沒，那封信」都算
  const rest = text.replace(OTHER_MAIL, "").replace(NOT_A_LETTER, "").replace(speaker === "user" ? HERS_FROM_HER : HERS_FROM_HIM, "");
  return rest.includes("信") || (speaker === "character" && ASKED_ARRIVED.test(rest.replace(ASKED_OTHER, ""))) || (speaker === "user" ? HIS_FROM_HER : HIS_FROM_HIM).test(rest);
}

/** 在聊慢信沒有，誰寄的都算（「微信」「相信」、銀行寄的不算） */
export const talksOfLetters = (said: string): boolean => /信|那封/.test(said.replace(HIS_AS_MAIL, "$1信").replace(OTHER_MAIL, "").replace(NOT_A_LETTER, ""));

/** 最近幾則裡提到信，就把信的全文帶著 */
const LETTER_TALK_BACK = 6;
/**
 * 私聊、私聊線下要整封帶著的信（最多兩封），整理進記憶了也一樣：
 * 她寄來的、他寄出的最新那封，寄到之後還沒人聊過；或最近幾則正在聊信。
 */
export function lettersInFull(characterId: string, history: readonly ChatMessage[]): Set<string> {
  const session = loadChatSessions().find(item => !item.isGroup && item.contactId === characterId);
  const all = session ? loadChatMessages(session.id) : [];
  const letters = all.filter(m => !m.isRetracted && m.mediaType === "system_instruction" && (m.mediaData?.letterEvent === "arrived" || m.mediaData?.letterEvent === "wrote"));
  if (!letters.length) return new Set();
  const spoken = (m: ChatMessage) => (m.role === "user" || m.role === "assistant") && !m.isRetracted;
  const talk = history.filter(spoken);
  if (talk.slice(-LETTER_TALK_BACK).some(m => talksOfLetters(m.content || ""))) return new Set(letters.slice(-2).map(m => m.id));
  return new Set((["arrived", "wrote"] as const).flatMap(event => {
    const newest = letters.filter(m => m.mediaData?.letterEvent === event).at(-1);
    const cameUp = newest && [...all.filter(spoken), ...talk].some(m => compareTime(m.createdAt, newest.createdAt) > 0 && talksOfLetters(m.content || ""));
    return newest && !cameUp ? [newest.id] : [];
  }));
}

/** 這個時刻之後，私聊、群聊、線下有沒有人提過他寄的信 */
export function hisLetterCameUp(characterId: string, since: string): boolean {
  const heard = (text: string | undefined, speaker: "user" | "character") => Boolean(text && mentionsHisLetter(text, speaker));
  const nameOf = (id: string) => loadCharacters().find(item => item.id === id)?.name?.trim() ?? "";
  const mine = nameOf(characterId);
  for (const session of loadChatSessions()) {
    // 群裡指名叫別人（「阿明，你的信收到了」）說的是那個人的信
    const others = session.isGroup ? (session.participantIds ?? []).filter(id => id !== characterId).map(nameOf).filter(name => name && name !== mine) : [];
    // 一個字的名字要是在叫人才算：「晴，你的信」；「晴天」不是
    const calls = (text: string, name: string) => name.length >= 2 ? text.includes(name)
      : new RegExp(`(?:^|[\\s，,。！!？?、…「@])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[\\s，,。！!？?：:～~]|[你妳])`).test(text);
    const toSomeoneElse = (text: string | undefined) => Boolean(text && others.some(name => calls(text, name)) && !(mine && calls(text, mine)));
    if (session.isGroup ? !session.participantIds?.includes(characterId) : session.contactId !== characterId) continue;
    const said = (m: ChatMessage) => compareTime(m.createdAt, since) > 0 && !m.isRetracted && !m.nativeToolCalls?.length && m.mediaType !== "tool_call"
      && (m.role === "user" ? !toSomeoneElse(m.content) && heard(m.content, "user") : m.role === "assistant" && (!session.isGroup || m.senderCharacterId === characterId) && heard(m.content, "character"));
    if (loadChatMessages(session.id).some(said)) return true;
    if (loadChatOfflineTurns(session.id).some(turn => compareTime(turn.createdAt, since) > 0 && ((!toSomeoneElse(turn.userContent) && heard(turn.userContent, "user")) || heard(turn.assistantContent, "character")))) return true;
  }
  return false;
}

/** 信到了之後她叫他別再問東問西：信也不問了 */
export function toldNotToAsk(characterId: string, since: string): boolean {
  return loadChatSessions().some(session => !session.isGroup && session.contactId === characterId
    && loadChatMessages(session.id).some(m => m.role === "user" && compareTime(m.createdAt, since) > 0 && !m.isRetracted
      // 「不要問老闆薪水」「別問我薪水」是別件事
      && /(?:別|不要|不想你)(?:再|又|一直|老是)*問我?(?=$|[了東這那啦喔哦囉嘛吧啊信來有收為，,。！!？?；;～~\s])/.test(m.content)));
}

/** 她那邊的隔天起才可以問 */
export const canAskFrom = (arrivedAt: string, userZone: string): string => nextDay(zonedDay(new Date(arrivedAt), userZone));

export function askAboutLetterLine(userName: string, reply: boolean): string {
  return `你之前寄給${userName}一封${reply ? "回信" : "信"}，照日子算應該到了，${userName}一直沒提起；收到沒、拆了沒、讀了沒，你不知道。這次想問可以順口問一次，不想問就不問。禁止說得像看得到收信狀態，禁止先講信的內容；${userName}沒有回答就算了，禁止追問。`;
}
