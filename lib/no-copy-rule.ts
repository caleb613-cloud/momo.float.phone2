// lib/no-copy-rule.ts — 近況裡帶著日記、朋友圈和聊天，角色在別的 App 寫新東西時不能拿來重抄一遍。
// 由組裝器統一加，自己改過預設的人也有；只給「寫一份新內容」的請求，每次一條。私聊、留言和回覆不加。

export const NO_COPY_RULE = "近況、日記、朋友圈、貼文和聊天只用來知道發生過什麼：禁止沿用它們的標題，禁止照抄，禁止換句話重寫同一段。";

/** 寫新內容的請求：日記、便籤、朋友圈貼文、小紅書貼文、查手機各頁 */
export function wantsNoCopy(tags: readonly string[]): boolean {
  const has = (...all: string[]) => all.every(tag => tags.includes(tag));
  return has("checkphone") || has("diary", "entries") || has("diary", "notewall") || has("moments", "post") || has("xiaohongshu", "activity");
}

/** 查手機備忘錄：出廠預設裡「內容應體現…」那一行的後面 */
export const LEGACY_NOTES_CONTENT_LINE = "- 內容應體現{{char}}近期生活、情緒、習慣、計劃、關係狀態和未說出口的小念頭";
export const NOTES_CONTENT_LINES = [
  "- 整體以真的手機備忘為主：要買的、要做的、時間地點、清單、隨手的想法，長短不一；看得出{{char}}近期的生活、習慣、計劃和關係狀態，抒發心情的最多一則",
  "- 同一件事日記已經寫過，備忘錄就不再寫感想，最多留一個實際要做的事",
].join("\n");
