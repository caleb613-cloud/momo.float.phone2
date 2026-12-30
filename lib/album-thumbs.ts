"use client";
// 「照片和影片」的小圖：看得到的那幾格才讀原檔，縮成小張留在記憶體；離開那頁全部放掉，不存進手機。
import type { AlbumItem } from "./chat-album";
import { isMediaStoreRef, loadMediaBlob } from "./media-cache-storage";

const SIDE = 264;
const KEEP = 240;
/** 同時最多解兩張原圖，手機記憶體才不會一下子衝高 */
const AT_ONCE = 2;
const VIDEO_WAIT_MS = 8_000;

export type AlbumThumb = { url: string; seconds?: number };

export async function readMediaBlob(src: string): Promise<Blob | null> {
  if (isMediaStoreRef(src)) return (await loadMediaBlob(src))?.blob ?? null;
  return (await fetch(src)).blob();
}

const isRemote = (src: string) => !isMediaStoreRef(src) && !/^(?:data|blob):/i.test(src);

function shrink(source: CanvasImageSource, width: number, height: number): Promise<Blob | null> {
  if (!width || !height) return Promise.resolve(null);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIDE;
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  const edge = Math.min(width, height);
  context.fillStyle = "white"; // 透明的圖存成 JPEG 會變黑
  context.fillRect(0, 0, SIDE, SIDE);
  context.drawImage(source, (width - edge) / 2, (height - edge) / 2, edge, edge, 0, 0, SIDE, SIDE);
  return new Promise(resolve => canvas.toBlob(blob => { canvas.width = canvas.height = 0; resolve(blob); }, "image/jpeg", 0.8));
}

async function photoThumb(blob: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error("圖片讀不出來")); image.src = url; });
    return await shrink(image, image.naturalWidth, image.naturalHeight);
  } finally { URL.revokeObjectURL(url); }
}

async function videoThumb(blob: Blob, wantFrame: boolean): Promise<{ frame: Blob | null; seconds?: number }> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  const arrive = (name: string) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("影片讀不出來")), VIDEO_WAIT_MS);
    video.addEventListener(name, () => { clearTimeout(timer); resolve(); }, { once: true });
    video.addEventListener("error", () => { clearTimeout(timer); reject(new Error("影片讀不出來")); }, { once: true });
  });
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = wantFrame ? "auto" : "metadata";
    const ready = arrive(wantFrame ? "loadeddata" : "loadedmetadata");
    video.src = url;
    await ready;
    const seconds = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined;
    if (!wantFrame) return { frame: null, seconds };
    const moved = arrive("seeked");
    video.currentTime = Math.min(0.2, (seconds ?? 1) / 2);
    await moved.catch(() => undefined);
    return { frame: await shrink(video, video.videoWidth, video.videoHeight).catch(() => null), seconds };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function makeThumb(item: AlbumItem): Promise<AlbumThumb | null> {
  // 網址圖抓不回來縮（別的網站不給讀），直接交給瀏覽器顯示
  const picture = item.kind === "photo" ? item.src : item.cover;
  if (picture && isRemote(picture)) return { url: picture, seconds: item.seconds };
  const small = picture ? await readMediaBlob(picture).then(blob => (blob ? photoThumb(blob) : null)).catch(() => null) : null;
  let frame = small, seconds = item.seconds;
  if (item.kind === "video" && item.src && !isRemote(item.src) && (!frame || !seconds)) {
    const found = await readMediaBlob(item.src).then(blob => (blob ? videoThumb(blob, !frame) : null)).catch(() => null);
    frame ??= found?.frame ?? null;
    seconds ??= found?.seconds;
  }
  if (frame) return { url: URL.createObjectURL(frame), seconds };
  return seconds ? { url: "", seconds } : null;
}

export function createThumbShelf(make: (item: AlbumItem) => Promise<AlbumThumb | null> = makeThumb) {
  const ready = new Map<string, AlbumThumb | null>();
  const waiting = new Map<string, { item: AlbumItem; tell: (thumb: AlbumThumb | null) => void }>();
  let running = 0, closed = false;
  const drop = (thumb: AlbumThumb | null | undefined) => { if (thumb?.url.startsWith("blob:")) URL.revokeObjectURL(thumb.url); };
  const next = () => {
    while (!closed && running < AT_ONCE && waiting.size > 0) {
      const [id, job] = [...waiting].at(-1)!; // 剛捲到的先做
      waiting.delete(id);
      running += 1;
      void make(job.item).catch(() => null).then(thumb => {
        running -= 1;
        if (closed) return drop(thumb);
        drop(ready.get(id)); // 捲走又捲回來、做了兩次的
        ready.set(id, thumb);
        while (ready.size > KEEP) { const [old, gone] = ready.entries().next().value!; ready.delete(old); drop(gone); }
        job.tell(thumb);
        next();
      });
    }
  };
  return {
    /** 要一張；回傳的函式是「捲走了，不用了」 */
    ask(item: AlbumItem, tell: (thumb: AlbumThumb | null) => void): () => void {
      if (ready.has(item.id)) {
        const thumb = ready.get(item.id)!;
        ready.delete(item.id);
        ready.set(item.id, thumb); // 剛用過的最後才丟
        tell(thumb);
        return () => undefined;
      }
      let wanted = true;
      waiting.set(item.id, { item, tell: thumb => { if (wanted) tell(thumb); } });
      next();
      return () => { wanted = false; waiting.delete(item.id); };
    },
    close() { closed = true; waiting.clear(); ready.forEach(drop); ready.clear(); },
  };
}
