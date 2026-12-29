"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 打到一半還沒送出的內容。平常只記在這次開啟期間；App 退到背景時存一份（跟聊天室的草稿同一種做法），
 * 被手機收掉或重新整理後，下次打開再放回來。回到畫面就把存的那份拿掉，送出過的字不會再跑回來。
 */
const drafts = new Map<string, unknown>();
/** 自己管輸入框的頁面（夢境、時光信）：退到背景那一刻才問它現在打了什麼 */
const live = new Map<string, () => string>();

export const PAGE_DRAFTS_KEY = "float_page_drafts_v1";
const MAX_AGE_MS = 7 * 24 * 60 * 60_000;
let loaded = false;

/** 上次退到背景時存的，放回來一次 */
function load(): void {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const saved = JSON.parse(window.localStorage.getItem(PAGE_DRAFTS_KEY) ?? "null") as { at?: number; items?: Record<string, unknown> } | null;
    if (saved?.items && Date.now() - Number(saved.at) < MAX_AGE_MS) {
      for (const [key, value] of Object.entries(saved.items)) {
        const fine = typeof value === "string" || (Array.isArray(value) && value.every(item => typeof item === "string"));
        if (fine && !drafts.has(key)) drafts.set(key, value);
      }
    }
    window.localStorage.removeItem(PAGE_DRAFTS_KEY); // 拿回來了；下次退到背景再存
  } catch { /* 讀不出來就當沒有 */ }
}

export function savePageDrafts(): void {
  load();
  const now = new Map(drafts);
  for (const [key, text] of live) {
    if (text().trim()) now.set(key, text());
    else now.delete(key);
  }
  try {
    if (now.size) window.localStorage.setItem(PAGE_DRAFTS_KEY, JSON.stringify({ at: Date.now(), items: Object.fromEntries(now) }));
    else window.localStorage.removeItem(PAGE_DRAFTS_KEY);
  } catch { /* 存不了就只留在畫面上 */ }
}

export function dropSavedPageDrafts(): void {
  load();
  try { window.localStorage.removeItem(PAGE_DRAFTS_KEY); } catch { /* 下次再刪 */ }
}

if (typeof window !== "undefined" && typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") savePageDrafts(); else dropSavedPageDrafts(); });
  window.addEventListener("pagehide", savePageDrafts);
}

/** 自己管輸入框的頁面用：退到背景時連這段一起存；key 空的不存 */
export function useDraftOnHide(key: string, text: string): void {
  const now = useRef(text);
  now.current = text;
  useEffect(() => {
    if (!key) return;
    const read = () => now.current;
    live.set(key, read);
    return () => { if (live.get(key) === read) live.delete(key); };
  }, [key]);
}

/** 拿出來就不再留著 */
export function takePageDraft(key: string): string {
  const text = readPageDraft<string>(key, "");
  drafts.delete(key);
  return text;
}

export function readPageDraft<T extends string | unknown[]>(key: string, empty: T): T {
  load();
  return (drafts.get(key) as T | undefined) ?? empty;
}

export function writePageDraft<T extends string | unknown[]>(key: string, value: T): void {
  load();
  if (value.length) drafts.set(key, value);
  else drafts.delete(key);
}

/** 跟 useState 一樣用；頁面關掉再打開、或 key 換成別的作品時，各自的內容還在。empty 要傳固定的值。 */
export function usePageDraft<T extends string | unknown[]>(key: string, empty: T): [T, (next: T | ((current: T) => T)) => void] {
  const [state, setState] = useState(() => ({ key, value: readPageDraft(key, empty) }));
  const value = state.key === key ? state.value : readPageDraft(key, empty);
  const setValue = useCallback((next: T | ((current: T) => T)) => {
    const resolved = typeof next === "function" ? next(readPageDraft(key, empty)) : next;
    writePageDraft(key, resolved);
    setState({ key, value: resolved });
  }, [key, empty]);
  return [value, setValue];
}
