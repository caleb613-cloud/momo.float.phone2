// lib/character-phone-data.ts — 一位角色的查手機資料：查手機的內容和查看紀錄、遞手機紀錄和分享授權。
// 刪角色勾了「一起刪除記憶」時一起刪；這些不進記憶備份，刪了救不回來。
import { eraseCheckPhoneData, hasCheckPhoneData } from "./checkphone-storage";
import { erasePeekData, loadPeekHistory } from "./peek-phone";

/** 有沒有看得到的內容；讀不到就丟錯 */
export async function hasCharacterPhoneData(characterId: string): Promise<boolean> {
  return loadPeekHistory(characterId).length > 0 || await hasCheckPhoneData(characterId);
}

export type ErasedPhoneData = {
  /** 原本有沒有內容 */
  had: boolean;
  /** 後面的步驟失敗時照原樣放回去；沒有全部存回去就回 false */
  undo: () => Promise<boolean>;
};

/** 只刪這一位的。刪到一半失敗就放回去再丟錯。 */
export async function eraseCharacterPhoneData(characterId: string): Promise<ErasedPhoneData> {
  const had = await hasCharacterPhoneData(characterId);
  const undoPhone = await eraseCheckPhoneData(characterId);
  const undoPeek = erasePeekData(characterId);
  return { had, undo: async () => { undoPeek(); return undoPhone(); } };
}
