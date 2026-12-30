// lib/settings-db.ts
// IndexedDB persistence for presets, world books, and regex configs.
// Same pattern as chat-db.ts: in-memory cache + async fire-and-forget writes.

import Dexie from "dexie";
import { DurableTable, readWithReopen } from "./durable-table";
import type { PresetConfig, WorldBookConfig, RegexConfig } from "./settings-types";

// ── Database Schema ──────────────────────────────

class SettingsDatabase extends Dexie {
    presets!: Dexie.Table<PresetConfig, string>;
    worldBooks!: Dexie.Table<WorldBookConfig, string>;
    regexes!: Dexie.Table<RegexConfig, string>;

    constructor() {
        super("AiPhoneSettingsDB");
        this.version(1).stores({
            presets: "id",
            worldBooks: "id",
            regexes: "id",
        });
    }
}

const settingsDb = new SettingsDatabase();

const presetWrites = new DurableTable<PresetConfig>(settingsDb, settingsDb.presets, item => item.id);
const worldBookWrites = new DurableTable<WorldBookConfig>(settingsDb, settingsDb.worldBooks, item => item.id);
const regexWrites = new DurableTable<RegexConfig>(settingsDb, settingsDb.regexes, item => item.id);

// ── localStorage keys (for migration) ──

const LS_PRESETS_KEY = "ai_phone_presets_v1";
const LS_WORLDBOOKS_KEY = "ai_phone_worldbooks_v1";
const LS_REGEXES_KEY = "ai_phone_regexes_v1";
const LS_MIGRATED_FLAG = "ai_phone_settings_idb_migrated_v1";
/** 以前標成搬完、其實只搬到一半的，用這個再檢查一次 */
const LS_RECHECKED_FLAG = "float_settings_idb_rechecked_v1";

// ── In-memory caches ──

let _presets: PresetConfig[] | null = null;
let _worldBooks: WorldBookConfig[] | null = null;
let _regexes: RegexConfig[] | null = null;
let _hydrated = false;
let _presetsWriteQueue: Promise<void> = Promise.resolve();

/** 舊的那份讀得懂就回清單；壞掉、或不是清單的回 null，原文留在原處不動 */
function readLegacy<T extends { id: string }>(key: string): T[] | null {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return [];
    try {
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed) && parsed.every(item => item && typeof item === "object" && typeof (item as T).id === "string") ? parsed as T[] : null;
    } catch {
        return null;
    }
}

function readAll(): Promise<{ presets: PresetConfig[]; worldBooks: WorldBookConfig[]; regexes: RegexConfig[] }> {
    return readWithReopen(settingsDb, async () => {
        const [presets, worldBooks, regexes] = await Promise.all([
            settingsDb.presets.toArray(),
            settingsDb.worldBooks.toArray(),
            settingsDb.regexes.toArray(),
        ]);
        return { presets, worldBooks, regexes };
    });
}

// ── Hydration (must be called once at startup) ──

// 讀不出來就保持「還沒讀好」並丟錯，讓入口擋下來重試。
// 以前會當成「一個都沒有」繼續：下一次存預設或世界書是整批替換，等於把原有的全部清掉。
export async function hydrateSettingsDb(): Promise<void> {
    if (_hydrated || typeof window === "undefined") return;
    const loaded = await readAll();

    // 以前從 localStorage 搬過來時可能只搬到一半（空間滿了）：還沒搬完的那幾種接著搬，已經在新庫裡的不動
    const migrated = Boolean(window.localStorage.getItem(LS_MIGRATED_FLAG));
    if (!migrated || !window.localStorage.getItem(LS_RECHECKED_FLAG)) {
        const presets = await moveLegacy(LS_PRESETS_KEY, settingsDb.presets, loaded.presets, migrated);
        const worldBooks = await moveLegacy(LS_WORLDBOOKS_KEY, settingsDb.worldBooks, loaded.worldBooks, migrated);
        const regexes = await moveLegacy(LS_REGEXES_KEY, settingsDb.regexes, loaded.regexes, migrated);
        loaded.presets = presets.items;
        loaded.worldBooks = worldBooks.items;
        loaded.regexes = regexes.items;
        // 有一種沒搬成就先不標，下次打開再搬；標記寫不進去也只是下次再檢查一遍
        if (presets.done && worldBooks.done && regexes.done) {
            try { window.localStorage.setItem(LS_MIGRATED_FLAG, "1"); window.localStorage.setItem(LS_RECHECKED_FLAG, "1"); } catch { /* 下次再標 */ }
        }
    }

    // 還沒讀好時就先寫的那幾筆是新的，疊在讀出來的上面
    _presets = overlay(loaded.presets, _presets);
    _worldBooks = overlay(loaded.worldBooks, _worldBooks);
    _regexes = overlay(loaded.regexes, _regexes);
    remember(knownPresets, _presets);
    remember(knownWorldBooks, _worldBooks);
    remember(knownRegexes, _regexes);
    _hydrated = true;
    console.log(`[SettingsDB] Loaded: ${_presets.length} presets, ${_worldBooks.length} worldBooks, ${_regexes.length} regexes`);
}

/** 舊清單裡兩筆不一樣的東西用了同一個編號：第二筆起換新編號，不然搬進去只剩最後一筆 */
function splitSameIds<T extends { id: string }>(list: T[] | null): T[] | null {
    if (!list) return list;
    const used = new Set(list.map(item => item.id));
    const kept = new Map<string, string>();
    return list.flatMap(item => {
        const text = JSON.stringify(item);
        const first = kept.get(item.id);
        if (first === undefined) { kept.set(item.id, text); return [item]; }
        if (first === text) return [];
        let n = 2;
        while (used.has(`${item.id}_${n}`)) n += 1;
        used.add(`${item.id}_${n}`);
        return [{ ...item, id: `${item.id}_${n}` }];
    });
}

