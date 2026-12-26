export type NumberDraftRule = { min: number; max: number; integer?: boolean };

/** 離開數字欄位時整理：空白或不是數字就保留原本的值，其餘收進範圍內。 */
export function settleNumberDraft(text: string, current: number, { min, max, integer }: NumberDraftRule): number {
  const parsed = text.trim() ? Number(text) : Number.NaN;
  if (!Number.isFinite(parsed)) return current;
  return Math.max(min, Math.min(max, integer ? Math.trunc(parsed) : parsed));
}
