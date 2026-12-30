// lib/music-queue.ts — 從畫面上的歌曲清單組出播放佇列
import type { MusicTrack } from "./music-storage";

export const QUEUE_MAX_SIZE = 200;

// ── 點了哪一首 ──
// 找播放網址、讀檔案要等：等的時候又點了別首、按停止或關掉浮窗，前一次回來就不播，照最後一次的。
let playTurn = 0;
/** 開始一次播放（或停止）：之前還沒播出來的都不算了 */
export const takePlayTurn = (): number => (playTurn += 1);
/** 播完自動接下一首：不搶她剛點、還在載入的那首 */
export const currentPlayTurn = (): number => playTurn;
export const playTurnPassed = (turn: number): boolean => turn !== playTurn;

/** 以使用者當下看到的清單為佇列（順序不變、重複只留第一筆），點的那首用 track 這份資料。清單超過上限時，保證點的那首在裡面。 */
export function buildPlayQueue(list: MusicTrack[], track: MusicTrack, max = QUEUE_MAX_SIZE): MusicTrack[] {
    const seen = new Set<string>();
    const queue: MusicTrack[] = [];
    for (const item of list) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        queue.push(item.id === track.id ? track : item);
    }
    if (!seen.has(track.id)) queue.unshift(track);
    if (queue.length <= max) return queue;
    const start = Math.min(queue.findIndex(item => item.id === track.id), queue.length - max);
    return queue.slice(start, start + max);
}
