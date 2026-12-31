// 照片送給模型前縮多小。純計算，畫圖在 chat-engine。
import type { ChatMessage } from "./chat-storage";

/** 舊照片、貼圖、視訊畫面、影片截圖：照舊小張 */
export const VISION_SMALL_SIDE = 512;
/** 她這一輪剛傳的：1536 是手機截圖小字看得清楚、Claude 又不會再縮一次的大小；整包太大才往下退 */
export const VISION_LARGE_SIDES = [1536, 1152, 896, 640] as const;
/** 一次最多傳幾張照片 */
export const MAX_PHOTOS_PER_SEND = 9;
/** 長截圖切開後，整輪加起來最多幾張圖 */
export const MAX_ROUND_IMAGES = 20;
/** 整輪圖片轉成文字後的上限。官方收得最少的是 20MB，留位子給對話和舊照片 */
export const MAX_ROUND_IMAGE_CHARS = 14 * 1024 * 1024;

const TALL = 2.4;
const OVERLAP = 0.04;

export type VisionPiece = { y: number; h: number; outW: number; outH: number };

/** 一張照片要畫成幾塊、各多大。長截圖由上到下切開，每塊跟上一塊重疊一點，字不會剛好被切成兩半看不到 */
export function planVisionPieces(width: number, height: number, side: number, maxPieces: number): VisionPiece[] {
    const whole = (): VisionPiece[] => {
        const scale = Math.min(1, side / Math.max(width, height));
        return [{ y: 0, h: height, outW: Math.max(1, Math.round(width * scale)), outH: Math.max(1, Math.round(height * scale)) }];
    };
    if (height / width <= TALL || height <= side || maxPieces < 2) return whole();
    // 每塊大約是一個手機畫面的比例
    const pieceH = Math.min(height, width * 2.1);
    const step = pieceH * (1 - OVERLAP);
    const count = Math.min(maxPieces, Math.ceil((height - pieceH) / step) + 1);
    // 塊數不夠用時，每塊拉高一點，還是從頭蓋到尾
    const h = count === 1 ? height : height / (1 + (count - 1) * (1 - OVERLAP));
    const scale = Math.min(1, side / Math.max(width, h));
    return Array.from({ length: count }, (_, i) => ({
        y: Math.min(height - h, i * h * (1 - OVERLAP)), h,
        outW: Math.max(1, Math.round(width * scale)), outH: Math.max(1, Math.round(h * scale)),
    }));
}

/** 她這一輪剛傳、他還沒回過的照片（舊到新）。貼圖、視訊畫面、一起看的截圖不算 */
export function latestPhotoRound(history: readonly ChatMessage[]): ChatMessage[] {
    const out: ChatMessage[] = [];
    for (let i = history.length - 1; i >= 0; i -= 1) {
        const msg = history[i];
        if (msg.role === "assistant") break;
        if (msg.role !== "user" || msg.mediaType !== "image" || !msg.mediaUrl || msg.isRetracted) continue;
        if (msg.id.startsWith("video-frame-") || msg.mediaData?.label === "影片截圖") continue;
        out.unshift(msg);
    }
    return out.slice(-MAX_ROUND_IMAGES);
}

/** 從大到小試，整輪裝得下就用；最小一級還是太大，就用最小的 */
export async function fitVisionRound<T extends { size: number }>(render: (side: number, piecesEach: number) => Promise<T[]>, photos: number, maxImages = MAX_ROUND_IMAGES, budget = MAX_ROUND_IMAGE_CHARS): Promise<T[]> {
    const each = Math.max(1, Math.floor(Math.min(maxImages, MAX_ROUND_IMAGES) / Math.max(1, photos)));
    let out: T[] = [];
    for (const side of VISION_LARGE_SIDES) {
        out = await render(side, each);
        if (out.reduce((sum, item) => sum + item.size, 0) <= budget) break;
    }
    return out;
}
