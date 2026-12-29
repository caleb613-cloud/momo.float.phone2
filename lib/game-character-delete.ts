// 刪角色：遊戲選角裡的他一律拿掉；遊玩記錄只有勾了「一起刪除記憶」才刪，沒有備份。存檔是各遊戲自己的內容，不動。
import { loadGameProjectionEntries, loadGameState, saveGameState } from "./game-storage";

/** 確認視窗上寫的那一行；沒有記錄就是空的 */
export function describeGameDelete(characterId: string): string[] {
  const count = loadGameProjectionEntries(characterId).length;
  return count ? [`遊玩記錄 ${count} 條`] : [];
}

export function purgeGameCharacter(characterId: string, withRecords: boolean): void {
  if (!characterId) return;
  try {
    const state = loadGameState();
    let changed = false;
    const installedGames = state.installedGames.map(game => {
      if (!game.roleAssignments.some(slot => slot.characterIds.includes(characterId))) return game;
      changed = true;
      return { ...game, roleAssignments: game.roleAssignments.map(slot => ({ ...slot, characterIds: slot.characterIds.filter(id => id !== characterId) })) };
    });
    const gameEvents = withRecords ? state.gameEvents.filter(event => event.characterId !== characterId) : state.gameEvents;
    if (changed || gameEvents.length !== state.gameEvents.length) saveGameState({ ...state, installedGames, gameEvents });
  } catch (error) {
    console.error("[Game] delete character data failed:", error);
    throw Object.assign(new Error("遊戲裡的資料可能沒清乾淨"), { name: "PurgeError" });
  }
}
