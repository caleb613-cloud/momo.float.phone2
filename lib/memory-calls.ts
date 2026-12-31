// lib/memory-calls.ts — 兩個人平常怎麼叫對方：核對記憶時，「哥哥昨天接我下班」的哥哥是他，不是第三個人。
// 從角色卡、使用者資料、最近的私聊看出來，每個角色各自算；不打 API，不存東西。
// 看不出是誰的換成記號：核對時當成「不確定」，不當成錯。「我哥哥、朋友的妹妹」還是別人，不動。
import { loadCharacters } from "./character-storage";
import { loadChatMessages, loadChatSessions } from "./chat-storage";
import { resolveUserIdentity } from "./settings-storage";
import { userPronouns } from "./user-pronouns";

/** him：她拿來叫他、他拿來叫自己的；her：反過來。femaleHer／femaleHim：知道性別才有 */
export type Calls = { him: string[]; her: string[]; femaleHer?: boolean; femaleHim?: boolean };
export type CallLine = { by: "user" | "me"; text: string };

/** 看不出是誰：都有可能、不會是她、不會是他、都不是 */
const EITHER = "\uE010", NOT_HER = "\uE011", NOT_HIM = "\uE012", NEITHER = "\uE013";
export const UNKNOWN_CALL = /[\uE010-\uE013]/g;
/** 這個記號有沒有可能是 who（U 她、C 他） */
export const couldBe = (mark: string, who: "U" | "C" | undefined): boolean => mark !== NEITHER && !(who === "U" && mark === NOT_HER) && !(who === "C" && mark === NOT_HIM);

const KIN = "哥哥|葛格|弟弟|底迪|姊姊|妹妹|妹子";
const SWEET = "寶貝|寶寶|老公|老婆|親愛的";
/** 平常多半是在說別人：角色卡寫了，或在聊天裡這樣叫過兩次以上才算 */
const TITLE = "老師|老闆|主人|叔叔|阿姨|學長|學姊|學弟|學妹|小朋友|[哥姊弟妹]";
const CALL = new RegExp(`${KIN}|${SWEET}|${TITLE}`, "g");
const MALE = /^(?:哥哥?|葛格|弟弟?|底迪|老公|叔叔|學長|學弟)$/, FEMALE = /^(?:姊姊?|妹妹?|妹子|老婆|阿姨|學姊|學妹)$/;
const isKin = (word: string) => new RegExp(`^(?:${KIN}|[哥姊弟妹])$`).test(word), isSweet = (word: string) => new RegExp(`^(?:${SWEET})$`).test(word);
const one = (text: string) => text.replace(/姐/g, "姊");
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const PAUSE = "，,。！!？?～~…\\s、；;：:「」『』";
/** 前面寫了是誰的：我哥哥、朋友的妹妹、表哥。「親愛的哥哥」「可愛的妹妹」不是 */
const OWNED = /(?:[我你妳您他她們家]|(?<![愛好乖笨帥美棒壞累憐苦香])的|[表堂乾大二三四帥])$/;

/** 把稱呼換成「我、你」；叫一聲的拿掉（「哥哥我喜歡草莓」）。speaker：這句的「我」是誰；quoted：記憶裡轉述的，不是當面說的 */
export function withCalls(text: string, speaker: "her" | "him", calls: Calls | undefined, quoted = false): string {
  if (!calls) return text;
  const source = one(text), words = [...new Set([...calls.him, ...calls.her, ...`${KIN}|${SWEET}`.split("|")])].sort((a, b) => b.length - a.length);
  const found = new RegExp(words.map(escape).join("|"), "g");
  let out = "", from = 0;
  for (const hit of source.matchAll(found)) {
    const word = hit[0], end = hit.index + word.length;
    let start = hit.index, before = source.slice(from, start);
    const him = calls.him.includes(word), her = calls.her.includes(word);
    // 一個字的（哥、妹）前後連著別的字就不是在叫人
    if (word.length === 1 && (/[\p{Script=Han}]$/u.test(before) || /^[哥姊弟妹]/.test(source.slice(end)))) continue;
    if (/^們/.test(source.slice(end))) continue;
    const mine = isSweet(word) ? /(?:我|你|妳)(?:家|的)?$/.exec(before)?.[0] : undefined;
    if (!mine && word.length <= 3 && OWNED.test(source.slice(0, start)) && !(him || her ? !isKin(word) && !/[他她們的]$/.test(before) : false)) continue;
    if (mine) { start -= mine.length; before = source.slice(from, start); }
    const opens = new RegExp(`(?:^|[${PAUSE}])$`).test(source.slice(0, start)), next = source.slice(end);
    // 叫一聲：後面馬上接我、你，或停頓
    if (opens && !mine && (/^[我你妳您]/.test(next) || (new RegExp(`^[${PAUSE}]`).test(next) && !/^\s*$/.test(next)))) { out += before; from = end; continue; }
    if (word === "親愛的" && !him && !her) continue;
    const who = him && her ? (quoted ? undefined : speaker === "her" ? "C" : "U") : him ? "C" : her ? "U" : undefined;
    const isMale = MALE.test(word), isFemale = FEMALE.test(word);
    const notHer = (isMale && calls.femaleHer === true) || (isFemale && calls.femaleHer === false) || (Boolean(mine) && speaker === "her");
    const notHim = (isMale && calls.femaleHim === true) || (isFemale && calls.femaleHim === false) || (Boolean(mine) && speaker === "him");
    out += before + (who ? ((who === "U") === (speaker === "her") ? "我" : "你") : notHer && notHim ? NEITHER : notHer ? NOT_HER : notHim ? NOT_HIM : EITHER);
    from = end;
  }
  return from ? out + source.slice(from) : text;
}

