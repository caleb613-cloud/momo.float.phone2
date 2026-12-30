// lib/character-card-notes.ts — 角色卡匯入時，哪些東西沒有收進來，要在結果裡講清楚。附的世界書在 character-worldbook-transfer。

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** 有沒有真的寫東西：很多工具匯出時會帶上空的欄位，那種不算 */
const hasContent = (value: unknown): boolean => Array.isArray(value) ? value.some(hasContent)
  : typeof value === "string" ? value.trim() !== ""
  : isRec(value) ? Object.values(value).some(hasContent)
  : value !== null && value !== undefined;

const SKIPPED_FIELDS = [
  { label: "開場白", keys: ["greeting", "first_mes", "alternate_greetings", "group_only_greetings"] },
  { label: "場景", keys: ["scenario"] },
] as const;

/** 這張卡沒收進來的部分，一項一句；都收了就是空的。 */
export function cardSkippedNotes(cardJson: string | null): string[] {
  let obj: unknown;
  try { obj = JSON.parse(cardJson ?? "null"); } catch { return []; }
  if (!isRec(obj)) return [];
  const layers = isRec(obj.data) ? [obj.data, obj] : [obj];
  const notes: string[] = [];

  const skipped = SKIPPED_FIELDS.filter(({ keys }) => keys.some(key => layers.some(layer => hasContent(layer[key])))).map(({ label }) => label);
  if (skipped.length > 0) notes.push(`略過了${skipped.join("和")}，沒有加進人設`);
  return notes;
}
