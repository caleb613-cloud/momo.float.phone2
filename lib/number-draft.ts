export type NumberDraftRule = { min: number; max: number; integer?: boolean };

/** 離開數字欄位時整理：空白或不是數字就保留原本的值，其餘收進範圍內。 */
export function settleNumberDraft(text: string, current: number, { min, max, integer }: NumberDraftRule): number {
  const parsed = text.trim() ? Number(text) : Number.NaN;
  if (!Number.isFinite(parsed)) return current;
  return Math.max(min, Math.min(max, integer ? Math.trunc(parsed) : parsed));
}

/** 填超過範圍時的提醒：「最多 70 天」；在範圍內、空白、看不懂的不提醒 */
export function numberLimitNote(text: string, { min, max }: NumberDraftRule, unit = ""): string {
  const parsed = text.trim() ? Number(text) : Number.NaN;
  if (!Number.isFinite(parsed) || (parsed >= min && parsed <= max)) return "";
  return `${parsed > max ? `最多 ${max}` : `最少 ${min}`}${unit ? ` ${unit}` : ""}`;
}

/** 全形的數字、逗號、小數點、正負號換成半形，其他照原樣 */
export function halfWidthDigits(text: string): string {
  return text.replace(/[\uFF0B-\uFF0E\uFF10-\uFF19]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xFEE0));
}

/** 全形的數字、逗號、小數點、正負號換成半形，空白拿掉 */
export function plainDigits(text: string): string {
  return halfWidthDigits(text).replace(/。/g, ".").replace(/\s+/g, "");
}

/** 價格標籤整理成讀得出數字的樣子：全形換半形，「.50」補成「0.50」（No.50、Rs.50 的點不是小數點，不動） */
export function plainAmount(label: string): string {
  return halfWidthDigits(label).replace(/(^|[^A-Za-z\d.])\.(?=\d)/g, (_, before: string) => `${before}0.`);
}

/** 讀她自己打的數字：認得千分位逗號、全形數字和空白；空的或看不懂回 null，不當成 0 */
export function readNumber(text: string): number | null {
  // 兩行是兩個數字，不接成一個大的
  if (/[\d０-９]\s*[\r\n]\s*[\d０-９]/.test(text)) return null;
  const plain = plainDigits(text);
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)?(?:\.\d*)?$/.test(plain) || !/\d/.test(plain)) return null;
  const value = Number(plain.replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

/** 存起來、加總、顯示都準到分的最大值；再大尾數會變成別的數字 */
export const MONEY_MAX = 9_999_999_999_999.99;
export const MONEY_TOO_BIG = "金額太大了，存不下";
export const MONEY_HINT = "看不懂這個金額，寫成 1200 或 1,200 都可以";

/** 四捨五入到分，照寫的數字進位：1.005 直接乘 100 會變成 100.4999…。看到的、扣的、存的都用這一個 */
export function roundMoney(value: number): number {
  const digits = String(Math.abs(value));
  const cents = Math.round(digits.includes("e") ? Math.abs(value) * 100 : Number(`${digits}e2`));
  return (value < 0 ? -cents : cents) / 100;
}

/** 照她打的字進位到分：先轉成數字的話，0.00499999999999999999 會變成 0.005 */
function centsAsTyped(text: string): number {
  const [whole, part = ""] = plainDigits(text).replace(/^\+|,/g, "").split(".");
  return Number(`${whole || 0}${part.slice(0, 2).padEnd(2, "0")}`) + (part[2] >= "5" ? 1 : 0);
}

/** 一筆錢：四捨五入到分，最少 0.01 */
export function readMoney(text: string): { amount: number; error?: string } {
  const value = readNumber(text);
  if (value === null) return { amount: 0, error: text.trim() ? MONEY_HINT : "先填金額" };
  if (value > MONEY_MAX) return { amount: 0, error: MONEY_TOO_BIG };
  const amount = value < 0 ? 0 : centsAsTyped(text) / 100;
  return amount >= 0.01 ? { amount } : { amount: 0, error: "金額要大於 0，最少 0.01" };
}

/** 預算：四捨五入到分；清空或 0 是取消；看不懂、不到一分回 null，原本的要留著 */
export function readBudget(text: string): number | null {
  if (!text.trim()) return 0;
  const value = readNumber(text);
  return value === null || value < 0 || value > MONEY_MAX || (value > 0 && centsAsTyped(text) === 0) ? null : centsAsTyped(text) / 100;
}
