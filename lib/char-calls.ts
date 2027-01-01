// lib/char-calls.ts — 角色主動打電話：每位的開關、她這句是不是在叫他打、要附給模型的那幾行、接起來的第一句。
// 只看字和本機設定，不多打 API。撥電話的標記照舊是「[我向某人發起了語音通話]」。
import { isAutoApiPaused } from "./auto-api-pause";
import type { ChatMessage } from "./chat-storage";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { speechOf, spokenText } from "./rested-topics";

// ── 開關 ─────────────────────────────

export const CHAR_CALLS_KEY = "float_char_calls_v1";
registerKvMigration(CHAR_CALLS_KEY);

function onIds(): string[] {
  try {
    const { on } = JSON.parse(kvGet(CHAR_CALLS_KEY) ?? "{}") ?? {};
    return Array.isArray(on) ? on.filter((id): id is string => typeof id === "string") : [];
  } catch { return []; }
}
/** 沒開過就是關 */
export const isCharCallOn = (characterId: string): boolean => onIds().includes(characterId);
export function setCharCallOn(characterId: string, on: boolean): void {
  const rest = onIds().filter(id => id !== characterId);
  kvSet(CHAR_CALLS_KEY, JSON.stringify({ on: on ? [...rest, characterId] : rest }));
}
/** 全部暫停時當作關 */
const callsOnHisOwn = (characterId: string): boolean => isCharCallOn(characterId) && !isAutoApiPaused();

// ── 她這句是不是在叫他打 ─────────────────────────────

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 開口到「打給我」中間只能是這些字；多了別的（昨天、晚點、不要、我媽…）就不算，寧可少認 */
const LEAD = "你|妳|您|那|就|快|趕|緊|現在|馬上|立刻|直接|可以|能不能|可不可以|要不要|不是說|能|會|想|要|我|幫|拜託|麻煩|換|欸|喂|好|嗯|吼|哎|來|先|再|所以|不然|還是|等(?!等|一下|會)|叫|說|請|乾脆|老公|老婆|寶貝|寶寶|親愛的";
const DIAL = "(?:打|撥)(?:個|一?通|一下)?(?:電話|視訊|語音|影片)?(?:電話|通話)?(?:一下)?";
const TO_ME = `(?:${DIAL}(?:過?來|給(?:我|我們|大家))|回(?:(?:撥|電話?)給我|我電話)|call(?:我|me))(?![看過了的時時那之以幹做沒是試打去])`;
const WITH_ME = "(?:跟|和|陪)[你妳我]們?(?:講|說|通|聊|打|開)?(?:個|一?通|一下)?(?:電話|視訊|語音通話)(?![了的過時])";
const TOGETHER = "(?:我們)?(?:(?:講|通|打)(?:個|一?通|一下)?電話|(?:來|開|打)?(?:個|一下)?(?:視訊|語音通話))(?:一下)?(?=$|[啊吧嗎啦嘛呢喔]|好[不嗎]|可以嗎|行嗎)";
const HERS = /^(?:你|妳|那|就|換|還是|要不要|不然|等等|等一下|待會|晚點|現在|馬上|好|欸|喂|所以|想|要|讓)*我們?(?:等等|等一下|待會|晚點|現在|馬上|可以|就|先|再|直接|來|去|要|想|會|能)*(?:打|撥|回撥)(?:個|一?通)?(?:電話|視訊|語音|影片)?(?:電話|通話)?(?:過?[去來]|給(?:你|妳|您|你們|大家))(?![看過的時那沒你妳])/;

export type CallAsk = { video: boolean; /** 群聊裡點名的成員；沒點名是空的 */ names: string[] };
const clauses = (text: string) => spokenText(text).toLowerCase().replace(/call\s+(?=我|me)/g, "call").split(/[，,。.！!？?\n；;～~…\s]+/).filter(part => part && part.length <= 40);

/** 她這句在叫他打電話來；names 是可以直接叫的名字 */
export function asksToCall(text: string, names: readonly string[] = []): CallAsk | null {
  const called = names.filter(Boolean).map(name => name.toLowerCase());
  const lead = `(?:${[...called.map(escape), LEAD].join("|")}|@)*?`;
  const dial = new RegExp(`^(${lead})${TO_ME}`), withMe = new RegExp(`^${lead}${WITH_ME}`), together = new RegExp(`^(${lead})${TOGETHER}`);
  for (const part of clauses(text)) {
    const bare = together.exec(part), toMe = dial.exec(part);
    // 「我打過來」「我要打電話」是她自己要打
    if (!withMe.test(part) && !(toMe && !/我[^你妳您]*$/.test(toMe[1].replace(/幫我/g, ""))) && !(bare && !/我(?!們)/.test(bare[1]))) continue;
    return { video: /視訊|影片/.test(part), names: names.filter(name => name && spokenText(text).toLowerCase().includes(name.toLowerCase())) };
  }
  return null;
}
/** 她說要打給他 */
export const saysSheWillCall = (text: string): boolean => clauses(text).some(part => HERS.test(part));

