import Dexie from "dexie";
import { DurableTable, readWithReopen } from "./durable-table";
import { CHECKPHONE_APP_SPECS, type CheckPhoneAppId, type CheckPhoneManifest, type CheckPhoneSnapshot } from "./checkphone-config";
import { isCharacterGone } from "./gone";
import { kvGet, kvKeysWithPrefix, kvRemove, kvSet, registerDynamicPrefix } from "./kv-db";
import { formatPromptTimestamp } from "./prompt-time";
import { compareTime } from "./time-order";

type CheckPhoneManifestRow = CheckPhoneManifest;
type CheckPhoneSnapshotRow = CheckPhoneSnapshot;
export type CheckPhoneProjectionEntry = {
  id: string;
  appId: CheckPhoneAppId;
  timestamp: string;
  content: string;
};

const CHECKPHONE_EVENT_PREFIX = "ai_phone_checkphone_events_";
const CHECKPHONE_UNREAD_PREFIX = "ai_phone_checkphone_unread_";
/** 小紅書哪幾串看過了：後面接角色編號和那份內容的時間 */
export const XHS_READ_THREADS_STORAGE_PREFIX = "checkphone:xiaohongshu:readThreads";
const MAX_CHECKPHONE_EVENTS_PER_CHARACTER = 120;

registerDynamicPrefix(CHECKPHONE_EVENT_PREFIX);
registerDynamicPrefix(CHECKPHONE_UNREAD_PREFIX);

class CheckPhoneDatabase extends Dexie {
  manifests!: Dexie.Table<CheckPhoneManifestRow, string>;
  snapshots!: Dexie.Table<CheckPhoneSnapshotRow, string>;

  constructor() {
    super("AiPhoneCheckPhoneDB");
    this.version(1).stores({
      manifests: "characterId, updatedAt",
    });
    this.version(2).stores({
      manifests: "characterId, updatedAt",
      snapshots: "id, characterId, appId, updatedAt, [characterId+appId]",
    });
  }
}

const db = new CheckPhoneDatabase();
const manifestWrites = new DurableTable<CheckPhoneManifestRow>(db, db.manifests, item => item.characterId);
const snapshotWrites = new DurableTable<CheckPhoneSnapshotRow>(db, db.snapshots, item => item.id);
const manifestCache = new Map<string, CheckPhoneManifest>();
const snapshotCache = new Map<string, CheckPhoneSnapshot>();
let hydrated = false;

// 讀資料庫要等；等的時候又存過或清過，晚到的舊資料不能蓋回來
const touched = new Map<string, number>();
let touchCount = 0;
const manifestMark = (characterId: string) => `manifest|${characterId}`;
const snapshotMark = (key: string) => `snapshot|${key}`;
const touch = (mark: string) => { touched.set(mark, ++touchCount); };
const touchedSince = (mark: string, from: number) => (touched.get(mark) ?? 0) > from;
/** 清了、資料庫還沒真的刪掉的：這段時間當成沒有 */
const clearing = new Set<string>();
/** 跟著角色一起刪掉的：還在路上的結果晚到也不再寫回來。之後還原回來的角色照常。 */
const erased = new Set<string>();
const isErased = (characterId: string) => erased.has(characterId) && isCharacterGone(characterId);

function projectionStorageKey(characterId: string): string {
  return `${CHECKPHONE_EVENT_PREFIX}${characterId}`;
}

function unreadStorageKey(characterId: string): string {
  return `${CHECKPHONE_UNREAD_PREFIX}${characterId}`;
}

export function loadCheckPhoneUnreadAppIds(characterId: string): CheckPhoneAppId[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(unreadStorageKey(characterId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((appId): appId is CheckPhoneAppId =>
      typeof appId === "string" && appId in CHECKPHONE_APP_SPECS
    ))];
  } catch {
    return [];
  }
}

export function saveCheckPhoneUnreadAppIds(characterId: string, appIds: CheckPhoneAppId[]): void {
  if (typeof window === "undefined" || isErased(characterId)) return;
  const normalized = [...new Set(appIds.filter((appId) => appId in CHECKPHONE_APP_SPECS))];
  if (normalized.length === 0) {
    kvRemove(unreadStorageKey(characterId));
    return;
  }
  kvSet(unreadStorageKey(characterId), JSON.stringify(normalized));
}

