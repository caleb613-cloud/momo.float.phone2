// lib/call-rows.ts — 聊天室的通話膠囊：展開後每一則畫什麼、哪些落單的愛心放到膠囊旁邊
type Row = { id: string; role: string; content: string; createdAt: string; mediaType?: string; isRetracted?: boolean; statusPanel?: string; innerMonologue?: string };

/** 沒有字也沒有媒體的不畫泡泡；有內心獨白的只留愛心 */
export function callLineKind(msg: Row, hidden: boolean, visibleText: string): "bubble" | "heart" | "none" {
  if (hidden) return "none";
  if (visibleText.trim() || msg.mediaType) return "bubble";
  return msg.role !== "user" && (msg.innerMonologue || msg.statusPanel) ? "heart" : "none";
}

/** 同一輪：撥電話是那次回覆做完馬上撥的 */
const SAME_ROUND_MS = 3 * 60_000;

/** 那一輪只有打電話、沒有文字：愛心放到緊接著那通的膠囊旁邊。她撥的、隔很久的、中間有別的訊息的留在原位 */
export function heartsBesideCalls<T extends Row>(rows: readonly T[], calls: ReadonlyArray<{ startId: string; startIdx: number }>, isLoneHeart: (row: T) => boolean, isHidden: (row: T) => boolean): Map<string, T[]> {
  const beside = new Map<string, T[]>();
  for (const { startId, startIdx } of calls) {
    const start = rows[startIdx];
    if (start.role !== "assistant") continue;
    const hearts: T[] = [];
    for (let i = startIdx - 1; i >= 0; i -= 1) {
      const row = rows[i];
      if (isHidden(row)) continue;
      if (row.isRetracted || !isLoneHeart(row) || !(Date.parse(start.createdAt) - Date.parse(row.createdAt) <= SAME_ROUND_MS)) break;
      hearts.unshift(row);
    }
    if (hearts.length) beside.set(startId, hearts);
  }
  return beside;
}

type Media = Row & { mediaUrl?: string; mediaData?: { stickerUrl?: string; label?: string; fileType?: string; videoCover?: string } };
/** 這則真的有圖可看（貼圖、照片、影片）：通話裡跟聊天室一樣畫出來；沒有的才寫「[表情]」這類字。knownSticker：這個名字找得到圖 */
export function hasOwnPicture(msg: Media, knownSticker: (label: string) => boolean): boolean {
  const data = msg.mediaData;
  if (msg.mediaType === "sticker") return Boolean(data?.stickerUrl || (data?.label && knownSticker(data.label)));
  if (msg.mediaType === "image") return Boolean(msg.mediaUrl);
  return msg.mediaType === "media_file" && Boolean(data?.videoCover || (msg.mediaUrl && (data?.fileType === "image" || data?.fileType === "video")));
}
