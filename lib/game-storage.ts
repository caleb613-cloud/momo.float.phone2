import { currentDefaultName } from "./old-default-names";
import { GAME_BUILTIN_TEMPLATES } from "./game-builtins";
import { GAME_SINGLE_FILE_EXAMPLE_HTML } from "./game-creator-guide";
import { GAME_ABILITIES, WORKSHOP_DRAFT_ID_PREFIX, WORKSHOP_GAME_AUTHOR_ID, type GameAbility } from "./game-access";
import type {
  GameCollectionFolder,
  GameHallDraft,
  GameInstallResult,
  GameInstalledItem,
  GameProjectionEntry,
  GameRoleAssignment,
  GameRoleSlot,
  GameSaveRecord,
  GameState,
  GameTemplate,
  GameTemplateDraft,
  GameTemplateSource,
} from "./game-types";
import { clipText } from "./clip-text";
import { gameSlotId } from "./game-slot-id";
import { kvGet, kvRemove, kvSet, registerKvMigration } from "./kv-db";
import { compareTime } from "./time-order";

const GAME_STATE_KEY = "ai_phone_game_state_v1";
const GAME_DRAFTS_KEY = "ai_phone_game_hall_drafts_v1";
const MAX_GAME_PROJECTION_EVENTS = 500;
// 事件編號是「遊戲編號：事件：角色」組出來的，截短了重送會認不得、不同事件也會併成一筆
const EVENT_ID_MAX = 512;
// 滿了就擋下新增，不擠掉舊的；已經超量的舊資料照樣讀、照樣改
export const GAME_INSTALL_LIMIT = 200;
export const GAME_DRAFT_LIMIT = 80;
export const GAME_COLLECTION_LIMIT = 80;
export const GAME_UPDATED_EVENT = "ai-phone-game-updated";

registerKvMigration(GAME_STATE_KEY);
registerKvMigration(GAME_DRAFTS_KEY);

export class GameLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GameLimitError";
  }
}

const installFullMessage = `收藏的遊戲已經滿 ${GAME_INSTALL_LIMIT} 款，先移除一些再加入。`;

function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function cleanText(value: unknown, maxLength: number): string {
  return clipText(String(value ?? "").replace(/\u0000/g, "").trim(), maxLength);
}

/** 草稿欄位保留頭尾空白：分段追加時接縫的空格與換行不能在讀回時消失。 */
function draftText(value: unknown, maxLength = Infinity): string {
  return clipText(String(value ?? "").replace(/\u0000/g, ""), maxLength);
}

function cleanHtml(value: unknown): string {
  return String(value ?? "").replace(/\u0000/g, "").trim();
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return fallback;
  return Math.min(max, Math.max(min, Math.round(amount)));
}

function normalizeSource(value: unknown): GameTemplateSource {
  return value === "community" || value === "local" || value === "builtin" ? value : "community";
}

function normalizeTags(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(item => cleanText(item, 24)).filter(Boolean).slice(0, 8);
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) return normalizeTags(parsed);
    } catch { /* 不是 JSON：照分隔符號拆 */ }
    return value.split(/[,\s，、]+/).map(item => cleanText(item, 24)).filter(Boolean).slice(0, 8);
  }
  return [];
}

export function normalizeGameRoleSlot(value: unknown): GameRoleSlot | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = gameSlotId(record.id);
  const label = cleanText(record.label, 40);
  if (!id || !label) return null;
  const fallbackMin = record.required === false ? 0 : 1;
  // 空白和負數當成沒填；明確寫 0 的照舊
  const unfilled = (typeof record.min === "string" && !record.min.trim()) || Number(record.min) < 0;
  const min = clampNumber(unfilled ? fallbackMin : record.min, 0, 12, fallbackMin);
  const max = Math.max(min, clampNumber(record.max, 1, 12, Math.max(1, min)));
  return {
    id,
    label,
    description: cleanText(record.description, 240),
    // 沒寫 required 又寫下限 0 的是選填
    required: record.required !== false && (record.required !== undefined || min > 0),
    min,
    max,
  };
}

