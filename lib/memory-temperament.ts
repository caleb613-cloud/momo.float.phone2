// lib/memory-temperament.ts — 照人設判斷角色想事情的方式（聯想方式、反芻傾向），跟整理或消化同一次呼叫一起問，不另外呼叫。
// 還沒判斷過的角色，第一次長期記憶整理就問；之後滿 30 天在消化時重看。手動選的永遠優先（見 memory-links）。
import { ASSOCIATION_STYLES, isAssociationStyle, type AssociationStyle } from "./memory-links";
import { extractJson } from "./memory-scoring";

export type InferredTemperament = { style?: AssociationStyle; rumination?: number; /** 照人設哪一段判斷的 */ reason?: string };
export const TEMPERAMENT_REASON_MAX = 40;

const FIELDS = () => `style 只能從這些選一個：${ASSOCIATION_STYLES.map(style => `${style.id}（${style.label}：${style.hint}）`).join("、")}；rumination 是 0 到 1 的小數，我有多容易反覆想起放不下的事（0～0.2 灑脫、0.3～0.5 一般、0.6～0.8 容易糾結、0.9～1 很執著）；reason 用一句話寫是照人設哪一段這樣判斷的，${TEMPERAMENT_REASON_MAX} 字內，禁止編人設沒有的事`;

/** 消化用：接在提示詞中間 */
export const temperamentSection = (persona: string): string => `
關於我的個性（照這段人設判斷，不要寫成記憶）：
${persona.slice(0, 1200) || "（沒有）"}
- temperament：照人設判斷我想事情的方式。${FIELDS()}
`;

/** 長期整理用：人設前面已經有了，只多問一題 */
export const firstTemperamentSection = (): string => `

【順便判斷一次】
照前面「我」的人設，判斷我想事情的方式，在陣列最後多放一個 {"temperament":{"style":"…","rumination":0.3,"reason":"…"}}，這個不算記憶。${FIELDS()}。`;

export function parseTemperament(value: unknown): InferredTemperament | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const style = typeof record.style === "string" && isAssociationStyle(record.style.trim()) ? record.style.trim() as AssociationStyle : undefined;
  const raw = record.rumination ?? record.ruminationTendency, num = typeof raw === "string" && !raw.trim() ? NaN : Number(raw);
  const rumination = raw !== undefined && raw !== null && Number.isFinite(num) ? Math.round(Math.max(0, Math.min(1, num)) * 10) / 10 : undefined;
  if (!style && rumination === undefined) return undefined;
  const reason = typeof record.reason === "string" ? record.reason.replace(/\s+/g, " ").trim().slice(0, TEMPERAMENT_REASON_MAX) : "";
  return { ...(style ? { style } : {}), ...(rumination !== undefined ? { rumination } : {}), ...(reason ? { reason } : {}) };
}

/** 從長期整理的陣列裡找那一個；沒有或壞掉就 undefined，記憶照存 */
export function temperamentFromSummary(text: string): InferredTemperament | undefined {
  const data = extractJson(text, "[");
  if (!Array.isArray(data)) return undefined;
  for (const item of data) if (item && typeof item === "object" && "temperament" in item) return parseTemperament((item as Record<string, unknown>).temperament);
  return undefined;
}
