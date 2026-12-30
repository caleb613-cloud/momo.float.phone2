"use client";

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { openIndexedDbAtLeast } from "./idb-open";

export type ReadingFontFamilyId = "system" | "song" | "serif" | "sans" | "custom";

export type ReadingWritingMode = "horizontal" | "vertical";

export type ReadingAppearance = {
    fontFamily: ReadingFontFamilyId;
    fontSize: number;
    textColor: string;
    lineHeight: number;
    /** 段落之間空多少（px）；沒調過就沒有這項，翻頁和捲動各照原本的 */
    paragraphGap?: number;
    /** 字離螢幕邊多遠（px）：左右；豎排連上下一起 */
    pageMargin: number;
    /** 橫排（預設）/ 豎排（vertical-rl，由右至左） */
    writingMode: ReadingWritingMode;
    customFontName?: string;
};

export const READING_FONT_OPTIONS: Array<{ id: ReadingFontFamilyId; label: string; cssValue: string }> = [
    { id: "system", label: "系統閱讀", cssValue: "var(--app-font-family)" },
    { id: "song", label: "宋體", cssValue: "\"Songti SC\", \"STSong\", \"Noto Serif SC\", serif" },
    { id: "serif", label: "襯線", cssValue: "\"Source Han Serif SC\", \"Noto Serif SC\", serif" },
    { id: "sans", label: "黑體", cssValue: "\"PingFang SC\", \"Hiragino Sans GB\", \"Noto Sans SC\", sans-serif" },
    { id: "custom", label: "自定義上傳", cssValue: "var(--app-font-family)" },
];

const APPEARANCE_STORAGE_KEY = "ai_phone_reading_appearance_v1";
registerKvMigration(APPEARANCE_STORAGE_KEY);
const BG_DB_NAME = "reading-appearance-assets";
const BG_STORE_NAME = "assets";
const BG_KEY = "shared-background";
const FONT_KEY = "custom-font";

export const DEFAULT_READING_APPEARANCE: ReadingAppearance = {
    fontFamily: "system",
    fontSize: 20,
    textColor: "#111111",
    lineHeight: 2.3,
    pageMargin: 16,
    writingMode: "horizontal",
};

export const READING_LAYOUT_RANGE = {
    fontSize: { min: 14, max: 28, step: 1 },
    lineHeight: { min: 1.4, max: 2.4, step: 0.1 },
    paragraphGap: { min: 0, max: 40, step: 2 },
    pageMargin: { min: 8, max: 44, step: 2 },
} as const;

/** 沒調過段距時畫面上的樣子：翻頁 20，連續捲動和豎排 14 */
export function shownParagraphGap(appearance: Pick<ReadingAppearance, "paragraphGap">, scrolling: boolean): number {
    return appearance.paragraphGap ?? (scrolling ? 14 : 20);
}

