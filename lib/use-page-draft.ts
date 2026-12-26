"use client";

import { useCallback, useState } from "react";

/** 打到一半還沒送出的內容，只留在這次開啟期間（不寫進儲存） */
const drafts = new Map<string, unknown>();

export function readPageDraft<T extends string | unknown[]>(key: string, empty: T): T {
  return (drafts.get(key) as T | undefined) ?? empty;
}

export function writePageDraft<T extends string | unknown[]>(key: string, value: T): void {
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