export function normalizeGameTemplate(value: unknown): GameTemplate | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = cleanText(record.id, 160);
  const title = cleanText(record.title, 80);
  const pickerHtml = cleanHtml(record.pickerHtml ?? record.picker_html);
  const gameHtml = cleanHtml(record.gameHtml ?? record.game_html);
  if (!id || !title || !pickerHtml || !gameHtml) return null;
  const rawRoleSlots = record.roleSlots ?? record.role_slots;
  const roleSlots = Array.isArray(rawRoleSlots)
    ? rawRoleSlots.map(normalizeGameRoleSlot).filter(Boolean) as GameRoleSlot[]
    : [];
  return {
    id,
    title,
    codeName: cleanText(record.codeName ?? record.code_name, 80) || id.toUpperCase(),
    subtitle: cleanText(record.subtitle, 160),
    synopsis: cleanText(record.synopsis, 600),
    playNote: cleanText(record.playNote ?? record.play_note, 3000),
    coverImage: cleanText(record.coverImage ?? record.cover_image, 300000),
    tags: normalizeTags(record.tags),
    authorId: cleanText(record.authorId ?? record.author_id, 160) || "anonymous",
    authorName: cleanText(record.authorName ?? record.author_name, 80) || "匿名",
    authorAvatar: cleanText(record.authorAvatar ?? record.author_avatar, 120000),
    source: normalizeSource(record.source),
    version: clampNumber(record.version, 1, 9999, 1),
    roleSlots: roleSlots.slice(0, 12),
    pickerHtml,
    gameHtml,
    allowExternalControl: record.allowExternalControl === true || record.allow_external_control === true,
    ...(record.workshopGame === true || record.authorId === WORKSHOP_GAME_AUTHOR_ID ? { workshopGame: true } : {}),
    // 資源集市匯入件的來源（倉庫＋原始路徑），重新匯入時靠它認回同一份
    ...(typeof record.hubSource === "string" && record.hubSource ? { hubSource: record.hubSource } : {}),
    purchaseCount: clampNumber(record.purchaseCount ?? record.purchase_count, 0, Number.MAX_SAFE_INTEGER, 0),
    rating: Math.min(5, Math.max(0, Number(record.rating) || 0)),
    likeCount: clampNumber(record.likeCount ?? record.like_count, 0, Number.MAX_SAFE_INTEGER, 0),
    favoriteCount: clampNumber(record.favoriteCount ?? record.favorite_count, 0, Number.MAX_SAFE_INTEGER, 0),
    commentCount: clampNumber(record.commentCount ?? record.comment_count, 0, Number.MAX_SAFE_INTEGER, 0),
    likedByMe: record.likedByMe === true || record.liked_by_me === true,
    ...(record.favoritedByMe === true || record.favorited_by_me === true ? { favoritedByMe: true } : {}),
    createdAt: cleanText(record.createdAt ?? record.created_at, 80) || new Date().toISOString(),
    updatedAt: cleanText(record.updatedAt ?? record.updated_at, 80) || new Date().toISOString(),
  };
}

function normalizeAssignment(value: unknown): GameRoleAssignment | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const slotId = cleanText(record.slotId, 128);
  const characterIds = Array.isArray(record.characterIds)
    ? record.characterIds.map(id => cleanText(id, 160)).filter(Boolean).slice(0, 12)
    : [];
  if (!slotId) return null;
  return { slotId, characterIds };
}

