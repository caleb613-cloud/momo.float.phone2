// lib/gone.ts — 等模型的時候角色被刪了：結果丟掉，不寫入、不通知、不重建私聊、不自動重試。
// 每一條「生成完再寫入」的路，在寫入前問一次。只看現在的名單，不碰任何已經存好的資料。
import { loadCharacters } from "./character-storage";

export const CHARACTER_GONE_MESSAGE = "這個角色已經刪掉了，這次的結果沒有存";
export class CharacterGoneError extends Error {
  constructor() { super(CHARACTER_GONE_MESSAGE); this.name = "CharacterGoneError"; }
}
export const isCharacterGoneError = (error: unknown): boolean => error instanceof Error && error.name === "CharacterGoneError";

/** 正在刪：名單要等清完才拿掉，這段時間也算不在 */
const deleting = new Set<string>();
/** 這次打開 App 之後刪掉的：名單整個空了也認得出來 */
const deleted = new Set<string>();

export function markCharacterDeleting(characterId: string): void { deleting.add(characterId); }
/** 沒刪成：照常 */
export function unmarkCharacterDeleting(characterId: string): void { deleting.delete(characterId); }
/** 其他資料清好了，接著畫面會把他從名單拿掉。之後又還原回來的，看名單就知道他在。 */
export function markCharacterDeleted(characterId: string): void {
  deleted.add(characterId);
  setTimeout(() => deleting.delete(characterId), 0);
}

export function isCharacterGone(characterId: string): boolean {
  if (!characterId) return false;
  if (deleting.has(characterId)) return true;
  const characters = loadCharacters();
  if (characters.some(character => character.id === characterId)) return false;
  // 名單是空的可能只是還沒讀進來：這次沒刪過他就不當成不在
  return characters.length > 0 || deleted.has(characterId);
}

/** 生成完、寫入前：不在就丟錯，後面都不做 */
export function assertCharacterHere(characterId: string): void {
  if (isCharacterGone(characterId)) throw new CharacterGoneError();
}