function cleanEventText(value: unknown, maxLength: number): string {
  const text = String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function loadProjectionEventsByKey(key: string): CheckPhoneProjectionEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is CheckPhoneProjectionEntry =>
        entry
        && typeof entry.id === "string"
        && typeof entry.appId === "string"
        && entry.appId in CHECKPHONE_APP_SPECS
        && typeof entry.timestamp === "string"
        && typeof entry.content === "string"
      )
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  } catch {
    return [];
  }
}

function saveProjectionEventsByKey(key: string, entries: CheckPhoneProjectionEntry[]): void {
  if (typeof window === "undefined") return;
  const compacted = [...entries]
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .slice(-MAX_CHECKPHONE_EVENTS_PER_CHARACTER);
  kvSet(key, JSON.stringify(compacted));
}

/** 同一個 App 在這段時間內重複打開或重新整理，只算一次偷看。 */
export const CHECKPHONE_PEEK_MERGE_MS = 30 * 60 * 1000;

/**
 * 記一筆「{{user}}偷看了某 App」：只在使用者真的打開那個 App 頁面時記，
 * 一次批次生成好幾個 App、還沒點開的不算。時間用打開的時間，不是內容生成的時間。
 */
export function recordCheckPhonePeek(characterIdRaw: string, appId: CheckPhoneAppId, at: Date = new Date()): boolean {
  // 編號照原樣當鍵：截短會讀不回來，還會跟別人撞在一起
  const characterId = characterIdRaw;
  if (!characterId.trim() || isErased(characterId)) return false;
  const spec = CHECKPHONE_APP_SPECS[appId];
  if (!spec) return false;

  const key = projectionStorageKey(characterId);
  const current = loadProjectionEventsByKey(key);
  const lastSameApp = current.filter(item => item.appId === appId).pop();
  if (lastSameApp && Math.abs(at.getTime() - (Date.parse(lastSameApp.timestamp) || 0)) < CHECKPHONE_PEEK_MERGE_MS) return false;

  const timestamp = at.toISOString();
  const formattedTime = formatPromptTimestamp(timestamp);
  const label = cleanEventText(spec.shortLabel || spec.label, 40) || appId;
  const entry: CheckPhoneProjectionEntry = {
    id: `checkphone_${appId}_${at.getTime()}`,
    appId,
    timestamp,
    content: `${formattedTime ? `[查手機 ${formattedTime}]` : "[查手機]"} {{user}}偷窺了{{char}}的手機的${label}APP。`,
  };
  saveProjectionEventsByKey(key, [...current.filter(item => item.id !== entry.id), entry]);
  return true;
}

// 使用者目前打開的查手機 App 頁面；只有正在看的那一頁生成或更新內容，才算偷看。
let viewingApp: { characterId: string; appId: CheckPhoneAppId } | null = null;

/** 查手機畫面打開／關閉某個 App 頁面時呼叫。打開時已經有內容就記一次偷看。 */
export async function setCheckPhoneViewingApp(characterId: string | null, appId: CheckPhoneAppId | null): Promise<void> {
  if (!characterId || !appId) {
    viewingApp = null;
    return;
  }
  const next = { characterId, appId };
  viewingApp = next;
  const snapshot = await loadPhoneSnapshot(characterId, appId);
  if (snapshot && viewingApp === next) recordCheckPhonePeek(characterId, appId);
}

export async function hydrateCheckPhoneStorage(): Promise<void> {
  if (hydrated || typeof window === "undefined") return;
  const from = touchCount;
  try {
    const [rows, snapshots] = await readWithReopen(db, () => Promise.all([
      db.manifests.toArray(),
      db.snapshots.toArray(),
    ]));
    hydrated = true;
    for (const row of rows) {
      const mark = manifestMark(row.characterId);
      if (!clearing.has(mark) && !touchedSince(mark, from)) manifestCache.set(row.characterId, row);
    }
    for (const row of snapshots) {
      const mark = snapshotMark(row.id);
      if (!clearing.has(mark) && !touchedSince(mark, from)) snapshotCache.set(row.id, row);
    }
  } catch (error) {
    console.warn("[CheckPhoneStorage] hydrate error:", error);
  }
}

export function readPhoneManifestCache(characterId: string): CheckPhoneManifest | null {
  return manifestCache.get(characterId) ?? null;
}

