// lib/private-hints.ts — 線上私聊（打字和通話）「有犯才出現」的提示：上一輪沒犯就不送，一次最多三條，重要的先。
// 她說過不要提的、她的更正不在這裡，一定送。群聊用同一套挑法（group-talk）；線下照舊。
import { needsAnswer } from "./chat-rhythm";
import { bothSides } from "./rested-topics";
import type { ChatMessage } from "./chat-storage";

export const HINTS_MAX = 3;
/** 先後就是重要程度：講錯她的事實最先，用字和長短最後 */
const ORDER = ["callEnd", "stale", "sharp", "overused", "states", "cooling", "saying", "rhythm", "tired", "inner", "pace", "others"] as const;
export type HintKind = typeof ORDER[number];
export type Hint = { kind: HintKind; text: string };

/** 只留最重要的三條；serious（那一句另外送）也佔一條，而且不叫他聊別的、不管長短用字；一直說到同一句的照送 */
export function pickHints(hints: readonly Hint[], serious = false): Hint[] {
  const off: readonly HintKind[] = serious ? ["others", "pace", "tired", "rhythm"] : [];
  return hints.filter(hint => !off.includes(hint.kind)).map((hint, at) => ({ hint, at }))
    .sort((a, b) => ORDER.indexOf(a.hint.kind) - ORDER.indexOf(b.hint.kind) || a.at - b.at)
    .slice(0, serious ? HINTS_MAX - 1 : HINTS_MAX).map(item => item.hint);
}

/** 他上一輪說出口的字 */
export const lastTurnText = (history: readonly ChatMessage[]): string => bothSides(history).his.at(-1)?.join("\n") ?? "";
/** 他上一輪的內心 */
export const lastInnerText = (history: readonly ChatMessage[]): string => {
  const his = history.slice(-40).filter(line => line.role === "assistant" && !line.isRetracted).reverse(), last = his[0];
  return his.find(line => line.innerMonologue?.trim() && (line === last || (line.responseBatchId && line.responseBatchId === last.responseBatchId)))?.innerMonologue ?? "";
};

// ── 她這一輪是認真的 ─────────────────────────────

export const SERIOUS_LINE = "對方這次是認真的，先老實回答，承認了就停，禁止調侃。";

