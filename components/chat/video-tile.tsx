"use client";

import { useEffect, useState } from "react";
import { formatClipTime } from "@/lib/video-clip";
import { VideoPreviewOverlay } from "./video-preview-overlay";

/** 影片在聊天裡只放封面，大小、圓角跟照片同一套；點了進放大畫面播。送出前的預覽也用這個。 */
export function VideoTile({ cover, still, seconds, loadVideo, saveFilename, live, coverOnly, cleaned }: {
    cover?: string;
    /** 沒有封面的影片（角色、工具傳來的）：拿影片自己的第一個畫面當封面 */
    still?: string;
    seconds?: number;
    /** 拿影片網址；拿不到回 null。沒給就是只有封面 */
    loadVideo?: () => Promise<string | null>;
    saveFilename?: string;
    live?: boolean;
    coverOnly?: boolean;
    /** 清空間時清掉了影片，封面留著 */
    cleaned?: boolean;
}) {
    const [src, setSrc] = useState("");
    const [length, setLength] = useState(seconds ?? 0);
    const [missing, setMissing] = useState(false);

    useEffect(() => () => { if (src.startsWith("blob:") && src !== still) URL.revokeObjectURL(src); }, [src, still]);

    const open = async () => {
        const url = await loadVideo?.().catch(() => null);
        if (url) setSrc(url); else setMissing(true);
    };

    if (missing && !cover) {
        return (
            <div className="chat-media-file-card chat-media-file-generic">
                <span className="chat-media-file-title" style={{ opacity: 0.5 }}>影片讀不到了</span>
            </div>
        );
    }

    const tag = missing ? "影片讀不到，只剩封面" : cleaned ? "影片已清掉" : coverOnly ? "只留封面" : length ? formatClipTime(length) : "";
    return (
        <div className="chat-photo-card chat-photo-card--image rounded-none chat-video" data-missing={missing ? "" : undefined}>
            {cover
                ? <img src={cover} alt="影片封面" className="chat-photo-card-image chat-video-cover" draggable={false} />
                : <video src={`${still}#t=0.1`} className="chat-photo-card-image chat-video-cover" muted playsInline preload="metadata" tabIndex={-1} onLoadedMetadata={e => { if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration); }} onError={() => setMissing(true)} />}
            {loadVideo && !coverOnly && !missing && (
                <button type="button" className="chat-video-play" aria-label="播放影片" onClick={e => { e.stopPropagation(); void open(); }}>
                    <span aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8.5 5.5v13l10-6.5z" /></svg></span>
                </button>
            )}
            {live && <span className="chat-video-tag" data-at="top">Live Photo</span>}
            {tag && <span className="chat-video-tag">{tag}</span>}
            {src && <VideoPreviewOverlay src={src} saveFilename={saveFilename} onBroken={() => { setSrc(""); setMissing(true); }} onClose={() => setSrc("")} />}
        </div>
    );
}