export async function loadPhoneManifest(characterId: string): Promise<CheckPhoneManifest | null> {
  const cached = manifestCache.get(characterId);
  if (cached) return cached;
  const mark = manifestMark(characterId);
  if (clearing.has(mark)) return null;
  const from = touchCount;
  try {
    const row = await readWithReopen(db, () => db.manifests.get(characterId));
    if (touchedSince(mark, from)) return manifestCache.get(characterId) ?? null;
    if (row) {
      manifestCache.set(characterId, row);
      return row;
    }
  } catch (error) {
    console.warn("[CheckPhoneStorage] load manifest error:", error);
  }
  return null;
}

export async function savePhoneManifest(manifest: CheckPhoneManifest): Promise<void> {
  if (isErased(manifest.characterId)) return;
  manifestCache.set(manifest.characterId, manifest);
  touch(manifestMark(manifest.characterId));
  clearing.delete(manifestMark(manifest.characterId));
  try {
    await manifestWrites.put(manifest);
  } catch (error) {
    console.warn("[CheckPhoneStorage] save manifest error:", error);
  }
}

export async function clearPhoneManifest(characterId: string): Promise<void> {
  const mark = manifestMark(characterId);
  manifestCache.delete(characterId);
  touch(mark);
  clearing.add(mark);
  try {
    await manifestWrites.deleteMany([characterId]);
    clearing.delete(mark);
  } catch (error) {
    console.warn("[CheckPhoneStorage] clear manifest error:", error);
  }
}

function snapshotKey(characterId: string, appId: CheckPhoneAppId): string {
  return `${characterId}:${appId}`;
}

export function readPhoneSnapshotCache<AppPayload = unknown>(
  characterId: string,
  appId: CheckPhoneAppId,
): CheckPhoneSnapshot<AppPayload> | null {
  return (snapshotCache.get(snapshotKey(characterId, appId)) as CheckPhoneSnapshot<AppPayload> | undefined) ?? null;
}

export async function loadPhoneSnapshot<AppPayload = unknown>(
  characterId: string,
  appId: CheckPhoneAppId,
): Promise<CheckPhoneSnapshot<AppPayload> | null> {
  const key = snapshotKey(characterId, appId);
  const cached = snapshotCache.get(key);
  if (cached) return cached as CheckPhoneSnapshot<AppPayload>;
  const mark = snapshotMark(key);
  if (clearing.has(mark)) return null;
  const from = touchCount;
  try {
    const row = await readWithReopen(db, () => db.snapshots.get(key));
    if (touchedSince(mark, from)) return readPhoneSnapshotCache<AppPayload>(characterId, appId);
    if (row) {
      snapshotCache.set(key, row);
      return row as CheckPhoneSnapshot<AppPayload>;
    }
  } catch (error) {
    console.warn("[CheckPhoneStorage] load snapshot error:", error);
  }
  return null;
}

export async function savePhoneSnapshot<AppPayload = unknown>(snapshot: CheckPhoneSnapshot<AppPayload>): Promise<void> {
  if (isErased(snapshot.characterId)) return;
  snapshotCache.set(snapshot.id, snapshot as CheckPhoneSnapshot);
  touch(snapshotMark(snapshot.id));
  clearing.delete(snapshotMark(snapshot.id));
  try {
    await snapshotWrites.put(snapshot as CheckPhoneSnapshot);
  } catch (error) {
    console.warn("[CheckPhoneStorage] save snapshot error:", error);
  }
  if (viewingApp && viewingApp.characterId === snapshot.characterId && viewingApp.appId === snapshot.appId) {
    recordCheckPhonePeek(snapshot.characterId, snapshot.appId);
  }
}

export async function clearPhoneSnapshot(characterId: string, appId: CheckPhoneAppId): Promise<void> {
  const key = snapshotKey(characterId, appId);
  const mark = snapshotMark(key);
  snapshotCache.delete(key);
  touch(mark);
  clearing.add(mark);
  try {
    await snapshotWrites.deleteMany([key]);
    clearing.delete(mark);
  } catch (error) {
    console.warn("[CheckPhoneStorage] clear snapshot error:", error);
  }
}

/** 清除某角色查手機（查崗）寫入短期記憶的全部記錄。 */
export function clearCheckPhoneProjectionEntries(characterId: string): void {
  if (typeof window === "undefined") return;
  kvRemove(projectionStorageKey(characterId));
}

/** 刪除某角色查手機記錄中的一條。 */
export function removeCheckPhoneProjectionEntry(characterId: string, entryId: string): void {
  if (typeof window === "undefined") return;
  const key = projectionStorageKey(characterId);
  const remaining = loadProjectionEventsByKey(key).filter(entry => entry.id !== entryId);
  if (remaining.length === 0) {
    kvRemove(key);
    return;
  }
  saveProjectionEventsByKey(key, remaining);
}