/** 文字顏色還是預設值＝使用者沒選過，跟著畫面深淺換；存檔分不出「剛好選了 #111111」，一樣當預設。 */
export function isDefaultReadingTextColor(textColor: string): boolean {
    return textColor.trim().toLowerCase() === DEFAULT_READING_APPEARANCE.textColor;
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

function canUseStorage(): boolean {
    return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function pxOr<T>(value: unknown, range: { min: number; max: number }, fallback: T): number | T {
    return typeof value === "number" && Number.isFinite(value) ? clamp(value, range.min, range.max) : fallback;
}

export function normalizeAppearance(raw: Partial<ReadingAppearance> | null | undefined): ReadingAppearance {
    const fontFamily = READING_FONT_OPTIONS.some((option) => option.id === raw?.fontFamily)
        ? raw!.fontFamily!
        : DEFAULT_READING_APPEARANCE.fontFamily;
    const fontSize = clamp(Number(raw?.fontSize ?? DEFAULT_READING_APPEARANCE.fontSize) || DEFAULT_READING_APPEARANCE.fontSize, 12, 30);
    const lineHeight = clamp(Number(raw?.lineHeight ?? DEFAULT_READING_APPEARANCE.lineHeight) || DEFAULT_READING_APPEARANCE.lineHeight, 1.2, 2.8);
    const textColor = typeof raw?.textColor === "string" && raw.textColor.trim()
        ? raw.textColor.trim()
        : DEFAULT_READING_APPEARANCE.textColor;
    const customFontName = typeof raw?.customFontName === "string" && raw.customFontName.trim()
        ? raw.customFontName.trim()
        : undefined;
    const writingMode: ReadingWritingMode = raw?.writingMode === "vertical" ? "vertical" : "horizontal";
    const paragraphGap = pxOr(raw?.paragraphGap, READING_LAYOUT_RANGE.paragraphGap, undefined);
    const pageMargin = pxOr(raw?.pageMargin, READING_LAYOUT_RANGE.pageMargin, DEFAULT_READING_APPEARANCE.pageMargin);

    return { fontFamily, fontSize, textColor, lineHeight, paragraphGap, pageMargin, writingMode, customFontName };
}

export function resolveReadingFontFamily(fontFamily: ReadingFontFamilyId, customFontFamily?: string): string {
    if (fontFamily === "custom" && customFontFamily) return customFontFamily;
    return READING_FONT_OPTIONS.find((option) => option.id === fontFamily)?.cssValue || READING_FONT_OPTIONS[0].cssValue;
}

export function loadReadingAppearance(): ReadingAppearance {
    if (!canUseStorage()) return DEFAULT_READING_APPEARANCE;
    try {
        const raw = kvGet(APPEARANCE_STORAGE_KEY);
        return normalizeAppearance(raw ? JSON.parse(raw) : null);
    } catch {
        return DEFAULT_READING_APPEARANCE;
    }
}

export function saveReadingAppearance(appearance: ReadingAppearance): ReadingAppearance {
    const normalized = normalizeAppearance(appearance);
    if (!canUseStorage()) return normalized;
    try {
        kvSet(APPEARANCE_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
        // Ignore quota or serialization failures and keep in-memory settings usable.
    }
    return normalized;
}

async function openBackgroundDb(): Promise<IDBDatabase> {
    // Open at >= 1: a backup restore may have bumped the stored version higher,
    // and opening at a fixed lower version would throw a VersionError.
    return openIndexedDbAtLeast(BG_DB_NAME, 1, (db) => {
        if (!db.objectStoreNames.contains(BG_STORE_NAME)) db.createObjectStore(BG_STORE_NAME);
    });
}

export async function saveReadingBackground(blob: Blob | null): Promise<void> {
    const db = await openBackgroundDb();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(BG_STORE_NAME, "readwrite");
        const store = tx.objectStore(BG_STORE_NAME);
        if (blob) store.put(blob, BG_KEY);
        else store.delete(BG_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error("寫入中止"));
    });
    db.close();
}

export async function loadReadingBackground(): Promise<Blob | null> {
    try {
        const db = await openBackgroundDb();
        const blob = await new Promise<Blob | null>((resolve, reject) => {
            const tx = db.transaction(BG_STORE_NAME, "readonly");
            const req = tx.objectStore(BG_STORE_NAME).get(BG_KEY);
            req.onsuccess = () => resolve((req.result as Blob) || null);
            req.onerror = () => reject(req.error);
        });
        db.close();
        return blob;
    } catch {
        return null;
    }
}

export async function saveReadingCustomFont(blob: Blob | null): Promise<void> {
    const db = await openBackgroundDb();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(BG_STORE_NAME, "readwrite");
        const store = tx.objectStore(BG_STORE_NAME);
        if (blob) store.put(blob, FONT_KEY);
        else store.delete(FONT_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error("寫入中止"));
    });
    db.close();
}

export async function loadReadingCustomFont(): Promise<Blob | null> {
    try {
        const db = await openBackgroundDb();
        const blob = await new Promise<Blob | null>((resolve, reject) => {
            const tx = db.transaction(BG_STORE_NAME, "readonly");
            const req = tx.objectStore(BG_STORE_NAME).get(FONT_KEY);
            req.onsuccess = () => resolve((req.result as Blob) || null);
            req.onerror = () => reject(req.error);
        });
        db.close();
        return blob;
    } catch {
        return null;
    }
}
