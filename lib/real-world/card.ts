// lib/real-world/card.ts — 角色卡裡選填的 realWorld（世界觀、補充、能不能見面）：匯入的每個入口都用這一份。匯出不帶。
import { MEET_OPTIONS } from "./relationship";
import { clipText, MEET_NOTE_MAX, saveWorldViewValue, WORLD_NOTE_MAX, WORLD_VIEWS, type WorldViewValue } from "./types";

/** patch：卡上有帶而且讀得懂的；notes：要跟使用者說的 */
export type CardRealWorld = { patch: Partial<WorldViewValue>; notes: string[] };

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** 讀不懂的那一項略過、其他照收；文字超過上限只留前面。空白等於沒帶，不會清掉原本寫的。 */
export function readCardRealWorld(cardJson: string | null): CardRealWorld {
  const card: CardRealWorld = { patch: {}, notes: [] };
  let obj: unknown;
  try { obj = JSON.parse(cardJson ?? ""); } catch { return card; }
  if (!isRec(obj)) return card;
  const raw = (isRec(obj.data) ? obj.data.realWorld : undefined) ?? obj.realWorld;
  if (raw === undefined || raw === null) return card;
  if (!isRec(raw)) return { patch: {}, notes: ["卡上的世界觀讀不懂，沒有匯入"] };
  const given = (v: unknown) => v !== undefined && v !== null && !(typeof v === "string" && !v.trim());
  const option = <T extends string>(v: unknown, options: Array<{ id: T }>, label: string): T | undefined => {
    if (!given(v)) return undefined;
    const hit = options.find(o => o.id === v);
    if (!hit) card.notes.push(`卡上的${label}選項認不得，沒有匯入`);
    return hit?.id;
  };
  const text = (v: unknown, max: number, label: string): string | undefined => {
    if (!given(v)) return undefined;
    if (typeof v !== "string") { card.notes.push(`卡上的${label}讀不懂，沒有匯入`); return undefined; }
    if (v.trim().length > max) card.notes.push(`${label}超過 ${max} 字，只留前 ${max} 字`);
    return clipText(v.trim(), max);
  };
  const found = {
    worldView: option(raw.worldView, WORLD_VIEWS, "世界觀"),
    worldNote: text(raw.worldNote, WORLD_NOTE_MAX, "世界觀補充"),
    meetMode: option(raw.meetMode, MEET_OPTIONS, "見面方式"),
    meetNote: text(raw.meetNote, MEET_NOTE_MAX, "見面描述"),
  };
  card.patch = Object.fromEntries(Object.entries(found).filter(([, value]) => value !== undefined));
  return card;
}

/** 角色真的存進去以後才呼叫。幾項一次寫完，回傳要跟使用者說的話 */
export function applyCardRealWorld(characterId: string, card: CardRealWorld): string[] {
  try {
    saveWorldViewValue(characterId, card.patch);
    return card.notes;
  } catch (error) {
    console.error("[Character] save card world view failed:", error);
    return ["世界觀沒有存進去，角色有匯入"];
  }
}

/** 覆蓋以前要說的：會換掉哪幾項。losesNote＝原本自己寫的字會不見 */
export function describeCardOverwrite(current: WorldViewValue, { patch }: CardRealWorld): { text: string; losesNote: boolean } {
  const label = (options: Array<{ id: string; label: string }>, id: string) => options.find(o => o.id === id)?.label ?? "沒選";
  const changes = (key: keyof WorldViewValue) => patch[key] !== undefined && patch[key] !== current[key];
  const items = [
    changes("worldView") ? `世界觀（${label(WORLD_VIEWS, current.worldView)}換成${label(WORLD_VIEWS, patch.worldView!)}）` : "",
    changes("worldNote") ? "世界觀補充" : "",
    changes("meetMode") ? `能不能見面（${label(MEET_OPTIONS, current.meetMode)}換成${label(MEET_OPTIONS, patch.meetMode!)}）` : "",
    changes("meetNote") ? "見面描述" : "",
  ].filter(Boolean);
  const lost = [changes("worldNote") && current.worldNote ? "補充" : "", changes("meetNote") && current.meetNote ? "見面描述" : ""].filter(Boolean).join("和");
  return { text: items.length ? `覆蓋會一起換掉${items.join("、")}${lost ? `\n原本寫的${lost}不會留備份` : ""}` : "", losesNote: Boolean(lost) };
}
