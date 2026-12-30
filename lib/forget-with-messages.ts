// lib/forget-with-messages.ts — 刪聊天訊息時，要不要把「只從這幾則來的」自動記憶一起忘掉。
// 只看存好的來源編號，不猜、不問模型。她手寫、手改的，還有別的來源的，或說不清來源的，一律留著。
import { deleteWithBackup } from "./memory-delete-backup";
import { onlyFrom } from "./memory-revise";
import { boxesEmptiedBy, isBox } from "./memory-boxes";
import { deleteMemoryEntries, deleteMemoryEntry, loadMemoryEntriesByType, saveMemoryEntry } from "./memory-storage";
import type { MemoryEntry } from "./memory-types";

export type RelatedMemories = { characterId: string; entries: MemoryEntry[] };

/** 完全來自這幾則訊息的自動記憶（釘著的便利貼也在內），一位角色一組；沒有就空陣列 */
export async function memoriesOnlyFromMessages(characterIds: readonly string[], messageIds: readonly string[]): Promise<RelatedMemories[]> {
  if (!messageIds.length) return [];
  const ids = new Set(messageIds);
  const found = await Promise.all([...new Set(characterIds)].map(async characterId => ({
    characterId,
    entries: (await loadMemoryEntriesByType(characterId, "long_term")).filter(entry => !isBox(entry) && onlyFrom(entry, ids)),
  })));
  return found.filter(item => item.entries.length > 0);
}

/** 先備份再刪，記憶庫可以復原。照現在的記憶再對一次：確認視窗開著時改過的不刪。回傳刪了幾條。 */
export async function forgetWithMessages(characterIds: readonly string[], messageIds: readonly string[]): Promise<number> {
  let count = 0;
  for (const { characterId, entries } of await memoriesOnlyFromMessages(characterIds, messageIds)) {
    // 盒裡只有這幾條的，空盒一起收、一起備份
    const emptied = boxesEmptiedBy(new Set(entries.map(entry => entry.id)), await loadMemoryEntriesByType(characterId, "long_term"));
    await deleteWithBackup(characterId, [...entries, ...emptied], { remove: deleteMemoryEntry, removeAll: async list => { await deleteMemoryEntries(list); }, save: saveMemoryEntry });
    count += entries.length;
  }
  return count;
}
