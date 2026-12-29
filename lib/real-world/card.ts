// lib/real-world/card.ts — 角色卡裡選填的 realWorld（世界觀和補充）：匯入的每個入口都用這一份。匯出不帶。
import { clipText, saveWorldViewValue, WORLD_NOTE_MAX, WORLD_VIEWS, type WorldViewValue } from "./types";

/** patch：卡上有帶而且讀得懂的；notes：要跟使用者說的 */
export type CardRealWorld = { patch: Partial<WorldViewValue>; notes: string[] };

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** 讀不懂的那一項略過、另一項照收；補充超過上限只留前面。空白等於沒帶，不會清掉原本寫的。 */
export function readCardRealWorld(cardJson: string | null): CardRealWorld {
  const card: CardRealWorld = { patch: {}, notes: [] };
  let obj: unknown;
  try { obj = JSON.parse(cardJson ?? ""); } catch { return card; }
  if (!isRec(obj)) return card;
  const raw = (isRec(obj.data) ? obj.data.realWorld : undefined) ?? obj.realWorld;
  if (raw === undefined || raw === null) return card;
  if (!isRec(raw)) return { patch: {}, notes: ["卡上的世界觀讀不懂，沒有匯入"] };
  if (raw.worldView !== undefined && raw.worldView !== null) {
    const view = WORLD_VIEWS.find(v => v.id === raw.worldView);
    if (view) card.patch.worldView = view.id;
    else card.notes.push("卡上的世界觀選項認不得，沒有匯入");
  }
  if (typeof raw.worldNote === "string") {
    const note = raw.worldNote.trim();
    if (note) card.patch.worldNote = clipText(note, WORLD_NOTE_MAX);
    if (note.length > WORLD_NOTE_MAX) card.notes.push(`世界觀補充超過 ${WORLD_NOTE_MAX} 字，只留前 ${WORLD_NOTE_MAX} 字`);
  } else if (raw.worldNote !== undefined && raw.worldNote !== null) card.notes.push("卡上的世界觀補充讀不懂，沒有匯入");
  return card;
}

/** 角色真的存進去以後才呼叫。兩項一次寫完，回傳要跟使用者說的話 */
export function applyCardRealWorld(characterId: string, card: CardRealWorld): string[] {
  try {
    saveWorldViewValue(characterId, card.patch);
    return card.notes;
  } catch (error) {
    console.error("[Character] save card world view failed:", error);
    return ["世界觀沒有存進去，角色有匯入"];
  }
}

/** 覆蓋以前要說的：會換掉哪幾項。losesNote＝原本寫的補充會不見 */
export function describeCardOverwrite(current: WorldViewValue, { patch }: CardRealWorld): { text: string; losesNote: boolean } {
  const label = (id: string) => WORLD_VIEWS.find(v => v.id === id)?.label ?? "";
  const viewChanges = patch.worldView !== undefined && patch.worldView !== current.worldView;
  const noteChanges = patch.worldNote !== undefined && patch.worldNote !== current.worldNote;
  const items = [viewChanges ? `世界觀（${label(current.worldView)}換成${label(patch.worldView!)}）` : "", noteChanges ? "世界觀補充" : ""].filter(Boolean);
  const losesNote = noteChanges && Boolean(current.worldNote);
  return { text: items.length ? `覆蓋會一起換掉${items.join("、")}${losesNote ? "。原本寫的補充不會留備份" : ""}` : "", losesNote };
}
