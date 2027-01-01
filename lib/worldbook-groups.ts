// lib/worldbook-groups.ts
// 世界書的外層分組與整書／整組開關。三層開關各自獨立保存：
//   整組（WorldBookGroup.enabled）→ 整本（WorldBookConfig.enabled）→ 單條（WorldBookEntry.disable）。
// 沒分組、沒設過開關的舊世界書照舊全部生效；分組被刪掉後書自動回到「未分組」，不刪任何書。
// 注入提示詞前用 filterActiveWorldBooks 過濾，單條開關照舊由各組裝處的 entry.disable 處理。

import { kvGet, kvSet } from "./kv-db";
import type { WorldBookConfig } from "./settings-types";

export type WorldBookGroup = {
    id: string;
    name: string;
    /** 整組開關；false＝組內所有書都不注入。 */
    enabled: boolean;
    createdAt: number;
    /** 清單上收起來；只管畫面 */
    collapsed?: boolean;
};

export const WORLD_BOOK_GROUPS_KEY = "ai_phone_worldbook_groups_v1";
export const WORLD_BOOK_GROUPS_CHANGED_EVENT = "worldbook-groups-changed";

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function sanitizeWorldBookGroups(raw: unknown): WorldBookGroup[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: WorldBookGroup[] = [];
    for (const item of raw) {
        if (!isRec(item) || typeof item.id !== "string" || !item.id || seen.has(item.id)) continue;
        seen.add(item.id);
        out.push({
            id: item.id,
            name: typeof item.name === "string" && item.name.trim() ? item.name.trim().slice(0, 40) : "未命名分組",
            enabled: item.enabled !== false,
            createdAt: typeof item.createdAt === "number" ? item.createdAt : 0,
            ...(item.collapsed === true ? { collapsed: true } : {}),
        });
    }
    return out;
}

// 依原始字串快取，熱路徑每次回覆只做一次字串比對。
let cacheRaw: string | null | undefined;
let cacheGroups: WorldBookGroup[] = [];

export function loadWorldBookGroups(): WorldBookGroup[] {
    const raw = kvGet(WORLD_BOOK_GROUPS_KEY);
    if (raw !== cacheRaw) {
        cacheRaw = raw;
        try { cacheGroups = raw ? sanitizeWorldBookGroups(JSON.parse(raw)) : []; }
        catch { cacheGroups = []; }
    }
    return cacheGroups;
}

export function saveWorldBookGroups(groups: WorldBookGroup[]): void {
    const clean = sanitizeWorldBookGroups(groups);
    kvSet(WORLD_BOOK_GROUPS_KEY, JSON.stringify(clean));
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
        window.dispatchEvent(new CustomEvent(WORLD_BOOK_GROUPS_CHANGED_EVENT));
    }
}

const UNGROUPED_CLOSED_KEY = "ai_phone_worldbook_ungrouped_closed_v1";
/** 「未分組」那一塊有沒有收起來 */
export const isUngroupedClosed = (): boolean => kvGet(UNGROUPED_CLOSED_KEY) === "1";
export const setUngroupedClosed = (closed: boolean): void => kvSet(UNGROUPED_CLOSED_KEY, closed ? "1" : "0");

export function createWorldBookGroup(name: string): WorldBookGroup {
    return {
        id: `wbg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: name.trim().slice(0, 40) || "未命名分組",
        enabled: true,
        createdAt: Date.now(),
    };
}

/** 書所屬的分組；分組不存在（被刪、匯入自別台）就當未分組。 */
export function groupOfBook(book: Pick<WorldBookConfig, "groupId">, groups: WorldBookGroup[]): WorldBookGroup | undefined {
    return book.groupId ? groups.find(group => group.id === book.groupId) : undefined;
}

/** 把勾好的書移到一組（不給 groupId＝未分組）。只改分組，已經在那組的不動；沒有要改的就回傳原陣列。 */
export function moveBooksToGroup(books: WorldBookConfig[], ids: ReadonlySet<string>, groupId: string | undefined, groups: WorldBookGroup[] = loadWorldBookGroups()): WorldBookConfig[] {
    const moving = (book: WorldBookConfig) => ids.has(book.id) && groupOfBook(book, groups)?.id !== groupId;
    if (!books.some(moving)) return books;
    return books.map(book => {
        if (!moving(book)) return book;
        const { groupId: _old, ...rest } = book;
        void _old;
        return { ...rest, ...(groupId ? { groupId } : {}), updatedAt: Date.now() };
    });
}

export function isWorldBookActive(book: Pick<WorldBookConfig, "enabled" | "groupId">, groups: WorldBookGroup[]): boolean {
    if (book.enabled === false) return false;
    const group = groupOfBook(book, groups);
    return !group || group.enabled !== false;
}

const isHidden = (entry: { hiddenFromChar?: boolean }): boolean => entry.hiddenFromChar === true;

/**
 * 拿掉「他還不知道」的條目；那本書沒有別條可用時整本拿掉，書名也不留下來當提示。
 * 每個把世界書送給模型的地方都要先經過 filterActiveWorldBooks（或這裡），漏一個就是洩漏。
 */
export function withoutHiddenEntries<T extends { entries?: WorldBookConfig["entries"] }>(books: T[]): T[] {
    if (!books.some(book => book.entries?.some(isHidden))) return books;
    return books.flatMap(book => {
        if (!book.entries?.some(isHidden)) return [book];
        const entries = book.entries.filter(entry => !isHidden(entry));
        return entries.some(entry => !entry.disable) ? [{ ...book, entries }] : [];
    });
}

/** 哪些條目是「他還不知道」：存檔前後不一樣，雲端先備好的提示詞就要重做 */
export const hiddenEntriesKey = (books: readonly WorldBookConfig[]): string =>
    books.flatMap(book => (book.entries ?? []).filter(isHidden).map(entry => `${book.id}:${entry.uid}`)).join("|");
export const HIDDEN_ENTRIES_CHANGED_EVENT = "worldbook-hidden-entries-changed";

/** 送給模型前一律先過這裡：拿掉整本關閉、所在分組關閉的書，和「他還不知道」的條目。沒有要拿的就回傳原陣列，不多配置。 */
/** 每個人都綁了的那幾本 */
export function sharedBooks<T extends { id: string }>(perPerson: readonly (readonly T[])[]): T[] {
    const [first = [], ...rest] = perPerson;
    return first.filter(book => rest.every(books => books.some(item => item.id === book.id)));
}

export function filterActiveWorldBooks<T extends Pick<WorldBookConfig, "enabled" | "groupId"> & { entries?: WorldBookConfig["entries"] }>(
    books: T[],
    groups: WorldBookGroup[] = loadWorldBookGroups(),
): T[] {
    if (!books || books.length === 0) return books;
    const anyOff = books.some(book => !isWorldBookActive(book, groups));
    return withoutHiddenEntries(anyOff ? books.filter(book => isWorldBookActive(book, groups)) : books);
}
