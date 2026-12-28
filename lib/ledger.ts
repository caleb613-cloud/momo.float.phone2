// lib/ledger.ts — 記帳：收支紀錄、月預算、月底回顧（只用彙總數字，不送備註）。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { keepUnreadableSave, unreadableRows } from "./keep-unreadable";
import { localDateString } from "./future-letters";
import { createOrGetSession, pushChatMessage } from "./chat-storage";
import { generateCompanionText } from "./companion-line";
import { loadCharacters } from "./character-storage";
import { isCharacterGone } from "./gone";
import { roundMoney } from "./number-draft";

export const LEDGER_KEY = "float_ledger_v1";
export const LEDGER_RECAPS_KEY = "float_ledger_recaps_v1";
registerKvMigration(LEDGER_KEY);
registerKvMigration(LEDGER_RECAPS_KEY);

export const LEDGER_RECAP_MAX = 150;
export const EXPENSE_CATEGORIES = ["餐飲", "交通", "購物", "娛樂", "生活", "其他"] as const;
export const INCOME_CATEGORY = "收入";

export type LedgerEntry = {
  id: string;
  type: "expense" | "income";
  amount: number;
  category: string;
  note: string;
  /** YYYY-MM-DD（本機日期） */
  date: string;
};

export type LedgerData = { entries: LedgerEntry[]; budget: number };
type RecapMap = Record<string, { text: string; at: string; /** 這篇是照哪些數字寫的（舊的沒有記） */ facts?: string }>;

const isEntry = (e: unknown): e is LedgerEntry => Boolean(e) && typeof (e as LedgerEntry).amount === "number" && typeof (e as LedgerEntry).date === "string";
const rowsOf = (parsed: unknown) => (parsed as { entries?: unknown } | null)?.entries;

export function loadLedger(): LedgerData {
  if (typeof window === "undefined") return { entries: [], budget: 0 };
  try {
    const raw = kvGet(LEDGER_KEY);
    const p = raw ? JSON.parse(raw) : null;
    // 清單整個不是清單：先把原文另存，之後記新的才不會蓋掉
    if (raw && !Array.isArray(p?.entries)) keepUnreadableSave(LEDGER_KEY);
    const entries = Array.isArray(p?.entries) ? (p.entries as unknown[]).filter(isEntry) : [];
    return { entries, budget: typeof p?.budget === "number" && p.budget > 0 ? p.budget : 0 };
  } catch {
    keepUnreadableSave(LEDGER_KEY);
    return { entries: [], budget: 0 };
  }
}

/** 帳一筆都不丟：讀不懂的那幾筆也原樣留著 */
export function saveLedger(data: LedgerData): void {
  const kept = unreadableRows(kvGet(LEDGER_KEY), rowsOf, isEntry);
  kvSet(LEDGER_KEY, JSON.stringify({ entries: [...kept, ...data.entries], budget: data.budget }));
}

/** 改帳都從這裡：先讀最新存著的那份再改，畫面手上的舊清單不會把後來記的蓋掉、把刪掉的帶回來 */
export function changeLedger(change: (saved: LedgerData) => LedgerData): LedgerData {
  const next = change(loadLedger());
  saveLedger(next);
  return next;
}

const sameEntry = (a: LedgerEntry, b: LedgerEntry) => a.id === b.id && a.date === b.date && a.amount === b.amount && a.type === b.type && a.category === b.category && a.note === b.note;
/** 只拿掉她按的那一筆；編號一樣的別筆不動，已經不在就什麼都不做 */
export function withoutEntry(entries: readonly LedgerEntry[], gone: LedgerEntry): LedgerEntry[] {
  const at = entries.findIndex(item => sameEntry(item, gone));
  return entries.filter((_, i) => i !== at);
}

export function monthKey(date: Date = new Date()): string {
  return localDateString(date).slice(0, 7);
}

export function shiftMonth(key: string, delta: number): string {
  const [y, m] = key.split("-").map(Number);
  const months = y * 12 + m - 1 + delta;
  // 最早到 0001 年 1 月；用算的，早期年份才不會跳到 1900 年
  if (months < 12) return "0001-01";
  return `${String(Math.floor(months / 12)).padStart(4, "0")}-${String(months % 12 + 1).padStart(2, "0")}`;
}

export type MonthSummary = {
  spent: number;
  income: number;
  byCategory: { category: string; amount: number }[];
  list: LedgerEntry[];
  /** 日期、金額或收支寫壞的有幾筆：清單照列，合計不算 */
  odd: number;
};

/** 真的有這一天、金額不是負的、分得出收支，才算進合計 */
function countable(entry: LedgerEntry): boolean {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(entry.date);
  if (!day || entry.amount < 0 || (entry.type !== "income" && entry.type !== "expense")) return false;
  const [, y, m, d] = day.map(Number);
  return m >= 1 && m <= 12 && d >= 1 && d <= [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

/** 只掃一次、只看該月；清單新到舊，同一天後記的在上面。每筆先收到分、用整數的分加，跟清單上看到的對得起來 */
export function summarizeMonth(entries: readonly LedgerEntry[], key: string): MonthSummary {
  const list = entries.filter(e => e.date.startsWith(key)).reverse();
  let spent = 0;
  let income = 0;
  let odd = 0;
  const cat = new Map<string, number>();
  for (const e of list) {
    if (!countable(e)) { odd += 1; continue; }
    const cents = Math.round(roundMoney(e.amount) * 100);
    if (e.type === "income") {
      income += cents;
    } else {
      spent += cents;
      cat.set(e.category, (cat.get(e.category) ?? 0) + cents);
    }
  }
  list.sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1));
  const byCategory = [...cat.entries()].map(([category, amount]) => ({ category, amount: amount / 100 })).sort((a, b) => b.amount - a.amount);
  return { spent: spent / 100, income: income / 100, byCategory, list, odd };
}