function normalizeInstalledGame(value: unknown): GameInstalledItem | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const templateSnapshot = normalizeGameTemplate(record.templateSnapshot);
  const localId = cleanText(record.localId, 160);
  const remoteTemplateId = cleanText(record.remoteTemplateId, 160) || templateSnapshot?.id || "";
  if (!localId || !remoteTemplateId || !templateSnapshot) return null;
  // 早先從工坊草稿開的本機測試沒有標記
  if (localId.startsWith(`${GAME_LOCAL_TEST_PREFIX}${WORKSHOP_DRAFT_ID_PREFIX}`)) templateSnapshot.workshopGame = true;
  return {
    localId,
    remoteTemplateId,
    installedAt: cleanText(record.installedAt, 80) || new Date().toISOString(),
    templateSnapshot,
    roleAssignments: Array.isArray(record.roleAssignments)
      ? record.roleAssignments.map(normalizeAssignment).filter(Boolean) as GameRoleAssignment[]
      : [],
    status: record.status === "archived" ? "archived" : "installed",
    playCount: clampNumber(record.playCount, 0, Number.MAX_SAFE_INTEGER, 0),
    lastPlayedAt: cleanText(record.lastPlayedAt, 80) || undefined,
    grantedAbilities: Array.isArray(record.grantedAbilities)
      ? GAME_ABILITIES.filter(ability => (record.grantedAbilities as unknown[]).includes(ability))
      : undefined,
  };
}

function normalizeCollectionFolder(value: unknown): GameCollectionFolder | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = cleanText(record.id, 160);
  const name = cleanText(record.name, 40);
  if (!id || !name) return null;
  return {
    id,
    name,
    description: cleanText(record.description, 120),
    colorA: cleanText(record.colorA, 24) || "#a78bfa",
    colorB: cleanText(record.colorB, 24) || "#fb7185",
    gameIds: Array.isArray(record.gameIds)
      ? [...new Set(record.gameIds.map(item => cleanText(item, 160)).filter(Boolean))].slice(0, 200)
      : [],
    createdAt: cleanText(record.createdAt, 80) || new Date().toISOString(),
    updatedAt: cleanText(record.updatedAt, 80) || new Date().toISOString(),
  };
}

function normalizeSave(value: unknown): GameSaveRecord | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = cleanText(record.id, 160);
  const localGameId = cleanText(record.localGameId, 160);
  if (!id || !localGameId) return null;
  return {
    id,
    localGameId,
    updatedAt: cleanText(record.updatedAt, 80) || new Date().toISOString(),
    data: record.data ?? null,
  };
}

function normalizeDraft(value: unknown): GameTemplateDraft | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const ownPlayNote = draftText(record.playNote, 3000);
  const playNote = ownPlayNote.trim() ? ownPlayNote : cleanText(record.synopsis, 3000);
  return {
    title: currentDefaultName(cleanText(record.title, 80)) || "自訂遊戲",
    codeName: "✦",
    subtitle: "",
    synopsis: "",
    playNote,
    coverImage: cleanText(record.coverImage, 300000),
    // 清空的標籤照樣是空的；沒有這一欄或只有空白才補預設
    tagsText: record.tagsText === "" || cleanText(record.tagsText, 300) ? draftText(record.tagsText, 300) : "互動",
    authorName: cleanText(record.authorName, 80),
    // 這是一整段 JSON，截短就整份讀不出來
    roleSlotsText: cleanText(record.roleSlotsText, Infinity) || "[]",
    pickerHtml: draftText(record.pickerHtml),
    gameHtml: draftText(record.gameHtml),
    allowExternalControl: record.allowExternalControl !== false,
  };
}

function normalizeGameProjectionEntry(value: unknown): GameProjectionEntry | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = cleanText(record.id, EVENT_ID_MAX);
  const localGameId = cleanText(record.localGameId, 160);
  const remoteTemplateId = cleanText(record.remoteTemplateId, 160);
  const templateTitle = cleanText(record.templateTitle, 80);
  const characterId = cleanText(record.characterId, 160);
  const characterName = cleanText(record.characterName, 80);
  const playerName = cleanText(record.playerName, 80);
  const summary = cleanText(record.summary, Infinity);
  if (!id || !localGameId || !remoteTemplateId || !templateTitle || !characterId || !characterName || !summary) {
    return null;
  }
  return {
    id,
    localGameId,
    remoteTemplateId,
    templateTitle,
    characterId,
    characterName,
    playerName: playerName || "玩家",
    summary,
    timestamp: cleanText(record.timestamp, 80) || new Date().toISOString(),
  };
}