type Doc = { text: string; owner: "U" | "C" };
type Who = { user: string; char: string; she: string; he: string };
/** 角色卡、使用者資料裡寫的叫法：「小滿都叫他寶貝」「自稱姊姊」 */
function fromDoc({ text, owner }: Doc, who: Who, add: (named: "U" | "C", word: string) => void): void {
  const other = owner === "U" ? "C" as const : "U" as const;
  const refs: Array<[string, "U" | "C"]> = [[who.user, "U"], ["{{user}}", "U"], ["使用者", "U"], ["對方", other], [who.char, "C"], ["{{char}}", "C"], ["我", owner], ["你", "C"], ["妳", "C"]];
  if (who.she && who.she !== who.he) refs.push([who.she, "U"], [who.she === "她" ? "他" : "她", "C"]);
  const refIn = (part: string) => refs.filter(([word]) => word).map(([word, is]) => ({ at: part.lastIndexOf(word), end: part.lastIndexOf(word) + word.length, is })).filter(hit => hit.at >= 0).sort((a, b) => b.end - a.end)[0];
  for (const clause of one(text).split(/[，,。；;！!？?\n]/)) {
    const hit = /自稱|稱呼|叫做|叫|喊|稱/.exec(clause);
    if (!hit) continue;
    const before = clause.slice(0, hit.index), after = clause.slice(hit.index + hit[0].length);
    if (/不[^叫喊稱]{0,3}$|別$|禁止|大家|別人|朋友|同事|隊員|粉絲|其他/.test(before)) continue;
    // 「對小滿的稱呼：寶貝」
    const toward = /對(.+?)的$/.exec(before)?.[1], target = toward ? refIn(toward) : undefined;
    const agent = refIn(before), object = refs.find(([word]) => word && after.startsWith(word)), passive = /被$/.test(before);
    const named = target ? target.is : hit[0] === "自稱" ? agent?.is ?? owner
      : passive ? agent?.is ?? owner
      : agent ? (agent.is === "U" ? "C" : "U")
      : object ? object[1] : /^[她他]/.test(after) ? other : undefined;
    if (!named) continue;
    const quotes = [...after.matchAll(/[「『"“]([^」』"”]{1,6})[」』"”]/g)].map(match => match[1]);
    const plain = quotes.length ? quotes : [...after.matchAll(CALL)].filter(match => /^(?:$|[、或和跟與\s/（(的時]|就好)/.test(after.slice(match.index + match[0].length))).map(match => match[0]);
    for (const word of plain) if (word && !refs.some(([ref]) => ref === word)) add(named, word);
  }
}

/** lines：私聊，照時間排 */
export function learnCalls(docs: readonly Doc[], lines: readonly CallLine[], who: { user: string; char: string; gender?: string; persona?: string }): Calls {
  const she = userPronouns(who.gender).third;
  const sex = /性別[：:\s]*(男|女)|(?:^|[，,。、；;\s\d歲])(男|女)(?:性|生|人)?(?=[，,。、；;\s]|$)/.exec(who.persona ?? ""), femaleHim = sex ? (sex[1] ?? sex[2]) === "女" : undefined;
  const femaleHer = she ? she === "她" : undefined, found = { U: new Set<string>(), C: new Set<string>() };
  // 性別對不上的不算：她是女生，「哥哥」不會是她
  const add = (named: "U" | "C", word: string) => {
    const female = named === "U" ? femaleHer : femaleHim;
    if ((MALE.test(word) && female === true) || (FEMALE.test(word) && female === false)) return;
    found[named].add(word);
  };
  for (const doc of docs) fromDoc(doc, { user: who.user, char: who.char, she, he: femaleHim === undefined ? "" : femaleHim ? "她" : "他" }, add);
  const seen = new Map<string, number>(), vocative = new RegExp(`(?<=^|[${PAUSE}])(?:${CALL.source})(?=[你妳您]|[${PAUSE}]|$)`, "g");
  lines.forEach(({ by, text }, i) => {
    // 回答「誰」的不是在叫人
    if (/誰|哪個人|哪位/.test(lines[i - 1]?.text ?? "")) return;
    for (const [word] of one(text).matchAll(vocative)) {
      const named = by === "user" ? "C" as const : "U" as const, key = named + word, count = (seen.get(key) ?? 0) + 1;
      seen.set(key, count);
      if (isKin(word) || isSweet(word) || count >= 2) add(named, word);
    }
  });
  return { him: [...found.C], her: [...found.U], ...(femaleHer === undefined ? {} : { femaleHer }), ...(femaleHim === undefined ? {} : { femaleHim }) };
}

/** 只看最近這幾則：聊得再久也一樣快 */
const RECENT_LINES = 300;
/** 這個角色和使用者平常互相的稱呼；extra：這次在整理的那段聊天 */
export function callsFor(characterId: string, extra: readonly CallLine[] = []): Calls {
  const character = loadCharacters().find(item => item.id === characterId), identity = resolveUserIdentity(characterId, "chat");
  const session = loadChatSessions().find(item => item.contactId === characterId && !item.isGroup);
  const recent = (session ? loadChatMessages(session.id, RECENT_LINES) : []).filter(message => !message.isRetracted && (message.role === "user" || message.role === "assistant"))
    .map((message): CallLine => ({ by: message.role === "user" ? "user" : "me", text: message.content ?? "" }));
  const card = [character?.persona, character?.personality].filter(Boolean).join("\n");
  return learnCalls([{ text: card, owner: "C" }, { text: [identity?.bio, identity?.customSettings].filter(Boolean).join("\n"), owner: "U" }], [...extra, ...recent],
    { user: identity?.name?.trim() ?? "", char: character?.name?.trim() ?? "", gender: identity?.gender, persona: card });
}
