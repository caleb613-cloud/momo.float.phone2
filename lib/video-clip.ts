// 傳影片給他：在手機裡抽畫面、做封面。只用瀏覽器內建的功能，不連網、不打 API。
import type { ApiConfig } from "./settings-types";
import type { ChatMessage } from "./chat-storage";
import { deleteMediaRef, storeMediaBlob } from "./media-cache-storage";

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

/** 影片原檔超過這麼大就不整支存，只能留封面 */
export const VIDEO_FILE_MAX_BYTES = 200 * 1024 * 1024;

/** 她從「＋」傳的影片；角色、工具、外掛給的影片沒有封面，照舊。親手刪掉的封面沒了，靠刪除時間認 */
export const isSentVideo = (msg: Pick<ChatMessage, "role" | "mediaType" | "mediaData">): boolean =>
    msg.role === "user" && msg.mediaType === "media_file" && msg.mediaData?.fileType === "video" && Boolean(msg.mediaData.videoCover || msg.mediaData.mediaDeletedAt);

const clipSeconds = (msg: Pick<ChatMessage, "mediaData">): number => Math.max(1, Math.round(msg.mediaData?.fileDuration ?? 1));
const clipHead = (msg: Pick<ChatMessage, "mediaData">): string => `[影片：約 ${clipSeconds(msg)} 秒]`;

/** 紀錄裡的那則影片；她寫的話原字接在後面 */
export function sentVideoText(msg: Pick<ChatMessage, "content" | "mediaData">): string {
    return `${clipHead(msg)}${msg.content.trim()}`;
}

/** 記憶整理讀的那則：寫明是她傳的，不帶畫面內容 */
export function sentVideoMemoryText(msg: Pick<ChatMessage, "content" | "mediaData">): string {
    return `[傳了一支影片：約 ${clipSeconds(msg)} 秒]${msg.content.trim()}`;
}

/** 組提示詞時把影片那個標記換成這一輪他看得到什麼；她的話另起一行。刪掉的另有標註，不重複說 */
export function withSentVideoView(msg: ChatMessage, body: string): string {
    if (!isSentVideo(msg) || msg.mediaData?.mediaDeletedAt) return body;
    const head = clipHead(msg);
    const view = msg.visionFrames?.length
        ? `${head}接著的 ${msg.visionFrames.length} 張圖是同一支影片依時間先後抽出的畫面，不是分開拍的照片。你只看得到這些畫面，沒有收到聲音。禁止假裝聽到影片裡的說話、音樂或任何聲響；禁止把畫面之間沒看到的事當成看到；禁止逐張報告畫面。`
        : msg.visionPast
            ? `[影片：約 ${clipSeconds(msg)} 秒，先前傳來的]現在看不到畫面，也沒有聲音。禁止補出當時對話裡沒提過的內容。`
            : `${head}影片的畫面和聲音都沒有收到。禁止假裝看過或聽過，禁止描述或猜測影片內容。`;
    // 群聊的內文前面有發話人的名字，所以只認標記本身
    const at = body.indexOf(head);
    if (at < 0) return body;
    const rest = body.slice(at + head.length);
    return `${body.slice(0, at)}${view}${rest.trim() ? "\n" : ""}${rest}`;
}

/** 引用框的字：影片沒寫話就寫「[影片]」 */
export const quotedText = (msg: Pick<ChatMessage, "content" | "mediaType" | "mediaData">): string =>
    msg.content || (msg.mediaData?.fileType === "video" ? "[影片]" : "");

/** 張數要減少時平均挑，頭尾都留 */
export function thinFrames<T>(frames: readonly T[], most: number): T[] {
    if (frames.length <= most) return [...frames];
    if (most < 1) return [];
    if (most === 1) return [frames[Math.floor(frames.length / 2)]];
    return Array.from({ length: most }, (_, i) => frames[Math.round((i * (frames.length - 1)) / (most - 1))]);
}

/** 全部存好才回傳；有一個沒存成就把已經存的拿掉，不留半則 */
export async function storeSentVideo(file: File, clip: VideoClip, coverOnly: boolean): Promise<{ mediaUrl?: string; mediaData: NonNullable<ChatMessage["mediaData"]> }> {
    const made: string[] = [];
    const keep = async (blob: Blob, mime: string) => {
        // 封面和畫面也記在影片那類：備份只帶最近幾天的圖片時，不會影片還在、封面不見
        const ref = await storeMediaBlob(blob, mime, "video");
        made.push(ref);
        return ref;
    };
    try {
        const picture = async (url: string) => keep(await (await fetch(url)).blob(), "image/jpeg");
        const videoCover = await picture(clip.cover);
        const videoFrames: string[] = [];
        for (const frame of clip.frames) videoFrames.push(await picture(frame));
        const mediaUrl = coverOnly ? undefined : await keep(file, file.type || "video/mp4");
        return { mediaUrl, mediaData: { fileType: "video", fileName: file.name, fileDuration: clip.seconds, videoCover, videoFrames, ...(coverOnly ? { videoCoverOnly: true } : {}), ...(clip.live ? { videoLive: true } : {}) } };
    } catch (err) {
        await Promise.all(made.map(ref => deleteMediaRef(ref).catch(() => undefined)));
        throw err;
    }
}

export async function dropStoredVideo(stored: { mediaUrl?: string; mediaData: NonNullable<ChatMessage["mediaData"]> }): Promise<void> {
    const refs = [stored.mediaUrl, stored.mediaData.videoCover, ...(stored.mediaData.videoFrames ?? [])];
    await Promise.all(refs.map(ref => deleteMediaRef(ref).catch(() => undefined)));
}

export type VideoSendCheck = { blocked: boolean; note: string };

/** 超過這麼長，抽出來的畫面隔太開，中間的事容易漏掉 */
export const VIDEO_LONG_SECONDS = 60;

export function checkVideoSend(opts: { count: number; seconds?: number; bytes?: number; canSee: boolean; limit?: number; fileBytes?: number; coverOnly?: boolean }): VideoSendCheck {
    if ((opts.fileBytes ?? 0) > VIDEO_FILE_MAX_BYTES && !opts.coverOnly) return { blocked: true, note: "影片檔案太大，打開「只留封面」才能傳" };
    if (!opts.canSee) return { blocked: false, note: "這個 API 沒開圖片辨識，看不到畫面" };
    if (opts.limit && opts.count > opts.limit) {
        return { blocked: true, note: `這個 API 一次只收 ${opts.limit} 張圖，請選少一點` };
    }
    if ((opts.bytes ?? 0) > VIDEO_FRAMES_MAX_BYTES) return { blocked: true, note: "畫面加起來太大，請選少一點" };
    if ((opts.seconds ?? 0) > VIDEO_LONG_SECONDS) return { blocked: false, note: "超過一分鐘，中間容易漏看" };
    if (opts.count > 20) return { blocked: false, note: "張數多，這次回覆會貴不少" };
    return { blocked: false, note: "看得到畫面，聽不到聲音" };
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
