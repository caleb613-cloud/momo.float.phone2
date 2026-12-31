// lib/private-hints.ts — 線上打字私聊「有犯才出現」的提示：上一輪沒犯就不送，一次最多三條，重要的先。
// 她說過不要提的、她的更正不在這裡，一定送。群聊、通話、線下照舊各走各的。
import { needsAnswer } from "./chat-rhythm";
import { bothSides } from "./rested-topics";
import type { ChatMessage } from "./chat-storage";

export const HINTS_MAX = 3;
/** 先後就是重要程度：講錯她的事實最先，用字和長短最後 */
const ORDER = ["callEnd", "stale", "sharp", "overused", "states", "cooling", "saying", "rhythm", "tired", "inner", "pace", "others"] as const;
export type HintKind = typeof ORDER[number];
export type Hint = { kind: HintKind; text: string };

/** 只留最重要的三條；serious（那一句另外送）也佔一條，而且不叫他聊別的、不管長短用字 */
export function pickHints(hints: readonly Hint[], serious = false): Hint[] {
  const off: readonly HintKind[] = serious ? ["others", "pace", "saying", "tired", "rhythm"] : [];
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
const MISS = "(?:想念|思念|懷念|掛念|(?:好|很|超|真|突然)想(?!念)|想起|夢到|夢見)(?:到|起|了)?(?:我(?:的|家)?)?";
const FOOD = /做的|煮的|炒的|烤的|滷的|包的|醃的|料理|手藝|口味|[菜湯飯粥麵餅粽]/;
const MISS_KIN = new RegExp(`${MISS}${KIN}([^，,。.！!？?\\n]*)`);
const MISS_ANY = new RegExp(`${MISS}([^，,。.！!？?\\n你妳]{2,12})`);
const LOST = /過世|去世|離世|逝世|病逝|往生|辭世|離開人世|不在了|不在人世|走了[^，。\n]{0,6}年/;
/** 角色卡、她的資料、記憶裡寫著已經不在的：同一句裡有這個稱呼和過世 */
const isLost = (text: string, known: string) => {
  const names = Array.from({ length: 3 }, (_, i) => text.slice(0, i + 2)).filter(name => name.length >= 2);
  return known.split(/[。！？!?；;\n]/).some(part => LOST.test(part) && names.some(name => part.includes(name)));
};
/** 認真問他當時怎麼對她、怎麼想的 */
const TO_ME = "(?:逃避|躲著?|騙|隱?瞞|敷衍|冷落|疏遠|忽略|不理|不在乎|討厭|嫌棄|利用|丟下|拋下|放棄|防備|應付|怪|怕失去|在乎|在意|喜歡|愛)(?:過|了)?我";
const ASK_ME = new RegExp(`(?:是不是|有沒有)[^，,。.！!？?\\n]{0,10}${TO_ME}|${TO_ME}[^，,。.！!？?\\n]{0,3}(?:嗎|對不對|是不是|[？?])`);
const ASK_US = /我們[^，,。.！!？?\n]{0,6}(?:還能|還會|還可以|是不是|會不會)[^，,。.！!？?\n]{0,6}(?:繼續|走下去|在一起|分開|回不去)/;
const JOKING = /哈哈|哈$|嘻嘻|呵呵|XD|笑死|開玩笑|逗你|騙我的吧|[😂🤣😆😝😜]|[~～]$/imu;
/** 掛在嘴邊的誇張話，不是真的在難過 */
const JUST_SAYING = /(?:想|愛|笑|餓|熱|冷|氣|可愛|無聊|忙|累)死(?:你|妳|我|人)?了?|[到得]哭/g;

/** known：角色卡、她的資料、記憶（只有她說想念誰才會看） */
export function isSerious(history: readonly ChatMessage[], known: () => string = () => ""): boolean {
  const { hers, live } = bothSides(history), said = live ? hers.at(-1)!.join("\n") : "";
  if (!said) return false;
  const kin = MISS_KIN.exec(said), someone = MISS_ANY.exec(said);
  if ((kin && !FOOD.test(kin[1]) && !/^(?:家|那邊|那裡|來|幫)/.test(kin[1])) || (someone && isLost(someone[1], known()))) return true;
  if (!JOKING.test(said) && (ASK_ME.test(said) || ASK_US.test(said))) return true;
  if (!needsAnswer(history)) return false;
  // 只因為「想死你了」「好吃到哭」才算的，不當認真
  const cleaned = said.replace(JUST_SAYING, "");
  return cleaned === said || needsAnswer([{ role: "user", content: cleaned }]);
}
