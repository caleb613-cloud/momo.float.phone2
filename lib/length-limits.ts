// lib/length-limits.ts
// 各 App 正文的最低／最高字數（設定 › 生成字數）。沒填就什麼都不加，提示詞跟原本一字不差。
// 劇情 App 的字數照舊在劇情自己的設定裡（每個角色分開）。

import { kvGet, kvSet } from "./kv-db";

export type LengthApp = "offline" | "strategy" | "dream" | "blackmarket" | "diary" | "letters" | "cocreate" | "vn" | "interview";
export type LengthLimit = { minChars?: number; maxChars?: number };

export const LENGTH_MIN = 50;
export const LENGTH_MAX = 10000;
const KEY = "float_length_limits_v1";

/** 畫面用：名字、算的是哪一段字、原本的字數（沒填時就是這樣）、不包含什麼 */
export const LENGTH_APPS: { id: LengthApp; label: string; scope: string; note?: string; min?: string; max?: string }[] = [
  { id: "offline", label: "聊天線下", scope: "每一輪", note: "不含微信，那邊只有線上訊息。", min: "1000" },
  { id: "strategy", label: "攻略本", scope: "劇情和結局", min: "500", max: "800" },
  { id: "dream", label: "夢境", scope: "寫一場夢：每段夢、夢醒", note: "入夢的醒來長短照醒來那段的規定，不照這裡。", min: "1000", max: "1000" },
  { id: "blackmarket", label: "黑市", scope: "每輪小劇場", min: "600" },
  { id: "diary", label: "日記", scope: "每一篇" },
  { id: "letters", label: "時光信", scope: "每一封信", min: "100", max: "500" },
  { id: "cocreate", label: "共創", scope: "每輪正文" },
  { id: "vn", label: "漫卷", scope: "每一輪" },
  { id: "interview", label: "在場", scope: "整篇專欄", min: "270", max: "900" },
];