// 第一次存檔前每次讀到的玩家代號要一樣
let unsavedUserId = "";

function createDefaultGameState(): GameState {
  unsavedUserId ||= `game_user_${Math.random().toString(36).slice(2, 10)}`;
  return {
    userId: unsavedUserId,
    displayName: "本機玩家",
    avatarUrl: "",
    likedGameIds: [],
    installedGames: [],
    collectionFolders: [],
    hiddenDefaultCollectionIds: [],
    saves: [],
    gameEvents: [],
    updatedAt: new Date().toISOString(),
  };
}

// 讀出來的狀態記著當時的內容，存回去時只套用這次改過的部分。
// 用 symbol：展開複製會帶著走，寫進 JSON 時不會出現。
const LOADED = Symbol("gameStateLoaded");
type LoadedMark = { raw: string | null; state: GameState };
type TrackedGameState = GameState & { [LOADED]?: LoadedMark };

function track(state: GameState, raw: string | null): GameState {
  (state as TrackedGameState)[LOADED] = {
    raw,
    state: {
      ...state,
      likedGameIds: [...state.likedGameIds],
      installedGames: [...state.installedGames],
      collectionFolders: [...state.collectionFolders],
      hiddenDefaultCollectionIds: [...state.hiddenDefaultCollectionIds],
      saves: [...state.saves],
      gameEvents: [...state.gameEvents],
    },
  };
  return state;
}

/** base 是呼叫端當時讀到的，mine 是它要存的，theirs 是現在存著的 */
function mergeList<T>(base: T[], mine: T[], theirs: T[], keyOf: (item: T) => string): T[] {
  if (mine.length === base.length && mine.every((item, index) => item === base[index])) return theirs;
  const before = new Map(base.map(item => [keyOf(item), item]));
  const latest = new Map(theirs.map(item => [keyOf(item), item]));
  const mineKeys = new Set(mine.map(keyOf));
  const kept = mine.flatMap(item => {
    const key = keyOf(item);
    if (!before.has(key)) return [item];
    const current = latest.get(key);
    if (current === undefined) return []; // 別處已經刪掉
    return [before.get(key) === item ? current : item];
  });
  const addedElsewhere = theirs.filter(item => !before.has(keyOf(item)) && !mineKeys.has(keyOf(item)));
  return [...addedElsewhere, ...kept];
}

function mergeWithStored(state: GameState): GameState {
  const loaded = (state as TrackedGameState)[LOADED];
  if (!loaded || loaded.raw === kvGet(GAME_STATE_KEY)) return state;
  const base = loaded.state;
  const current = loadGameState();
  const pick = <T,>(before: T, mine: T, theirs: T): T => mine === before ? theirs : mine;
  const self = (id: string) => id;
  return {
    ...state,
    userId: pick(base.userId, state.userId, current.userId),
    displayName: pick(base.displayName, state.displayName, current.displayName),
    avatarUrl: pick(base.avatarUrl, state.avatarUrl, current.avatarUrl),
    likedGameIds: mergeList(base.likedGameIds, state.likedGameIds, current.likedGameIds, self),
    installedGames: mergeList(base.installedGames, state.installedGames, current.installedGames, item => item.localId),
    collectionFolders: mergeList(base.collectionFolders, state.collectionFolders, current.collectionFolders, item => item.id),
    hiddenDefaultCollectionIds: mergeList(base.hiddenDefaultCollectionIds, state.hiddenDefaultCollectionIds, current.hiddenDefaultCollectionIds, self),
    saves: mergeList(base.saves, state.saves, current.saves, item => item.localGameId),
    gameEvents: mergeList(base.gameEvents, state.gameEvents, current.gameEvents,
      item => JSON.stringify([item.localGameId, item.characterId, item.id])),
  };
}