/** 通話開始、結束的紀錄：前面那句叫他打的已經打過了 */
const CALL_RECORD = /^\s*\[[^\]]*(?:發起了|發起|結束通話了|拒絕了|取消了)群?(?:語音|視訊|影片)通話\]/;
/** 她最新的那幾句。replied：這一輪的回覆已經有幾則存進去了，跳過 */
function herLatest(history: readonly ChatMessage[], replied = false): string[] {
  const hers: string[] = [];
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const line = history[i];
    if (CALL_RECORD.test(line.content ?? "")) break;
    if (speechOf(line, "user")) hers.push(line.content);
    else if (line.role === "assistant" && !line.isRetracted && line.mediaType !== "tool_call" && line.mediaType !== "tool_notice" && (hers.length || !replied)) break;
  }
  return hers;
}
function askIn(lines: readonly string[], names: readonly string[]): CallAsk | null {
  for (const line of lines) { const ask = asksToCall(line, names); if (ask) return ask; }
  return null;
}

type Person = { id: string; name: string };
type Room = { isGroup?: boolean; isSpectator?: boolean; isBlacklisted?: boolean };
/** 這一輪誰撥得出來 */
function whoMayCall(people: readonly Person[], ask: CallAsk | null): Person[] {
  return people.filter(person => callsOnHisOwn(person.id) || Boolean(ask && (!ask.names.length || ask.names.includes(person.name))));
}

/** 收到他撥電話的標記時：真的要響嗎。people：群聊是全部成員。proactive：他自己找來的，不算她叫的 */
export function mayRing(room: Room, speakerId: string, people: readonly Person[], history: readonly ChatMessage[], proactive = false): boolean {
  if (room.isSpectator || room.isBlacklisted) return false;
  const ask = proactive ? null : askIn(herLatest(history, true), people.map(person => person.name));
  return whoMayCall(people, ask).some(person => person.id === speakerId);
}

// ── 給模型的字 ─────────────────────────────

const NO_ACTING = "禁止用打字或語音條假裝正在通話：禁止寫接通、「喂」、掛斷，也禁止描寫電話那頭";
const HOW = (mark: string, target: string) => `另起一行輸出 ${mark}[我向${target}發起了語音通話]（視訊寫「視訊通話」），下一行輸出 [接通第一句:內容]，內容是對方接起來時你開口說的第一句；對方沒接就不會看到`;

export type CallPlace = "ring" | "none" | "cloud";
/**
 * 線上每輪附的那一段。place：ring 撥得出來；none 撥了會被丟掉（LINE、微信、只收文字的主動訊息、她封鎖他）；
 * cloud 雲端到時才送，能不能撥由那邊另外附的說明決定。
 */
export function callLines(input: { people: readonly Person[]; history: readonly ChatMessage[]; userName: string; place: CallPlace; group?: boolean; proactive?: boolean }): string {
  const { people, group } = input;
  // 沒開的，雲端那邊也不會另外附，跟撥不出去一樣講
  if (input.place === "cloud" && people.some(person => callsOnHisOwn(person.id))) return `${NO_ACTING}。`;
  const hers = input.proactive ? [] : herLatest(input.history);
  const ask = askIn(hers, people.map(person => person.name));
  const may = input.place === "ring" ? whoMayCall(people, ask) : [];
  const lines: string[] = [];
  if (may.length) {
    const who = !group ? "" : may.length === people.length ? "成員" : `只有${may.map(person => person.name).join("、")}能打電話，`;
    lines.push(`${who}想打電話就真的撥：${HOW(group ? "[角色名]: " : "", group ? "群聊" : input.userName)}。不打就照常打字聊。${NO_ACTING}，要撥的那次也一樣。`);
  } else lines.push(`這一輪${group ? "成員都" : ""}不能撥電話，禁止輸出撥電話的標記。${NO_ACTING}。`);
  const you = group ? ask?.names.length ? ask.names.join("、") : "成員" : "你";
  if (ask && may.length) lines.push(`對方這次是叫${you}打${ask.video ? "視訊" : ""}電話。要打，這一輪就真的撥；不打，就照${group ? "他的" : "你的"}個性直說現在不方便。禁止說打了、正在撥，卻沒有輸出撥電話那一行。`);
  else if (ask) lines.push(`對方這次是叫${you}打${ask.video ? "視訊" : ""}電話，但這裡撥不了：照${group ? "他的" : "你的"}個性說現在不方便，禁止說打了、正在撥。`);
  if (hers.some(saysSheWillCall)) lines.push("對方說要打過來：等對方真的撥來，禁止先演接通、接起電話。");
  return lines.join("\n");
}

/** 預設裡教他撥電話的那兩段（標題＋格式）。只認格式那行，改過標題的也拿得掉 */
const PRESET_CALL_FORMAT = /(?:^#{1,6}[^\n]*\n)?^【格式】[^\n]*\[我向[^\]\n]*(?:發起了|发起了)群?(?:語音|语音|視訊|视频|影片)(?:通話|通话)\][^\n]*(?:\n[ \t]*(?=\n|$))*\n?/gm;
export function dropCallFormats(messages: { role: string; content: unknown }[]): void {
  for (const message of messages) {
    if (typeof message.content !== "string" || !message.content.includes("【格式】")) continue;
    const next = message.content.replace(PRESET_CALL_FORMAT, "");
    if (next !== message.content && next.trim()) message.content = next;
  }
}

// ── 接起來的第一句 ─────────────────────────────

/** 等她接起來才說的那句，只放在記憶體：沒接、拒接、重開 App 就沒了，照原本的等她先說 */
const waiting = new Map<string, string>();
export function holdCallOpening(sessionId: string, opening: string): void {
  if (opening.trim()) waiting.set(sessionId, opening.trim()); else waiting.delete(sessionId);
}
export function answerCall(sessionId: string): string {
  const opening = waiting.get(sessionId) ?? "";
  waiting.delete(sessionId);
  return opening;
}
