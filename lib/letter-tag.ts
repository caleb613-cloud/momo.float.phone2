// lib/letter-tag.ts — 聊天回覆裡夾著的信：[寄信]…[/寄信]；抽出來交給時光信，其餘地方一律收掉不給人看。
//
// 收法（跟 hidden-blocks.ts 同一個原則）：
//   1. 有收尾（含全形括號、[/信]、[/]、拿開頭標記當收尾）：整塊拿掉，格式對才算一封信。
//   2. 沒有收尾：從開頭標記起收到下一個 [內心]／[狀態列] 或結尾為止，這封丟掉。
//   3. 沒請他寫信的地方（群聊、舊訊息…）冒出落單的標記，後面又不像信：只拿掉標記，說的話留著。

import { clipText } from "./clip-text";
import { halfWidthDigits } from "./number-draft";

const L = "[\\[［【<＜]";
const R = "[\\]］】>＞]";
const OPEN_RE = new RegExp(`${L}\\s*寄信\\s*(?:${R}(?:[ \\t]*[：:])?|[：:])`, "g");
const CLOSE_RE = new RegExp(`${L}\\s*[/／\\\\]\\s*(?:寄信|信|寄)?\\s*(?:${R}|(?=\\s|$))|${L}\\s*寄信\\s*(?:[/／\\\\]|結束|结束|完)\\s*${R}`, "g");
/** 落單的收尾：只認寫明是信的，[/] 可能是別的標記 */
const LONE_CLOSE_RE = new RegExp(`${L}\\s*[/／\\\\]\\s*寄信\\s*${R}`, "g");
const NEXT_BLOCK_RE = new RegExp(`${L}\\s*(?:[內内]心|[狀状][態态][列欄栏])`, "g");
const FIELD_RE = /^[ \t]*[【\[]?[ \t]*(?:標題|标题|幾天後寄到|几天后寄到|寄達日)[ \t]*[】\]]?[ \t]*[：:]/m;
/** 收尾寫成 [/信]：前面標題、寄達天數都有才算 */
const SHORT_CLOSE_RE = new RegExp(`${L}\\s*[/／\\\\]\\s*信\\s*${R}`, "g");
const DAYS_FIELD_RE = /^[ \t]*[【\[]?[ \t]*(?:幾天後寄到|几天后寄到)[ \t]*[】\]]?[ \t]*[：:]/m;
const HINT_RE = /寄信|(?:幾天後|几天后)寄到/;

export type LetterInReply = { title: string; days: number; body: string };

const search = (re: RegExp, text: string, from: number) => { re.lastIndex = from; const m = re.exec(text); return m ? { start: m.index, end: m.index + m[0].length } : null; };

/** 「3 天」「1,000」「２.９」；寫成負的當最快（隔天），不反過來變成很久以後 */
function readDays(text: string): number {
  const m = /-?\s*(?:\d[\d,]*(?:\.\d+)?|\.\d+)/.exec(halfWidthDigits(text));
  const number = m?.[0].replace(/\s/g, "").replace(/,$/, "") ?? "";
  // 「1,2」逗號位置不對：看不懂就不猜
  if (!number || (number.includes(",") && !/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(number))) return NaN;
  return Math.round(Number(number.replace(/,/g, "")));
}

/** 信的三樣都要有：標題、幾天後寄到、正文；少一樣就不是一封能寄的信 */
export function parseLetterInReply(block: string): LetterInReply | null {
  const lines = block.replace(/\r/g, "").replace(/^\s*```[a-z]*[ \t]*$/gim, "").trim().split("\n");
  let title = "", days = NaN, last = -1;
  for (let i = 0; i < Math.min(lines.length, 5); i += 1) {
    // 兩樣都有了：後面都是正文，裡面再出現「標題：」也是信的內容
    if (title && !Number.isNaN(days)) break;
    const field = /^\s*[【\[]?\s*(標題|标题|幾天後寄到|几天后寄到)\s*[】\]]?\s*[：:]\s*(.*)$/.exec(lines[i]);
    if (!field) continue;
    if (/題|题/.test(field[1])) title ||= field[2].trim().replace(/^[「『"“]|[」』"”]$/g, "").trim();
    else if (Number.isNaN(days)) days = readDays(field[2]);
    last = i;
  }
  const body = lines.slice(last + 1).join("\n").trim();
  if (!title || Number.isNaN(days) || !/[\p{L}\p{N}]/u.test(body)) return null;
  return { title: clipText(title, 60), days: Math.min(365, Math.max(1, days)), body };
}

/**
 * 從一則回覆拿掉信。asked：這次真的請他可以寫信，沒收尾的一律當成寫到一半的信整段丟掉。
 * streaming：還在長，沒收尾就先藏著。一則最多一封，多的也只是拿掉。
 */
export function takeLetterFromReply(text: string, options?: { asked?: boolean; streaming?: boolean }): { cleaned: string; letter: LetterInReply | null; found: boolean } {
  if (!text || !HINT_RE.test(text)) return { cleaned: text, letter: null, found: false };
  let letter: LetterInReply | null = null;
  let out = "", pos = 0, found = false;
  for (;;) {
    const open = search(OPEN_RE, text, pos);
    if (!open) break;
    found = true;
    out += text.slice(pos, open.start);
    const again = search(OPEN_RE, text, open.end);
    const real = search(CLOSE_RE, text, open.end);
    const close = real && (!again || real.start < again.start) ? real : again && !search(CLOSE_RE, text, again.end) ? again : null;
    if (close) {
      letter ??= parseLetterInReply(text.slice(open.end, close.start));
      pos = close.end;
      continue;
    }
    const rest = text.slice(open.end);
    if (options?.asked || options?.streaming || FIELD_RE.test(rest.trimStart().split("\n", 1)[0]) || DAYS_FIELD_RE.test(rest.trimStart().split("\n", 4).join("\n"))) {
      pos = search(NEXT_BLOCK_RE, text, open.end)?.start ?? text.length;
      if (again && again.start < pos) pos = again.start;
    } else pos = open.end;
  }
  out += text.slice(pos);
  // 漏了開頭標記：從第一個欄位那行起都是信；不只一封時一封一封收
  for (let from = 0; ;) {
    const full = search(LONE_CLOSE_RE, out, from), brief = search(SHORT_CLOSE_RE, out, from);
    const lone = brief && (!full || brief.start < full.start) && DAYS_FIELD_RE.test(out.slice(from, brief.start)) ? brief : full;
    if (!lone) break;
    found = true;
    const before = out.slice(from, lone.start);
    const field = FIELD_RE.exec(before);
    if (field) letter ??= parseLetterInReply(before.slice(field.index));
    const kept = out.slice(0, from) + (field ? before.slice(0, field.index) : before);
    out = kept + out.slice(lone.end);
    from = kept.length;
  }
  return found ? { cleaned: out.replace(/\n{3,}/g, "\n\n").trim(), letter, found } : { cleaned: text, letter: null, found };
}

export const stripLetterFromReply = (text: string, streaming = false): string => takeLetterFromReply(text, { streaming }).cleaned;
