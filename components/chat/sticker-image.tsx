"use client";

// 貼圖照圖案看得到的範圍排：框照原圖比例，四周的透明留白不佔位置，時間才貼得到圖案旁邊。
import { useState } from "react";

const SIDE = 120;
type Fit = { width: number; height: number; top: number; right: number; bottom: number; left: number };
const fits = new Map<string, Fit>();

/** 圖案四邊各有多少透明留白（0～1）。整張透明、讀不到像素時當作沒有。 */
export function transparentMargins(alpha: (x: number, y: number) => number, width: number, height: number): [number, number, number, number] {
    let top = height, right = -1, bottom = -1, left = width;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
        if (alpha(x, y) <= 24) continue;
        top = Math.min(top, y); bottom = Math.max(bottom, y);
        left = Math.min(left, x); right = Math.max(right, x);
    }
    if (bottom < 0) return [0, 0, 0, 0];
    return [top / height, (width - 1 - right) / width, (height - 1 - bottom) / height, left / width];
}

function measure(img: HTMLImageElement): Fit | null {
    const { naturalWidth: w, naturalHeight: h } = img;
    if (!w || !h) return null;
    const scale = SIDE / Math.max(w, h);
    const width = Math.round(w * scale), height = Math.round(h * scale);
    let margins: [number, number, number, number] = [0, 0, 0, 0];
    try {
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(width / 2));
        canvas.height = Math.max(1, Math.round(height / 2));
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (ctx) {
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
            margins = transparentMargins((x, y) => data[(y * canvas.width + x) * 4 + 3], canvas.width, canvas.height);
        }
    } catch { /* 別的網站的圖讀不到像素：只照比例 */ }
    // 會動的貼圖只看得到第一格，每邊最多收三成，後面幾格才不會蓋到時間
    const [top, right, bottom, left] = margins.map((part, i) => Math.round(Math.min(part, .3) * (i % 2 ? width : height)));
    return { width, height, top, right, bottom, left };
}

export function StickerImage({ url, label }: { url: string; label: string }) {
    const [fit, setFit] = useState<Fit | undefined>(() => fits.get(url));
    return (
        <div className="chat-sticker chat-sticker-image sticker-bounce">
            <img
                src={url}
                alt={label}
                className="block object-contain"
                onLoad={event => {
                    const next = fits.get(url) ?? measure(event.currentTarget);
                    if (!next) return;
                    fits.set(url, next);
                    setFit(next);
                }}
                style={{
                    width: fit?.width ?? SIDE, height: fit?.height ?? SIDE, maxWidth: "none",
                    margin: fit ? `${-fit.top}px ${-fit.right}px ${-fit.bottom}px ${-fit.left}px` : 0,
                    WebkitTouchCallout: "none", userSelect: "none", pointerEvents: "none",
                }}
            />
        </div>
    );
}
