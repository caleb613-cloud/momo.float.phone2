"use client";

import { useMemo, useSyncExternalStore } from "react";
import { characterViewSnapshot, subscribeCharacterView, visibleCharacters, type ViewApp } from "@/lib/character-view";

/** 角色顯示一改就重畫；回傳的字串只拿來當相依，內容不用看 */
export const useCharacterView = (): string => useSyncExternalStore(subscribeCharacterView, characterViewSnapshot, () => "");

/** 這個 App 的選單要列的人：照自訂順序、拿掉隱藏的。list 本身（全部的人）留著查名字和頭像 */
export function useVisibleCharacters<T extends { id: string }>(app: ViewApp, list: readonly T[]): T[] {
  const view = useCharacterView();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => visibleCharacters(app, list), [app, list, view]);
}