export function loadGameState(): GameState {
  const raw = typeof window !== "undefined" ? kvGet(GAME_STATE_KEY) : null;
  if (!raw) return track(createDefaultGameState(), null);
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return track({
      userId: cleanText(parsed.userId, 160) || createDefaultGameState().userId,
      displayName: currentDefaultName(cleanText(parsed.displayName, 80)) || "本機玩家",
      avatarUrl: cleanText(parsed.avatarUrl, 120000),
      likedGameIds: Array.isArray(parsed.likedGameIds)
        ? parsed.likedGameIds.map(id => cleanText(id, 160)).filter(Boolean)
        : [],
      installedGames: Array.isArray(parsed.installedGames)
        ? parsed.installedGames.map(normalizeInstalledGame).filter(Boolean) as GameInstalledItem[]
        : [],
      collectionFolders: Array.isArray(parsed.collectionFolders)
        ? parsed.collectionFolders.map(normalizeCollectionFolder).filter(Boolean) as GameCollectionFolder[]
        : [],
      hiddenDefaultCollectionIds: Array.isArray(parsed.hiddenDefaultCollectionIds)
        ? [...new Set(parsed.hiddenDefaultCollectionIds.map(id => cleanText(id, 160)).filter(Boolean))].slice(0, 20)
        : [],
      saves: Array.isArray(parsed.saves)
        ? parsed.saves.map(normalizeSave).filter(Boolean) as GameSaveRecord[]
        : [],
      gameEvents: Array.isArray(parsed.gameEvents)
        ? parsed.gameEvents.map(normalizeGameProjectionEntry).filter(Boolean).slice(-MAX_GAME_PROJECTION_EVENTS) as GameProjectionEntry[]
        : [],
      updatedAt: cleanText(parsed.updatedAt, 80) || new Date().toISOString(),
    }, raw);
  } catch {
    return createDefaultGameState();
  }
}

export function saveGameState(input: GameState): GameState {
  const state = mergeWithStored(input);
  const next: GameState = {
    ...state,
    displayName: cleanText(state.displayName, 80) || "本機玩家",
    avatarUrl: cleanText(state.avatarUrl, 120000),
    likedGameIds: [...new Set((state.likedGameIds ?? []).map(id => cleanText(id, 160)).filter(Boolean))],
    installedGames: [...state.installedGames],
    collectionFolders: (state.collectionFolders ?? [])
      .map(normalizeCollectionFolder)
      .filter(Boolean) as GameCollectionFolder[],
    hiddenDefaultCollectionIds: [...new Set((state.hiddenDefaultCollectionIds ?? []).map(id => cleanText(id, 160)).filter(Boolean))].slice(0, 20),
    saves: [...state.saves],
    gameEvents: [...(state.gameEvents ?? [])]
      .sort((a, b) => compareTime(a.timestamp, b.timestamp))
      .slice(-MAX_GAME_PROJECTION_EVENTS),
    updatedAt: new Date().toISOString(),
  };
  // 超量時才去讀現在有幾筆
  if (next.installedGames.length > GAME_INSTALL_LIMIT && next.installedGames.length > loadGameState().installedGames.length) {
    throw new GameLimitError(installFullMessage);
  }
  if (next.collectionFolders.length > GAME_COLLECTION_LIMIT && next.collectionFolders.length > loadGameState().collectionFolders.length) {
    throw new GameLimitError(`分類已經滿 ${GAME_COLLECTION_LIMIT} 個，先刪掉一些再新增。`);
  }
  const raw = JSON.stringify(next);
  kvSet(GAME_STATE_KEY, raw);
  track(next, raw);
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(GAME_UPDATED_EVENT));
  return next;
}

export function getGameCatalog(): GameTemplate[] {
  return GAME_BUILTIN_TEMPLATES;
}