export function loadLedgerRecaps(): RecapMap {
  try {
    const raw = kvGet(LEDGER_RECAPS_KEY);
    const p = raw ? JSON.parse(raw) : {};
    return p && typeof p === "object" && !Array.isArray(p) ? (p as RecapMap) : {};
  } catch {
    return {};
  }
}

export function recapCacheKey(month: string, characterId: string): string {
  return `${month}|${characterId}`;
}

/** 送給角色的那些數字 */
function recapFacts(month: string, summary: MonthSummary, budget: number): string {
  const cats = summary.byCategory.map(c => `${c.category} ${c.amount}`).join("、") || "沒有支出";
  return `${month} 本月支出 ${summary.spent}，收入 ${summary.income}，預算 ${roundMoney(budget) > 0 ? roundMoney(budget) : "未設定"}。各分類：${cats}。`;
}

/** 比數字用：以前的合計可能帶著 0.30000000000000004 這種尾數，收到分再比；一樣多的分類誰先誰後不算改過 */
const comparable = (facts: string) => facts.replace(/\d+\.\d{3,}/g, n => String(roundMoney(Number(n)))).replace(/(各分類：)(.*)。$/s, (_, head: string, cats: string) => `${head}${cats.split("、").sort().join("、")}。`);

/** 已經寫過、之後帳又改了：讓她自己決定要不要再用一次 API 更新 */
export function isRecapStale(month: string, characterId: string, summary: MonthSummary, budget: number): boolean {
  const facts: unknown = loadLedgerRecaps()[recapCacheKey(month, characterId)]?.facts;
  return typeof facts === "string" && comparable(facts) !== comparable(recapFacts(month, summary, budget));
}

/** 更早以前寫的，沒記下當時的數字：對不出帳有沒有改過 */
export function isRecapUnchecked(month: string, characterId: string): boolean {
  const recap = loadLedgerRecaps()[recapCacheKey(month, characterId)];
  return !!recap?.text && typeof recap.facts !== "string";
}

/** 正在等的回顧：同一個人、同一個月、同樣的金額再按一次就等同一份，不多用一次 API */
const asking = new Map<string, Promise<{ text: string; cached: boolean } | null>>();

/** 月底回顧：寫過就直接回；否則（或 refresh）呼叫一次模型並存起來。失敗回 null，原本那篇照留。 */
export async function getLedgerRecap(month: string, characterId: string, summary: MonthSummary, budget: number, refresh = false): Promise<{ text: string; cached: boolean } | null> {
  const hit = loadLedgerRecaps()[recapCacheKey(month, characterId)];
  if (hit?.text && !refresh) return { text: hit.text, cached: true };
  const facts = recapFacts(month, summary, budget), key = `${recapCacheKey(month, characterId)}|${comparable(facts)}`;
  const waiting = asking.get(key) ?? askLedgerRecap(month, characterId, facts).finally(() => asking.delete(key));
  asking.set(key, waiting);
  return waiting;
}

async function askLedgerRecap(month: string, characterId: string, facts: string): Promise<{ text: string; cached: boolean } | null> {
  const text = await generateCompanionText(
    characterId,
    userName => `${userName}在記帳，本月的收支彙總：${facts}請你用角色的口吻對這個月的花費做簡短的回顧與提醒，不要編造沒給的細節。`,
    "請說月底回顧。",
    LEDGER_RECAP_MAX,
    400,
  );
  // 等的時候角色被刪了：不存、不去開聊天
  if (!text || isCharacterGone(characterId) || !loadCharacters().some(item => item.id === characterId)) return null;
  // 寫回前讀最新的：等的時候別人的回顧可能先存好了
  const recaps = loadLedgerRecaps(), newer = recaps[recapCacheKey(month, characterId)];
  const saved = loadLedger(), now = comparable(recapFacts(month, summarizeMonth(saved.entries, month), saved.budget));
  // 照現在的帳寫的那篇已經有了，這篇是照舊的金額寫的：不蓋過去
  if (newer?.text && typeof newer.facts === "string" && comparable(newer.facts) === now && comparable(facts) !== now) return { text: newer.text, cached: true };
  recaps[recapCacheKey(month, characterId)] = { text, at: new Date().toISOString(), facts };
  kvSet(LEDGER_RECAPS_KEY, JSON.stringify(recaps));
  try {
    const chat = createOrGetSession(characterId);
    pushChatMessage({ sessionId: chat.id, role: "system", content: `一起回顧了 ${month} 的帳` });
  } catch (err) {
    console.warn("[ledger] chat note failed", err);
  }
  return { text, cached: false };
}
