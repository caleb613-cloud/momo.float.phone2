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
