// lib/character-view.ts — 設定 › 角色顯示：角色在選單裡的先後，和每個 App 裡看得到誰。
// 只管畫面。角色資料、紀錄、存檔裡的排列都不動；背景自己跑的程式（自動日記、自動行程…）不要讀這裡。
// 沒設定過時，每個函式都回傳跟原本一模一樣的排列。
import { loadCharacters } from "./character-storage";
import { kvGet, kvRemove, kvSet, registerKvMigration } from "./kv-db";

export const CHARACTER_VIEW_KEY = "float_character_view_v1";
export const CHARACTER_VIEW_UPDATED_EVENT = "float-character-view-updated";
registerKvMigration(CHARACTER_VIEW_KEY);

/** 能分開設定誰要出現的 App（設定頁照這個順序列） */
export const VIEW_APPS = [
  { id: "calendar", label: "日曆" },
  { id: "strategy", label: "攻略本" },
  { id: "checkphone", label: "查手機" },
  { id: "diary", label: "手記", note: "日記和便籤牆" },
  { id: "letters", label: "時光信" },
  { id: "dreams", label: "夢境劇場" },
  { id: "story", label: "劇情" },
  { id: "vnmode", label: "漫卷" },
  { id: "mapmode", label: "冒險" },
  { id: "cocreate", label: "共創" },
  { id: "interview_magazine", label: "在場" },
  { id: "game", label: "遊戲" },
  { id: "reading", label: "閱讀" },
  { id: "dwelling", label: "棲所" },
  { id: "xiaohongshu", label: "小紅書" },
  { id: "threads", label: "脆" },
  { id: "shopping", label: "購物" },
  { id: "blackmarket", label: "黑市" },
  { id: "focus", label: "專注" },
  { id: "ledger", label: "記帳" },
  { id: "vocab", label: "背單字" },
  { id: "worldbuilder", label: "築境" },
  { id: "resources", label: "資源庫", note: "選誰的記憶；記憶照常運作" },
] as const satisfies readonly { id: string; label: string; note?: string }[];
export type ViewApp = (typeof VIEW_APPS)[number]["id"];

type CharacterView = { order: string[]; hidden: Partial<Record<ViewApp, string[]>> };
const NONE: CharacterView = { order: [], hidden: {} };

const strings = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string" && !!id))] : [];
let cached: { raw: string; view: CharacterView } = { raw: "", view: NONE };

/** 存檔的原文；拿來判斷有沒有變 */
export const characterViewSnapshot = (): string => kvGet(CHARACTER_VIEW_KEY) ?? "";

function load(): CharacterView {
  const raw = characterViewSnapshot();
  if (raw === cached.raw) return cached.view;
  let view = NONE;
  try {
    const parsed = JSON.parse(raw) as { order?: unknown; hidden?: Record<string, unknown> } | null;
    const hidden: CharacterView["hidden"] = {};
    for (const { id } of VIEW_APPS) {
      const ids = strings(parsed?.hidden?.[id]);
      if (ids.length) hidden[id] = ids;
    }
    view = { order: strings(parsed?.order), hidden };
  } catch { /* 讀不懂就當成沒設定過 */ }
  cached = { raw, view };
  return view;
}

function save(view: CharacterView): void {
  const hidden = Object.fromEntries(Object.entries(view.hidden).filter(([, ids]) => ids?.length));
  if (view.order.length || Object.keys(hidden).length) kvSet(CHARACTER_VIEW_KEY, JSON.stringify({ order: view.order, hidden }));
  else kvRemove(CHARACTER_VIEW_KEY);
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CHARACTER_VIEW_UPDATED_EVENT));
}

export function subscribeCharacterView(changed: () => void): () => void {
  window.addEventListener(CHARACTER_VIEW_UPDATED_EVENT, changed);
  return () => window.removeEventListener(CHARACTER_VIEW_UPDATED_EVENT, changed);
}

// ── 畫面用的 ─────────────────────────────────────────

