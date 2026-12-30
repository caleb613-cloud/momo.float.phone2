// 傳影片給他：在手機裡抽畫面、做封面。只用瀏覽器內建的功能，不連網、不打 API。
import type { ApiConfig } from "./settings-types";

/** 可以選的張數；一次請求帶完，張數不影響次數，只影響那一次的費用 */
export const VIDEO_FRAME_CHOICES = [4, 6, 8, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60] as const;
export const DEFAULT_VIDEO_FRAMES = 8;
/** 長邊 384：Gemini 舊款超過 384 會切塊變貴，Claude 也照面積算 */
export const VIDEO_FRAME_SIDE = 384;
const COVER_SIDE = 720;
/** 畫面全部加起來最多這麼大；收得最少的官方是 20MB，留位子給對話 */
export const VIDEO_FRAMES_MAX_BYTES = 12 * 1024 * 1024;

export type VideoClip = { cover: string; seconds: number; width: number; height: number; frames: string[]; live: boolean };

/** 平均分布，頭尾各讓一點，避開黑畫面 */
export function videoFrameTimes(seconds: number, count: number): number[] {
    if (!(seconds > 0) || count < 1) return [];
    if (count === 1) return [seconds / 2];
    const from = seconds * 0.03;
    const step = (seconds * 0.94) / (count - 1);
    return Array.from({ length: count }, (_, i) => from + step * i);
}

/** 這個 API 一次收幾張圖。只寫官方文件有寫、而且比 60 小的；中轉站查不到，回 undefined */
export function videoFrameLimit(config: Pick<ApiConfig, "baseUrl"> | null | undefined): number | undefined {
    return /(^|[/.])groq\.com/i.test(config?.baseUrl ?? "") ? 3 : undefined;
}

export type VideoSendCheck = { blocked: boolean; note: string };

/** 超過這麼長，抽出來的畫面隔太開，中間的事容易漏掉 */
export const VIDEO_LONG_SECONDS = 60;

export function checkVideoSend(opts: { count: number; seconds?: number; bytes?: number; canSee: boolean; limit?: number }): VideoSendCheck {
    if (!opts.canSee) return { blocked: false, note: "這個 API 沒開圖片辨識，他看不到畫面" };
    if (opts.limit && opts.count > opts.limit) {
        return { blocked: true, note: `這個 API 一次只收 ${opts.limit} 張圖，選少一點才能送` };
    }
    if ((opts.bytes ?? 0) > VIDEO_FRAMES_MAX_BYTES) return { blocked: true, note: "畫面加起來太大，選少一點才能送" };
    if ((opts.seconds ?? 0) > VIDEO_LONG_SECONDS) return { blocked: false, note: "影片超過一分鐘，他容易漏看，剪短一點比較好" };
    if (opts.count > 20) return { blocked: false, note: "張數多，這次回覆會貴不少" };
    return { blocked: false, note: "他看得到畫面，聽不到聲音" };
}

export const formatClipTime = (seconds: number): string => {
    const total = Math.max(0, Math.round(seconds));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

/** iPhone 的 Live Photo 影片段帶著這個標記；轉存成一般影片後可能就沒有，沒有不代表不是 */
const LIVE_MARK = "com.apple.quicktime.content.identifier";
export async function isLivePhotoClip(file: Blob): Promise<boolean> {
    const edge = 512 * 1024;
    const parts = file.size > edge * 2 ? [file.slice(0, edge), file.slice(-edge)] : [file];
    for (const part of parts) if (new TextDecoder("latin1").decode(await part.arrayBuffer()).includes(LIVE_MARK)) return true;
    return false;
}

function once(video: HTMLVideoElement, name: string, ms: number): Promise<void> {
    return new Promise((resolve, reject) => {
        const done = (ok: boolean) => {
            clearTimeout(timer);
            video.removeEventListener(name, yes);
            video.removeEventListener("error", no);
            if (ok) resolve(); else reject(new Error("這支影片讀不出來"));
        };
        const yes = () => done(true);
        const no = () => done(false);
        const timer = setTimeout(no, ms);
        video.addEventListener(name, yes);
        video.addEventListener("error", no);
    });
}

async function seek(video: HTMLVideoElement, time: number): Promise<void> {
    if (Math.abs(video.currentTime - time) < 0.001) return;
    const arrived = once(video, "seeked", 8_000);
    video.currentTime = time;
    await arrived;
}

function draw(video: HTMLVideoElement, side: number, quality: number): string {
    const scale = Math.min(1, side / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(2, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(2, Math.round(video.videoHeight * scale));
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", quality);
}

export async function readVideoClip(file: Blob, count: number, signal?: AbortSignal): Promise<VideoClip> {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    try {
        const ready = once(video, "loadeddata", 15_000);
        video.src = url;
        await ready;
        if (!video.videoWidth || !Number.isFinite(video.duration) || video.duration <= 0) throw new Error("這支影片讀不出來");
        const seconds = video.duration;
        const frames: string[] = [];
        let cover = "";
        for (const time of videoFrameTimes(seconds, count)) {
            signal?.throwIfAborted();
            await seek(video, time);
            if (!cover) cover = draw(video, COVER_SIDE, 0.8);
            frames.push(draw(video, VIDEO_FRAME_SIDE, 0.72));
        }
        return { cover, seconds, width: video.videoWidth, height: video.videoHeight, frames, live: await isLivePhotoClip(file) };
    } finally {
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(url);
    }
}
