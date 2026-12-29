// 刪角色且勾了「一起刪除記憶」：他的漫卷章節、原文、語音、總結，和他專屬的場景、立繪一起刪，沒有備份。
// 一篇漫卷只屬於一個角色（session.characterId），素材用 characterId 分；空字串是所有角色共用，不動。
import { loadVnScenes, loadVnSprites, deleteVnCharacterAssets } from "./vn-asset-storage";
import { deleteVnSessionsOf, isVnHydrated, listVnSessionsOf } from "./vn-storage";

/** 確認視窗上寫的那一行；沒有東西可刪就是空的 */
export function describeVnDelete(characterId: string): string[] {
  if (!characterId) return [];
  // 還沒讀好：不知道有沒有，照樣講清楚會刪
  if (!isVnHydrated()) return typeof indexedDB === "undefined" ? [] : ["他的漫卷章節、總結和專屬素材"];
  const chapters = listVnSessionsOf(characterId).flatMap((session) => session.chapters);
  const summaries = chapters.filter((chapter) => chapter.summaryContent).length;
  const own = (asset: { characterId: string }) => asset.characterId === characterId;
  const scenes = loadVnScenes().filter(own).length, sprites = loadVnSprites().filter(own).length;
  if (!chapters.length && !scenes && !sprites) return [];
  return [`漫卷 ${chapters.length} 章（含 ${summaries} 份總結）、專屬場景 ${scenes} 個、立繪 ${sprites} 個`];
}

export async function purgeVnCharacter(characterId: string): Promise<void> {
  if (!characterId) return;
  try {
    // 沒有 IndexedDB 的環境本來就存不了漫卷
    if (typeof indexedDB !== "undefined") await deleteVnSessionsOf(characterId);
    await deleteVnCharacterAssets(characterId);
  } catch (error) {
    console.error("[VN] delete character data failed:", error);
    throw Object.assign(new Error("漫卷可能沒刪乾淨"), { name: "PurgeError" });
  }
}