export function loadLengthLimits(): Partial<Record<LengthApp, LengthLimit>> {
  try {
    const parsed: unknown = JSON.parse(kvGet(KEY) || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Partial<Record<LengthApp, LengthLimit>> : {};
  } catch {
    return {};
  }
}

export function saveLengthLimit(app: LengthApp, limit: LengthLimit): void {
  const all = loadLengthLimits();
  const next: LengthLimit = {};
  if (Number.isFinite(limit.minChars)) next.minChars = limit.minChars;
  if (Number.isFinite(limit.maxChars)) next.maxChars = limit.maxChars;
  if (Object.keys(next).length) all[app] = next; else delete all[app];
  kvSet(KEY, JSON.stringify(all));
}

const clamp = (value: number | undefined) => typeof value === "number" && Number.isFinite(value) ? Math.max(LENGTH_MIN, Math.min(LENGTH_MAX, Math.trunc(value))) : undefined;

/** 真的會用到的字數：收斂到 50～10000，最高不會低於最低（跟劇情 App 同一套）。沒填回 null。 */
export function effectiveLengthLimit(app: LengthApp): LengthLimit | null {
  const saved = loadLengthLimits()[app];
  const minChars = clamp(saved?.minChars);
  const max = clamp(saved?.maxChars);
  if (minChars === undefined && max === undefined) return null;
  return { minChars, maxChars: max !== undefined && minChars !== undefined ? Math.max(minChars, max) : max };
}

/** 「800～1500 字」「至少 800 字」「最多 1500 字」；沒填回空字串 */
export function lengthLimitText(app: LengthApp): string {
  const limit = effectiveLengthLimit(app);
  if (!limit) return "";
  if (limit.minChars !== undefined && limit.maxChars !== undefined) return limit.minChars === limit.maxChars ? `${limit.minChars} 字左右` : `${limit.minChars}～${limit.maxChars} 字`;
  return limit.minChars !== undefined ? `至少 ${limit.minChars} 字` : `最多 ${limit.maxChars} 字`;
}

/** 寫進提示詞的：填了最低就是禁止少於。「禁止少於 800 字，最多 1500 字」 */
function lengthDemand({ minChars, maxChars }: LengthLimit): string {
  return [minChars === undefined ? "" : `禁止少於 ${minChars} 字`, maxChars === undefined ? "" : `最多 ${maxChars} 字`].filter(Boolean).join("，");
}

/** 使用者這一輪寫明長短時最優先 */
const askedFirst = (user: string) => `長短先看${user}這一輪有沒有交代：寫明要多長、幾句或幾個字，就照那個寫；沒有交代，`;

/**
 * 加在提示詞後面的一行；沒填回空字串。what：算的是哪一段（例：「這一輪的正文」）。
 * 順序：使用者這一輪講的 > 設定裡填的 > 原本的。user：會跟角色一來一往的 App 給使用者名字。
 */
export function lengthLimitRule(app: LengthApp, what: string, user = ""): string {
  const limit = effectiveLengthLimit(app);
  return limit ? `- 篇幅：${user ? askedFirst(user) : ""}${what}${lengthDemand(limit)}。前面別處寫的字數都改以這條為準；禁止為了湊字數重複內容。` : "";
}

/** 劇情 App：字數在劇情自己的設定裡，整個請求只在最後講這一次 */
export function storyLengthRule(minChars: number, maxChars: number, user: string): string {
  return `- 篇幅：${askedFirst(user)}這一輪 <content> 裡的正文${lengthDemand({ minChars, maxChars })}；狀態列、小劇場、摘要、<his_side> 這些欄位都不算在內。要停下來等${user}之前，先把這一段寫足：靠事情往前走、具體的動作、對白和眼前場景的細節，禁止拿同一種情緒或環境來回寫。禁止湊字，禁止重複，禁止替${user}決定或說話。`;
}

/** 自己組句子的 App 用：「禁止少於 800 字，最多 1500 字」；沒填回空字串 */
export function lengthDemandText(app: LengthApp): string {
  const limit = effectiveLengthLimit(app);
  return limit ? lengthDemand(limit) : "";
}

/**
 * 寫一場夢：整個請求只在最後講這一次。沒填回空字串。
 * written：接著寫時那一段已經有幾個字，合計才算；夠長了就只要收好。wake：醒來那一段。
 */
export function dreamLengthRule(user: string, { written = 0, wake = false }: { written?: number; wake?: boolean } = {}): string {
  const limit = effectiveLengthLimit("dream");
  if (!limit) return "";
  const { minChars = 0, maxChars } = limit;
  const asked = wake ? `長短先看${user}在主題或夢裡有沒有寫明醒來要多長：寫明了就照那個寫；沒有寫明，` : `長短先看${user}在主題或這一步有沒有寫明：寫明要多長、幾句或幾個字，就照那個寫；沒有寫明，`;
  const what = written ? `這一整段連同已經寫好的 ${written} 字合計` : wake ? "醒來這一段" : "這一段";
  if (written && written >= minChars) return `${asked}${maxChars !== undefined && written >= maxChars ? "已經寫夠了，把斷掉的那句接完就停" : `${what}${maxChars === undefined ? "已經夠長" : `最多 ${maxChars} 字`}，把斷掉的地方接完、這一刻收好就停`}。禁止湊字，禁止重複。`;
  const fill = !minChars ? "" : wake ? "先把這一段寫足，靠剛醒的感覺、眼前的東西、想起的畫面和接著做的小事。" : "先把這一段寫足，靠事情往前走、具體的動作、對白和眼前場景的細節，禁止拿同一種情緒或環境來回寫。";
  return `${asked}${what}${lengthDemand(limit)}。${fill}禁止照前文的長短寫，禁止湊字，禁止重複。`;
}

/** 回覆上限跟著填的字數放寬，免得寫到一半被切；沒填就是原本的數字 */
export function lengthTokenCap(app: LengthApp, base: number): number {
  const limit = effectiveLengthLimit(app);
  const chars = limit?.maxChars ?? limit?.minChars ?? 0;
  return Math.max(base, chars ? Math.ceil(chars * 2) + 800 : 0);
}