export function installGameTemplate(template: GameTemplate): GameInstallResult {
  const normalized = normalizeGameTemplate(template);
  const state = loadGameState();
  if (!normalized) return { ok: false, state, error: "遊戲包無效。" };
  const existing = state.installedGames.find(item => item.remoteTemplateId === normalized.id);
  if (existing) return { ok: false, state, installedGame: existing, error: "已經安裝過這個遊戲。" };
  if (state.installedGames.length >= GAME_INSTALL_LIMIT) return { ok: false, state, error: installFullMessage };
  const installedGame: GameInstalledItem = {
    localId: createId("installed_game"),
    remoteTemplateId: normalized.id,
    installedAt: new Date().toISOString(),
    templateSnapshot: normalized,
    roleAssignments: [],
    status: "installed",
    playCount: 0,
  };
  const next = saveGameState({
    ...state,
    installedGames: [installedGame, ...state.installedGames],
  });
  return { ok: true, state: next, installedGame };
}

export function saveGameHallProfile(input: { displayName: string; avatarUrl: string }): GameState {
  const state = loadGameState();
  return saveGameState({
    ...state,
    displayName: cleanText(input.displayName, 80) || "本機玩家",
    avatarUrl: cleanText(input.avatarUrl, 120000),
  });
}

export function saveLikedGameIds(likedGameIds: string[]): GameState {
  const state = loadGameState();
  return saveGameState({
    ...state,
    likedGameIds,
  });
}

export function saveGameCollectionFolders(collectionFolders: GameCollectionFolder[]): GameState {
  const state = loadGameState();
  return saveGameState({
    ...state,
    collectionFolders,
  });
}

// ── 本機測試遊戲 ─────────────────────────────────────
// 從草稿本地安裝、但不釋出到市場。與市場安裝的遊戲一樣走完整執行時
// （寫記憶、進回傳記錄），區別只是 localId 字首，用於在創作工坊單獨歸類。
export const GAME_LOCAL_TEST_PREFIX = "localtest_game_";

export function isLocalTestGameId(localId: string): boolean {
  return localId.startsWith(GAME_LOCAL_TEST_PREFIX);
}

/** 從草稿建立/更新一個本機測試遊戲（按 draftId 冪等，重複測試更新而非重複安裝）。 */
export function upsertLocalTestGame(
  draftId: string,
  template: GameTemplate,
): { ok: boolean; state: GameState; installedGame?: GameInstalledItem; error?: string } {
  const normalized = normalizeGameTemplate(template);
  const state = loadGameState();
  if (!normalized) return { ok: false, state, error: "遊戲包無效。" };
  // 讀回來會截到 160 字，這裡要用同一個寫法才找得到上次那款
  const localId = cleanText(`${GAME_LOCAL_TEST_PREFIX}${draftId}`, 160);
  const existing = state.installedGames.find(item => item.localId === localId);
  if (!existing && state.installedGames.length >= GAME_INSTALL_LIMIT) return { ok: false, state, error: installFullMessage };
  const slotIds = new Set(normalized.roleSlots.map(slot => slot.id));
  const installedGame: GameInstalledItem = existing
    ? {
        ...existing,
        remoteTemplateId: normalized.id,
        templateSnapshot: normalized,
        roleAssignments: existing.roleAssignments.filter(item => slotIds.has(item.slotId)),
      }
    : {
        localId,
        remoteTemplateId: normalized.id,
        installedAt: new Date().toISOString(),
        templateSnapshot: normalized,
        roleAssignments: [],
        status: "installed",
        playCount: 0,
      };
  const next = saveGameState({
    ...state,
    installedGames: [installedGame, ...state.installedGames.filter(item => item.localId !== localId)],
  });
  return { ok: true, state: next, installedGame };
}

export function deleteInstalledGame(localId: string): { ok: boolean; state: GameState; error?: string } {
  const state = loadGameState();
  const existing = state.installedGames.find(item => item.localId === localId);
  if (!existing) return { ok: false, state, error: "沒有找到本機遊戲。" };
  return {
    ok: true,
    state: saveGameState({
      ...state,
      installedGames: state.installedGames.filter(item => item.localId !== localId),
      collectionFolders: state.collectionFolders.map(folder => ({
        ...folder,
        gameIds: folder.gameIds.filter(id => id !== existing.remoteTemplateId),
        updatedAt: folder.gameIds.includes(existing.remoteTemplateId) ? new Date().toISOString() : folder.updatedAt,
      })),
      saves: state.saves.filter(item => item.localGameId !== localId),
      gameEvents: state.gameEvents.filter(item => item.localGameId !== localId),
    }),
  };
}