export const hasCustomOrder = (): boolean => load().order.length > 0;

/** 照自訂的先後排；沒排過的（新角色）接在後面。沒自訂過就原封不動。 */
export function orderByCharacter<T>(list: readonly T[], idOf: (item: T) => string): T[] {
  const { order } = load();
  if (!order.length) return list as T[];
  const at = new Map(order.map((id, index) => [id, index]));
  const place = (item: T) => at.get(idOf(item)) ?? order.length;
  return [...list].sort((a, b) => place(a) - place(b));
}
export const orderCharacters = <T extends { id: string }>(list: readonly T[]): T[] => orderByCharacter(list, item => item.id);

export const hiddenIdsIn = (app: ViewApp): readonly string[] => load().hidden[app] ?? [];

export function isHiddenIn(app: ViewApp, characterId: string | null | undefined): boolean {
  return !!characterId && hiddenIdsIn(app).includes(characterId);
}

/** 這個 App 的選單要列誰、照什麼順序 */
export function visibleCharacters<T extends { id: string }>(app: ViewApp, list: readonly T[]): T[] {
  const ordered = orderCharacters(list);
  return hiddenIdsIn(app).length ? ordered.filter(item => !isHiddenIn(app, item.id)) : ordered;
}

/** 有人，可是在這個 App 全都隱藏了。好幾個人的紀錄也用它：全部隱藏才不列。 */
export function allHiddenIn(app: ViewApp, characterIds: readonly string[]): boolean {
  return characterIds.length > 0 && characterIds.every(id => isHiddenIn(app, id));
}

/** 正在看的那位被隱藏了：換到排在他後面、看得到的下一位；後面沒有就從頭找，都沒有回 ""。沒被隱藏就是原本那位。 */
export function visibleIdIn(app: ViewApp, characterId: string, list: readonly { id: string }[]): string {
  if (!isHiddenIn(app, characterId)) return characterId;
  const ordered = orderCharacters(list);
  const at = ordered.findIndex(item => item.id === characterId);
  return [...ordered.slice(at + 1), ...ordered.slice(0, Math.max(0, at))].find(item => !isHiddenIn(app, item.id))?.id ?? "";
}

// ── 設定頁用的 ───────────────────────────────────────

/** 刪掉的角色順手拿掉；名單是空的可能只是還沒讀進來，那就先不動 */
function existing(ids: readonly string[]): string[] {
  const known = new Set(loadCharacters().map(character => character.id));
  return known.size ? ids.filter(id => known.has(id)) : [...ids];
}

export function saveCharacterOrder(ids: readonly string[]): void {
  save({ ...load(), order: existing(strings([...ids])) });
}
export function resetCharacterOrder(): void {
  save({ ...load(), order: [] });
}

export function setHiddenIn(app: ViewApp, characterId: string, hidden: boolean): void {
  const view = load();
  const ids = hiddenIdsIn(app).filter(id => id !== characterId);
  save({ ...view, hidden: { ...view.hidden, [app]: existing(hidden ? [...ids, characterId] : ids) } });
}

/** 這個 App 隱藏了誰，就讓每個 App 都一樣 */
export function applyHiddenToAll(app: ViewApp): void {
  const ids = existing(hiddenIdsIn(app));
  save({ ...load(), hidden: Object.fromEntries(VIEW_APPS.map(item => [item.id, ids])) });
}
export function showAllEverywhere(): void {
  save({ ...load(), hidden: {} });
}

/** 刪角色時一起清掉 */
export function forgetCharacterView(characterId: string): void {
  const view = load();
  const without = (ids: readonly string[] = []) => ids.filter(id => id !== characterId);
  if (!view.order.includes(characterId) && !Object.values(view.hidden).some(ids => ids?.includes(characterId))) return;
  save({ order: without(view.order), hidden: Object.fromEntries(Object.entries(view.hidden).map(([app, ids]) => [app, without(ids)])) });
}