export function loadCheckPhoneProjectionEntries(
  characterId: string,
  options?: { afterTimestamp?: string },
): CheckPhoneProjectionEntry[] {
  const entries = loadProjectionEventsByKey(projectionStorageKey(characterId));
  if (!options?.afterTimestamp) return entries;
  return entries.filter(entry => compareTime(entry.timestamp, options.afterTimestamp!) > 0);
}

/** 沒刪成，而且沒有全部放回去 */
class PhoneDataNotRestoredError extends Error { name = "PhoneDataNotRestoredError"; }
export const isPhoneDataNotRestored = (error: unknown): boolean => error instanceof Error && error.name === "PhoneDataNotRestoredError";

/** 這一位存著的每一份。讀不到要丟錯，不能當成沒有。 */
async function readCharacterRows(characterId: string): Promise<{ manifest: CheckPhoneManifest | null; snapshots: CheckPhoneSnapshot[] }> {
  const [manifest, rows] = await readWithReopen(db, () => Promise.all([
    db.manifests.get(characterId),
    db.snapshots.where("characterId").equals(characterId).toArray(),
  ]));
  // 還沒寫進資料庫的以記憶體那份為準；清了還沒真的刪掉的當成沒有
  const snapshots = new Map(rows.filter(row => !clearing.has(snapshotMark(row.id))).map(row => [row.id, row]));
  for (const row of snapshotCache.values()) if (row.characterId === characterId) snapshots.set(row.id, row);
  return {
    manifest: manifestCache.get(characterId) ?? (clearing.has(manifestMark(characterId)) ? null : manifest ?? null),
    snapshots: [...snapshots.values()],
  };
}

function characterKvKeys(characterId: string): string[] {
  const read = `${XHS_READ_THREADS_STORAGE_PREFIX}:${characterId}:`;
  return [
    projectionStorageKey(characterId),
    unreadStorageKey(characterId),
    // 後面一定是時間；編號剛好開頭相同的別人不算
    ...kvKeysWithPrefix(read).filter(key => /^\d{4}-\d\d-\d\dT/.test(key.slice(read.length))),
  ];
}

export async function hasCheckPhoneData(characterId: string): Promise<boolean> {
  if (loadCheckPhoneProjectionEntries(characterId).length > 0) return true;
  const { manifest, snapshots } = await readCharacterRows(characterId);
  return Boolean(manifest) || snapshots.length > 0;
}

/**
 * 刪掉這一位查手機的全部內容。只刪成一部分就先放回去再丟錯。
 * 回傳的函式把內容照原樣放回去；沒有全部存回去就回 false。
 */
export async function eraseCheckPhoneData(characterId: string): Promise<() => Promise<boolean>> {
  const { manifest, snapshots } = await readCharacterRows(characterId);
  const kept = characterKvKeys(characterId).flatMap(key => {
    const value = kvGet(key);
    return value === null ? [] : [[key, value] as const];
  });
  const marks = [manifestMark(characterId), ...snapshots.map(row => snapshotMark(row.id))];
  const undo = async () => {
    erased.delete(characterId);
    for (const mark of marks) { clearing.delete(mark); touch(mark); }
    for (const [key, value] of kept) kvSet(key, value);
    if (manifest) manifestCache.set(characterId, manifest);
    for (const row of snapshots) snapshotCache.set(row.id, row);
    const saved = await Promise.allSettled([
      ...(manifest ? [manifestWrites.put(manifest)] : []),
      ...(snapshots.length ? [snapshotWrites.putMany(snapshots)] : []),
    ]);
    return saved.every(result => result.status === "fulfilled");
  };
  erased.add(characterId);
  for (const mark of marks) { clearing.add(mark); touch(mark); }
  manifestCache.delete(characterId);
  for (const row of snapshots) snapshotCache.delete(row.id);
  try {
    await snapshotWrites.deleteMany(snapshots.map(row => row.id));
    await manifestWrites.deleteMany([characterId]);
  } catch (error) {
    if (!(await undo())) throw new PhoneDataNotRestoredError("查手機內容沒有全部放回去", { cause: error });
    throw error;
  }
  for (const mark of marks) clearing.delete(mark);
  for (const [key] of kept) kvRemove(key);
  return undo;
}