export function saveGameRoleAssignments(localId: string, roleAssignments: GameRoleAssignment[]): GameState {
  const state = loadGameState();
  return saveGameState({
    ...state,
    installedGames: state.installedGames.map(item => item.localId === localId
      ? { ...item, roleAssignments }
      : item),
  });
}

/** 記住她允許了這個工坊遊戲哪些事，下次不再問 */
export function grantGameAbilities(localId: string, abilities: GameAbility[]): GameState {
  const state = loadGameState();
  return saveGameState({
    ...state,
    installedGames: state.installedGames.map(item => item.localId === localId
      ? { ...item, grantedAbilities: abilities }
      : item),
  });
}

export function markGamePlayed(localId: string): GameState {
  const state = loadGameState();
  const now = new Date().toISOString();
  return saveGameState({
    ...state,
    installedGames: state.installedGames.map(item => item.localId === localId
      ? { ...item, playCount: item.playCount + 1, lastPlayedAt: now }
      : item),
  });
}

export function loadGameSave(localId: string): unknown {
  return loadGameState().saves.find(item => item.localGameId === localId)?.data ?? null;
}

export function saveGameSave(localId: string, data: unknown): GameState {
  const state = loadGameState();
  // 遊戲移除後才送到的進度不寫回去
  if (!state.installedGames.some(item => item.localId === localId)) return state;
  const now = new Date().toISOString();
  const existing = state.saves.find(item => item.localGameId === localId);
  const save: GameSaveRecord = {
    id: existing?.id || createId("game_save"),
    localGameId: localId,
    updatedAt: now,
    data,
  };
  return saveGameState({
    ...state,
    saves: [save, ...state.saves.filter(item => item.localGameId !== localId)],
  });
}

export function recordGameProjectionEvent(input: {
  localGameId: string;
  remoteTemplateId: string;
  templateTitle: string;
  characterId: string;
  characterName: string;
  playerName: string;
  summary: string;
  timestamp?: string;
  eventId?: string;
}): { entry: GameProjectionEntry | null; state: GameState } {
  const state = loadGameState();
  const summary = cleanText(input.summary, Infinity);
  if (!summary) return { entry: null, state };
  const timestamp = input.timestamp || new Date().toISOString();
  const localGameId = cleanText(input.localGameId, 160);
  const remoteTemplateId = cleanText(input.remoteTemplateId, 160);
  const characterId = cleanText(input.characterId, 160);
  if (!localGameId || !remoteTemplateId || !characterId) return { entry: null, state };
  const entry: GameProjectionEntry = {
    id: cleanText(input.eventId, EVENT_ID_MAX) || createId("game_event"),
    localGameId,
    remoteTemplateId,
    templateTitle: cleanText(input.templateTitle, 80) || "未命名遊戲",
    characterId,
    characterName: cleanText(input.characterName, 80) || "角色",
    playerName: cleanText(input.playerName, 80) || "玩家",
    summary,
    timestamp,
  };
  const next = saveGameState({
    ...state,
    // 放在最後：同一時刻的記錄照寫入順序，滿額時丟掉的才是最早那筆
    gameEvents: [...(state.gameEvents ?? []).filter(item => item.id !== entry.id || item.localGameId !== localGameId || item.characterId !== characterId), entry],
  });
  return { entry: next.gameEvents.includes(entry) ? entry : null, state: next };
}