const KIN = "(?:曾祖|外曾祖|乾|繼|養)?(?:爸爸|媽媽|爸媽|父母|父親|母親|老爸|老媽|爺爺|奶奶|外公|外婆|阿公|阿嬤|阿嬷|祖父|祖母|哥哥|姊姊|姐姐|弟弟|妹妹|叔叔|阿姨|姑姑|姑媽|舅舅|舅媽|伯伯|伯父|伯母|公公|婆婆|兒子|女兒|家人|爸|媽)";
const KINS = `${KIN}(?:[、和跟]?${KIN})*`;
const MINE = "(?:我(?:的|家)?)?";
/** 想念、好想：講的就是想他。想起、夢到：後面接著別的事就只是順口提到 */
const LONGING = "(?:想念|思念|懷念|掛念)(?:起|了)?", WANTING = "(?:好|很|超|真|突然)想(?![念起到])", RECALLING = "(?:想起|夢到|夢見|(?:好|很|超|真|突然)想到)(?:了)?";
const FOOD = /做的|煮的|炒的|烤的|滷的|包的|醃的|料理|手藝|口味|[菜湯飯粥麵餅粽]/;
const MISS_KIN = new RegExp(`(?:${LONGING}|${WANTING})${MINE}${KINS}([^，,。.！!？?\\n]*)`);
const RECALL_KIN = new RegExp(`${RECALLING}${MINE}${KINS}([^]*)`);
const MISS_ANY = new RegExp(`(?:${LONGING}|${WANTING}|${RECALLING})${MINE}([^，,。.！!？?\\n你妳]{2,12})`);
/** 想起、夢到家人之後只剩語助詞，或接著說想他、難過 */
const ONLY_KIN = /^(?:了|啦|啊|耶|欸|[^\p{L}\p{N}])*$/u, STILL_MISSING = /想念|(?:好|很)想[他她]|難過|哭|嗚|捨不得|心酸/;
const LOST = "(?:過世|去世|離世|逝世|病逝|往生|辭世|離開人世|不在了|不在人世|走了[^，。\\n]{0,6}年)";
/** 同一個人的不同叫法；前面還有字的（姑媽、外祖母）是別人 */
const SAME_KIN = [["爸爸", "老爸", "父親", "爸"], ["媽媽", "老媽", "母親", "媽"], ["爺爺", "阿公", "祖父"], ["奶奶", "阿嬤", "阿嬷", "祖母"], ["外公", "外祖父"], ["外婆", "外祖母"]];
const NOT_NAME = /^(?:[今去前明昨後]年|[今明昨前後]天|[上這那]|以前|之前|已經|剛|後來|大家|時候)/;
/** 角色卡、她的資料、記憶裡寫著已經不在的：過世說的要是這個人，不是同一句裡的別人 */
const isLost = (text: string, known: string) => {
  if (new RegExp(`^${LOST}的`).test(text)) return true; // 「過世的爺爺」
  const kin = new RegExp(`^${KIN}`).exec(text)?.[0], same = SAME_KIN.find(names => names.includes(kin ?? ""));
  const names = same ? [`(?<![姑舅姨伯乾繼養外曾])(?:${same.join("|")})`] : kin ? [kin]
    : NOT_NAME.test(text) ? [] : Array.from({ length: 3 }, (_, i) => text.slice(0, i + 2)).filter(name => /^[\p{L}\p{N}]{2,}$/u.test(name));
  if (!names.length) return false;
  const name = `(?:${names.join("|")})`, others = `(?:[、和跟與]${KIN})*`;
  const lost = new RegExp(`${name}${others}(?!的)(?:(?!${KIN}|沒有?${LOST})[^。！？!?；;\\n]){0,14}?${LOST}|${LOST}的(?!時候|那|隔|第)(?:(?!${KIN})[^，,。！？!?；;\\n]){0,6}${name}`);
  return lost.test(known);
};
/** 認真問他當時怎麼對她、怎麼想的 */
const TO_ME = "(?:逃避|躲著?|隱?瞞|敷衍|冷落|疏遠|忽略|(?<!在)不在[乎意]|討厭|利用|丟下|拋下|放棄|防備|應付|怕失去)(?:過|了)?我";
/** 平常撒嬌也這樣問：講的是過去才算 */
const FEEL_ME = "(?:喜歡|愛|不理|嫌棄|怪|騙|在乎|在意)";
const PAST = "(?:那時|那個時候|當時|那次|那天|那陣子|那段|那晚|那年|當初|當年|以前|之前|從前|曾經|上次)";
const asking = (what: string) => `(?:(?:是不是|有沒有)[^，,。.！!？?\\n]{0,10}${what}|${what}[^，,。.！!？?\\n]{0,3}(?:嗎|對不對|是不是|[？?]))`;
const ASK_ME = new RegExp(`${asking(TO_ME)}|${asking(`${FEEL_ME}過我`)}`);
/** 「那時候，你喜歡我嗎」中間那個逗號也算同一句 */
const ASK_THEN = new RegExp(`${PAST}候?[，,]?[^，,。.！!？?\\n]*${asking(`${FEEL_ME}了?我`)}`);
/** 後面還接著別的（在一起吃過、繼續看）就不是在問兩個人的關係 */
const ASK_US = /我們[^，,。.！!？?\n]{0,6}(?:還能|還會|還可以|是不是|會不會)[^，,。.！!？?\n]{0,6}(?:繼續|走下去|在一起|分開|回不去)(?:下去|多久|比較好|過|了|嗎|呢|吧)*(?![\u4e00-\u9fff])/;
const JOKING = /哈哈|哈$|嘻嘻|呵呵|XD|笑死|開玩笑|逗你|騙我的吧|[😂🤣😆😝😜]|[~～]$/imu;
/** 掛在嘴邊的誇張話，不是真的在難過 */
const JUST_SAYING = /(?:想|愛|笑|餓|熱|冷|氣|可愛|無聊|忙|累)死(?:你|妳|我|人)?了?|[到得]哭/g;

/** known：角色卡、她的資料、記憶（只有她說想念誰才會看） */
export function isSerious(history: readonly ChatMessage[], known: () => string = () => ""): boolean {
  const { hers, live } = bothSides(history), said = live ? hers.at(-1)!.join("\n") : "";
  if (!said) return false;
  const kin = MISS_KIN.exec(said), recalled = RECALL_KIN.exec(said), someone = MISS_ANY.exec(said);
  if (kin && !FOOD.test(kin[1]) && !/^(?:家|那邊|那裡|來|幫)/.test(kin[1])) return true;
  if (recalled && (ONLY_KIN.test(recalled[1]) || STILL_MISSING.test(recalled[1]))) return true;
  if (someone && isLost(someone[1], known())) return true;
  if (!JOKING.test(said) && (ASK_ME.test(said) || ASK_THEN.test(said) || ASK_US.test(said))) return true;
  if (!needsAnswer(history)) return false;
  // 只因為「想死你了」「好吃到哭」才算的，不當認真
  const cleaned = said.replace(JUST_SAYING, "");
  return cleaned === said || needsAnswer([{ role: "user", content: cleaned }]);
}
