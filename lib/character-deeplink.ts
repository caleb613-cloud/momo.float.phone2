// lib/character-deeplink.ts — 從角色頁跳到其他設定頁時，暫存「要開哪個角色」；目標頁掛載後讀一次就清掉。
export type CharacterDeepLinkTarget = "realworld" | "binding" | "worldbook";

const keyOf = (target: CharacterDeepLinkTarget) => `float-open-character-${target}`;

export function setCharacterDeepLink(target: CharacterDeepLinkTarget, characterId: string): void {
  try { sessionStorage.setItem(keyOf(target), characterId); } catch { /* 無痕或停用儲存時略過 */ }
}

export function consumeCharacterDeepLink(target: CharacterDeepLinkTarget): string | null {
  try {
    const id = sessionStorage.getItem(keyOf(target));
    if (id) sessionStorage.removeItem(keyOf(target));
    return id || null;
  } catch {
    return null;
  }
}

/** 「API 套用規則」裡的一個地方：角色、App、角色的某個 App；都沒寫就是全域 */
export type BindingPlaceLink = { characterId?: string; appId?: string };

const PLACE_KEY = "float-open-binding-place";

export function setBindingPlaceLink({ characterId, appId }: BindingPlaceLink): void {
  try { sessionStorage.setItem(PLACE_KEY, JSON.stringify({ characterId, appId })); } catch { /* 無痕或停用儲存時略過 */ }
}

export function consumeBindingPlaceLink(): BindingPlaceLink | null {
  try {
    const raw = sessionStorage.getItem(PLACE_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PLACE_KEY);
    return JSON.parse(raw) as BindingPlaceLink;
  } catch {
    return null;
  }
}
