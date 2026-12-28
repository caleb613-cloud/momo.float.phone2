// lib/feeling-mark.ts — 〔餘波：情緒｜為什麼｜輕重〕那一行怎麼讀、怎麼拿掉。純文字處理，不碰儲存（存取在 feeling-aftermath.ts）。

export type FeelingMark = { feeling: string; why: string; weight: 1 | 2 | 3 } | { over: true };

// ── 他寫的那一行 ─────────────────────────────

const NAME = "(?:餘波|\u4F59波)";
const COLON = "\\s*[:：]";
/** 正常寫法；換行寫也認 */
const WHOLE = new RegExp(`[〔﹝]{1,2}\\s*${NAME}([^〔〕﹝﹞]{0,160})[〕﹞]{1,2}`, "g");
/** 收尾寫成別種括號 */
const MIXED = new RegExp(`[〔﹝]{1,2}\\s*${NAME}([^〔〕﹝﹞\\n\\]］】）)]{0,120})[\\]］】）)]{1,2}`, "g");
/** 忘了收尾：收到輕重那個數字為止，沒有數字就收到這行結尾 */
const OPEN = new RegExp(`[〔﹝]{1,2}\\s*${NAME}((?:[^\\n]*?[|｜]\\s*[1-3１-３](?![,，.．]?[0-9０-９]))|[^\\n]*)`, "g");
/** 這次有請他寫：整個括號都寫成別種、或漏了開頭，也收掉 */
const LOOSE = new RegExp(`[\\[［【<＜{｛(（]{1,2}\\s*${NAME}(${COLON}[^\\]］】>＞}｝)）\\n]{0,120})[\\]］】>＞}｝)）]{1,2}`, "g");
const BARE = new RegExp(`^[^\\S\\n]*${NAME}(${COLON}[^\\n]*)$`, "gm");
/** 只寫到一半就停 */
const TAIL = /[〔﹝]{1,2}\s*[餘\u4F59]?$/;
const SLOT = "\uE0F5";

const tidy = (text: string, max: number) => text.replace(/[〔〕﹝﹞[\]［］【】<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);

/** 三樣都要有才算；寫「放下」「和好了」這種就是過去了 */
function parseMark(body: string): FeelingMark | null {
  const parts = body.replace(/^\s*[:：]?\s*/, "").split(/[|｜\n]/).map(part => part.replace(/^\s*(?:情緒|為什麼|原因|輕重)\s*[:：]\s*/, "").trim()).filter(Boolean);
  if (parts.length === 1) return /^(?:已經?|都)?(?:放下|和好|講開|沒事|過去)了?$/.test(tidy(parts[0], 12)) ? { over: true } : null;
  if (parts.length !== 3) return null;
  const weight = /^([1-3１-３])(?![,，]?[0-9０-９]|[.．])/.exec(parts[2])?.[1].normalize("NFKC");
  const feeling = tidy(parts[0], 12), why = tidy(parts[1], 40);
  return weight && feeling && why ? { feeling, why, weight: Number(weight) as 1 | 2 | 3 } : null;
}

/** 拿掉那一行並讀出來。loose：這次有請他寫，連括號寫錯的也收。 */
export function readFeelingMark(raw: string, loose = false): { text: string; mark: FeelingMark | null } {
  if (!raw || !/[〔﹝]|餘波|\u4F59波/.test(raw)) return { text: raw, mark: null };
  let mark: FeelingMark | null = null;
  const take = (_all: string, body: string) => { mark = parseMark(body) ?? mark; return SLOT; };
  let text = raw.replace(WHOLE, take).replace(MIXED, take).replace(OPEN, take);
  if (loose) text = text.replace(LOOSE, take).replace(BARE, take);
  text = text.replace(TAIL, SLOT);
  if (!text.includes(SLOT)) return { text: raw, mark: null };
  // 自己佔一行的整行拿掉，留下的空行不變多
  text = text.replace(new RegExp(`\\n*^[^\\S\\n]*(?:${SLOT}[^\\S\\n]*)+$`, "gm"), "").split(SLOT).join("");
  return { text: text.replace(/^\n+/, "").trimEnd(), mark };
}

/** 只要乾淨的字 */
export const stripFeelingMark = (raw: string, loose = false): string => readFeelingMark(raw, loose).text;