/**
 * 把舊的那一種搬進新庫。新庫裡有的不蓋；第一次搬（還沒標記過）才補漏掉的那幾筆。
 * 舊的那份確定都在新庫了才拿掉；讀不懂、或沒寫成的，原文留著。
 */
async function moveLegacy<T extends { id: string }>(key: string, table: Dexie.Table<T, string>, stored: T[], migrated: boolean): Promise<{ items: T[]; done: boolean }> {
    const old = splitSameIds(readLegacy<T>(key));
    if (!old || old.length === 0) return { items: stored, done: true };
    // 早就標成搬完、新庫裡也有東西：多半是她後來自己刪改過，不把舊的補回來
    if (migrated && stored.length > 0) return { items: stored, done: true };
    const have = new Set(stored.map(item => item.id));
    const missing = old.filter(item => !have.has(item.id));
    try {
        if (missing.length > 0) await table.bulkPut(missing);
    } catch (err) {
        console.error("[SettingsDB] Migration failed, will continue next time:", err);
        return { items: [...stored, ...missing], done: false };
    }
    window.localStorage.removeItem(key);
    return { items: [...stored, ...missing], done: true };
}

function overlay<T extends { id: string }>(stored: T[], early: T[] | null): T[] {
    if (!early || early.length === 0) return stored;
    const newer = new Map(early.map(item => [item.id, item]));
    return [...stored.map(item => newer.get(item.id) ?? item), ...early.filter(item => !stored.some(row => row.id === item.id))];
}

export function isSettingsHydrated(): boolean {
    return _hydrated;
}

// ── Sync reads from cache ──

export function readPresetsCache(): PresetConfig[] {
    return _presets ?? [];
}

export function readWorldBooksCache(): WorldBookConfig[] {
    return _worldBooks ?? [];
}

export function readRegexesCache(): RegexConfig[] {
    return _regexes ?? [];
}

// ── Writes: update cache + async persist ──

// 每一種上次存成什麼樣子（編號 → 內容）。存的時候只寫有變的、只刪這一頁真的拿掉的：
// 以前是整批換掉，兩個分頁各改各的，後存的會把另一頁新加的清掉、把刪掉的寫回來。
const knownPresets = new Map<string, string>();
const knownWorldBooks = new Map<string, string>();
const knownRegexes = new Map<string, string>();

function remember<T extends { id: string }>(known: Map<string, string>, items: T[]): void {
    known.clear();
    for (const item of items) known.set(item.id, JSON.stringify(item));
}

function saveChanges<T extends { id: string }>(writes: DurableTable<T>, known: Map<string, string>, items: T[]): Promise<void> {
    const kept = new Set(items.map(item => item.id));
    const removed = [...known.keys()].filter(id => !kept.has(id));
    const changed = items.filter(item => known.get(item.id) !== JSON.stringify(item));
    remember(known, items);
    return writes.change(changed, removed);
}

function persistPresetsSnapshot(presets: PresetConfig[]): Promise<void> {
    return saveChanges(presetWrites, knownPresets, presets);
}

function enqueuePresetsPersist(presets: PresetConfig[], warnInQueue: boolean): Promise<void> {
    const task = _presetsWriteQueue.then(() => persistPresetsSnapshot(presets));
    _presetsWriteQueue = task.catch(err => {
        if (warnInQueue) console.warn("[SettingsDB] save presets failed:", err);
    });
    return task;
}

export function writePresetsCache(presets: PresetConfig[]): void {
    _presets = presets;
    if (!_hydrated && typeof window !== "undefined") {
        console.warn("[SettingsDB] writePresetsCache before hydration; using additive write to avoid replacing existing presets.");
        presetWrites.putMany(presets).catch(err => console.warn("[SettingsDB] additive save presets failed:", err));
        return;
    }
    void enqueuePresetsPersist(presets, true);
}

export async function writePresetsCacheAsync(presets: PresetConfig[]): Promise<void> {
    _presets = presets;
    if (!_hydrated && typeof window !== "undefined") {
        console.warn("[SettingsDB] writePresetsCacheAsync before hydration; using additive write to avoid replacing existing presets.");
        await presetWrites.putMany(presets);
        return;
    }
    try {
        await enqueuePresetsPersist(presets, false);
    } catch (err) {
        console.warn("[SettingsDB] save presets failed:", err);
        throw err;
    }
}

export function writeWorldBooksCache(books: WorldBookConfig[]): void {
    _worldBooks = books;
    if (!_hydrated && typeof window !== "undefined") {
        console.warn("[SettingsDB] writeWorldBooksCache before hydration; using additive write to avoid replacing existing worldBooks.");
        worldBookWrites.putMany(books).catch(err => console.warn("[SettingsDB] additive save worldBooks failed:", err));
        return;
    }
    saveChanges(worldBookWrites, knownWorldBooks, books).catch(err => console.warn("[SettingsDB] save worldBooks failed:", err));
}

export function writeRegexesCache(regexes: RegexConfig[]): void {
    _regexes = regexes;
    if (!_hydrated && typeof window !== "undefined") {
        console.warn("[SettingsDB] writeRegexesCache before hydration; using additive write to avoid replacing existing regexes.");
        regexWrites.putMany(regexes).catch(err => console.warn("[SettingsDB] additive save regexes failed:", err));
        return;
    }
    saveChanges(regexWrites, knownRegexes, regexes).catch(err => console.warn("[SettingsDB] save regexes failed:", err));
}
