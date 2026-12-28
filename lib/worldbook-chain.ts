// lib/worldbook-chain.ts — 世界書連鎖觸發：觸發的條目展開後的文字，再比對一輪其他條目（夢境、劇情、線下用；其他地方只帶開了「每個地方都有效」的，見 chainForPlace）。
// 例：A 條目 {{random::晴天::雨天}} 抽到「雨天」，就帶出以「雨天」當關鍵字的 B 條目。只多一輪，不無限遞迴。
import type { MacroEngine } from "./macro-engine";
import type { WorldBookEntry } from "./settings-types";

/** 一輪最多帶出幾條，免得一本互相提到的大書整本進來 */
export const WORLD_BOOK_CHAIN_LIMIT = 12;

const RANDOM_RE = /\{\{random::?[\s\S]*?\}\}/;
const ROLLABLE_RE = /\{\{(?:random::?[^{}]*|char|user)\}\}/g;

export const hasRandomMacro = (text: string): boolean => RANDOM_RE.test(text);

/** 只把隨機抽選（和裡面的名字）定下來；其他巨集留給後面的正常展開，變數順序才不會亂。 */
export function rollRandomMacros(text: string, engine: Pick<MacroEngine, "expand">): string {
  if (!hasRandomMacro(text)) return text;
  let out = text;
  for (let i = 0; i < 20; i++) {
    const next = out.replace(ROLLABLE_RE, macro => engine.expand(macro));
    if (next === out) break;
    out = next;
  }
  return out;
}

const fillNames = (text: string, engine: Pick<MacroEngine, "expand">): string =>
  text.replace(/\{\{(char|user)\}\}/gi, macro => engine.expand(macro.toLowerCase()));

/** 只拿來比對的文字：名字填進去，設變數的留下值，其他巨集寫法本身拿掉。不整段展開，免得變數被提早改掉。 */
function chainText(text: string, engine: Pick<MacroEngine, "expand">): string {
  let out = fillNames(text, engine);
  for (let i = 0; i < 20; i++) {
    const next = out.replace(/\{\{(?:set(?:global)?var::[^{}]*?::)?([^{}]*)\}\}/g, (macro, value: string) => /^\{\{set(?:global)?var::[^{}]*?::/.test(macro) ? value : "");
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * activated：第一輪已經觸發的條目；candidates：這個場合能用的全部條目。
 * 回傳第一輪＋連鎖帶出來的條目，隨機抽選已經定下來（送給模型的跟拿去比對的是同一個結果）。
 *
 * 舊匯入的書沒有「不觸發其他／不被其他觸發」這兩欄：只有帶隨機抽選的條目會去觸發別人，不會整本一次全進來。
 */
export function chainWorldBookEntries(
  activated: readonly WorldBookEntry[],
  candidates: readonly WorldBookEntry[],
  engine: Pick<MacroEngine, "expand">,
  matches: (entry: WorldBookEntry, text: string) => boolean,
  maxChars = Infinity,
): WorldBookEntry[] {
  const roll = (entry: WorldBookEntry): WorldBookEntry =>
    hasRandomMacro(entry.content ?? "") ? { ...entry, content: rollRandomMacros(entry.content, engine) } : entry;
  const first = activated.map(roll);
  const source = first
    .filter((entry, i) => entry.preventRecursion !== true && (entry.preventRecursion === false || hasRandomMacro(activated[i].content ?? "")))
    .map(entry => chainText(entry.content, engine))
    .join("\n");
  if (!source.trim()) return first;
  const used = new Set<WorldBookEntry>(activated);
  const chained: WorldBookEntry[] = [];
  let left = maxChars;
  for (const entry of candidates) {
    if (chained.length >= WORLD_BOOK_CHAIN_LIMIT) break;
    if (used.has(entry) || entry.constant || entry.excludeRecursion === true || !entry.content?.trim()) continue;
    // 連鎖只看展開出來的文字，不看「最近幾則」的範圍
    if (!matches({ ...entry, key: entry.use_regex ? entry.key : fillNames(entry.key ?? "", engine), scanDepth: undefined }, source)) continue;
    const rolled = roll(entry);
    // 太長的跳過，短的還放得下就放；不從中間切
    if (rolled.content.length > left) continue;
    left -= rolled.content.length;
    used.add(entry);
    chained.push(rolled);
  }
  return [...first, ...chained];
}

/** 線上聊天、日記等地方連鎖帶出來的，加起來最多幾個字 */
export const WORLD_BOOK_CHAIN_EVERYWHERE_CHARS = 4000;

/**
 * full：夢境、劇情、線下，照舊全部可以連鎖。其他地方只有開了「每個地方都有效」的條目會被帶出來；
 * 一條都沒開就原樣回傳，跟沒有連鎖時完全一樣。
 */
export function chainForPlace(
  full: boolean,
  activated: WorldBookEntry[],
  candidates: readonly WorldBookEntry[],
  engine: Pick<MacroEngine, "expand">,
  matches: (entry: WorldBookEntry, text: string) => boolean,
): WorldBookEntry[] {
  if (full) return chainWorldBookEntries(activated, candidates, engine, matches);
  const open = candidates.filter(entry => entry.chainEverywhere === true);
  return open.length ? chainWorldBookEntries(activated, open, engine, matches, WORLD_BOOK_CHAIN_EVERYWHERE_CHARS) : activated;
}