/** 舊資料裡不同遊戲、角色可能用同一個編號：帶 owner 指定是哪一筆，沒帶只刪第一筆 */
export function deleteGameProjectionEvent(
  eventId: string,
  owner?: Pick<GameProjectionEntry, "localGameId" | "characterId">,
): { ok: boolean; state: GameState; error?: string } {
  const state = loadGameState();
  const id = cleanText(eventId, EVENT_ID_MAX);
  if (!id) return { ok: false, state, error: "遊戲記錄 ID 無效。" };
  const existing = state.gameEvents.find(item => item.id === id
    && (!owner || (item.localGameId === owner.localGameId && item.characterId === owner.characterId)));
  if (!existing) return { ok: false, state, error: "沒有找到這條遊戲記錄。" };
  return {
    ok: true,
    state: saveGameState({
      ...state,
      gameEvents: state.gameEvents.filter(item => item !== existing),
    }),
  };
}

export function loadGameProjectionEntries(
  characterId: string,
  options?: { afterTimestamp?: string },
): GameProjectionEntry[] {
  const id = cleanText(characterId, 160);
  if (!id) return [];
  const entries = loadGameState().gameEvents
    .filter(entry => entry.characterId === id)
    .sort((a, b) => compareTime(a.timestamp, b.timestamp));
  if (!options?.afterTimestamp) return entries;
  return entries.filter(entry => compareTime(entry.timestamp, options.afterTimestamp!) > 0);
}

export function parseGameRoleSlots(text: string): GameRoleSlot[] {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeGameRoleSlot).filter(Boolean) as GameRoleSlot[];
  } catch {
    return [];
  }
}

export function createDefaultGameDraft(): GameTemplateDraft {
  return {
    title: "自訂遊戲",
    codeName: "✦",
    subtitle: "",
    synopsis: "",
    playNote: "寫給玩家看的玩法說明、推薦體驗方式和注意事項。",
    coverImage: "",
    tagsText: "互動",
    authorName: "匿名",
    roleSlotsText: "[]",
    pickerHtml: GAME_BUILTIN_TEMPLATES[0]?.pickerHtml || "",
    gameHtml: GAME_SINGLE_FILE_EXAMPLE_HTML,
    allowExternalControl: true,
  };
}

export function loadGameDrafts(): GameHallDraft[] {
  const raw = typeof window !== "undefined" ? kvGet(GAME_DRAFTS_KEY) : null;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map(item => {
      if (!item || typeof item !== "object") return null;
      const record = item as Record<string, unknown>;
      const draft = normalizeDraft(record.draft);
      const id = cleanText(record.id, 160);
      if (!id || !draft) return null;
      // 沒填標題的：清單和編輯器顯示同一個名字
      if (!cleanText((record.draft as Record<string, unknown>).title, 80)) draft.title = cleanText(record.title, 80) || draft.title;
      return {
        id,
        title: cleanText(record.title, 80) || draft.title || "未命名遊戲",
        draft,
        publishedTemplateId: cleanText(record.publishedTemplateId, 160) || undefined,
        hasUnpublishedChanges: record.hasUnpublishedChanges === true ? true : undefined,
        importedFrom: cleanText(record.importedFrom, 400) || undefined,
        createdAt: cleanText(record.createdAt, 80) || new Date().toISOString(),
        updatedAt: cleanText(record.updatedAt, 80) || new Date().toISOString(),
      } satisfies GameHallDraft;
    }).filter(Boolean) as GameHallDraft[];
  } catch {
    return [];
  }
}

export function saveGameDrafts(drafts: GameHallDraft[]): GameHallDraft[] {
  if (drafts.length > GAME_DRAFT_LIMIT && drafts.length > loadGameDrafts().length) {
    throw new GameLimitError(`草稿已經滿 ${GAME_DRAFT_LIMIT} 份，先刪掉一些再存。`);
  }
  kvSet(GAME_DRAFTS_KEY, JSON.stringify(drafts));
  return drafts;
}

export function deleteAllGameData(): void {
  kvRemove(GAME_STATE_KEY);
  kvRemove(GAME_DRAFTS_KEY);
  unsavedUserId = "";
}
