// lib/sharp-turns.ts — 越聊越衝：他最近兩輪都在頂回去、下戰帖，這一輪緊貼最新訊息提醒一次停下來。
// 模型會學自己前幾句的口氣，一路加碼。只看句子的樣子，不打 API；只有一輪、中間隔了正常的一輪、真的在吵架都不提醒。
import { isChatHeated } from "./char-routine";
import type { ChatMessage } from "./chat-storage";
import { speechOf, spokenText } from "./rested-topics";

const REST = "[^，,。！!？?\\n]";
/** 下戰帖、激對方、撂話、拿下次見面壓人；一種句型一條 */
const SHARP: readonly RegExp[] = [
  new RegExp(`(?:你|妳|還|倒是|就|到底)(?:真的)?(?:敢|有膽|有種|有本事)(?!情)${REST}{0,8}(?:嗎|[？?]|試試|就來|再${REST}{0,3}(?:一次|一句))|敢不敢|有(?:膽|種|本事)(?:你|妳)?(?:就|來|再)`),
  new RegExp(`(?:看|到底是?|是)誰(?:先|比較|才|怕|輸|贏)|誰先${REST}{0,8}誰|誰怕誰|誰先(?:躲|輸|怕|跑|求饒|認輸|投降|不敢)`),
  /(?:你|妳)(?:給我)?(?:等著|走著瞧|試試看?$)|給我等著|走著瞧|(?:你|妳)(?:就)?(?:完了|死定了|別後悔|別想(?:跑|逃|賴|躲))|有(?:你|妳)(?:好)?受的|[跑逃躲賴]不(?:掉|了)的?$/,
  new RegExp(`(?:下次|到時候?|見了?面|回去)${REST}{0,12}(?:再(?:算|收拾|教訓|跟(?:你|妳)算)|收拾|驗收|算帳|看(?:你|妳)${REST}{0,8}(?:還|怎麼|敢|往哪|躲))|見了?面再說|親自(?:驗收|收拾|教訓|檢查|逮)`),
  new RegExp(`就(?:憑)?(?:這點|這樣|這種)${REST}{0,5}(?:也|還)(?:敢|想)|憑什麼|(?:心虛|怕|慫|不敢|認輸|投降)了(?:吧|嗎|[？?]|$)|(?:少|別|又)(?:跟我|給我)?裝(?:委屈|可憐|無辜|乖|傻)|裝(?:委屈|可憐|無辜)${REST}{0,6}(?:沒用|假的|騙)`),
];
export const isSharp = (text: string): boolean => text.split(/(?<=[，,。！!？?\n…~～])/).some(part => {
  const clause = part.trim().replace(/[，,。！!…~～]+$/, "");
  return clause !== "" && SHARP.some(shape => shape.test(clause));
});

/** 隔這麼久才又開口，上次的口氣不算延續 */
const FRESH_MS = 6 * 3_600_000;

/** 這個人最近兩輪是不是都在頂回去。一輪好幾個泡泡合起來看；speaker：群聊只看他說的 */
export function sharpStreak(history: readonly ChatMessage[], speaker?: string): boolean {
  const turns: string[][] = [];
  let open = false, batch: string | undefined, last = 0;
  for (const line of history.slice(-60)) {
    if (speechOf(line, "user")) { open = false; continue; }
    if (!speechOf(line, "assistant") || (speaker && line.senderCharacterId !== speaker)) continue;
    if (!open || (line.responseBatchId && line.responseBatchId !== batch)) turns.push([]);
    open = true; batch = line.responseBatchId; last = Date.parse(line.createdAt);
    turns[turns.length - 1].push(spokenText(line.content));
  }
  const newest = Date.parse(history[history.length - 1]?.createdAt ?? "");
  if (turns.length < 2 || newest - last > FRESH_MS || !turns.slice(-2).every(lines => lines.some(isSharp))) return false;
  // 她是真的在吵、在難過：照他的脾氣來。只看她說的，免得他自己的狠話被當成吵架
  return !isChatHeated(history.filter(line => line.role === "user"));
}

/** 要附的那一行；who 是群聊裡被提醒的那個人 */
export const sharpLine = (who = ""): string => who
  ? `${who}前兩輪都在頂回去、下戰帖。這一輪${who}停下來，照自己設定裡平常對對方的樣子說話，禁止再加碼；真的在吵架時不算。其他人照常。`
  : "你前兩輪都在頂回去、下戰帖。這一輪停下來，照角色設定裡你平常對對方的樣子說話，禁止再加碼；真的在吵架時不算。";
