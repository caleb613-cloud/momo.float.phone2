"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatClipTime } from "@/lib/video-clip";
import { ACTION_BUTTON_STYLE } from "./media-preview-overlay";

/** 影片放大畫面：播放列和儲存都在這裡，聊天裡只放封面。底色和按鈕跟照片放大一樣。 */
export function VideoPreviewOverlay({ src, saveFilename, onBroken, onClose }: {
    src: string;
    saveFilename?: string;
    onBroken: () => void;
    onClose: () => void;
}) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const [playing, setPlaying] = useState(false);
    const [at, setAt] = useState(0);
    const [length, setLength] = useState(0);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        const close = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
        window.addEventListener("keydown", close);
        return () => window.removeEventListener("keydown", close);
    }, [onClose]);

    const toggle = () => {
        const video = videoRef.current;
        if (!video) return;
        // 不給播（省電、沒有手勢）就停在畫面上，等她再按一次
        if (video.paused) void video.play().catch(() => setPlaying(false)); else video.pause();
    };

    if (typeof document === "undefined") return null;
    return createPortal(
        // 畫面掛在 body，但事件還是會傳回泡泡：拉播放列不能變成長按訊息
        <div className="video-view" role="dialog" aria-modal="true" aria-label="影片" onClick={e => { e.stopPropagation(); onClose(); }} onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()} onPointerMove={e => e.stopPropagation()} onContextMenu={e => e.stopPropagation()}>
            <video
                ref={videoRef}
                src={src}
                playsInline
                autoPlay
                onClick={e => { e.stopPropagation(); toggle(); }}
                onLoadedMetadata={e => setLength(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onTimeUpdate={e => setAt(e.currentTarget.currentTime)}
                onError={onBroken}
            />
            <div className="video-view-bar" onClick={e => e.stopPropagation()}>
                <button type="button" aria-label={playing ? "暫停" : "播放"} onClick={toggle}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">{playing ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /> : <path d="M8.5 5.5v13l10-6.5z" />}</svg>
                </button>
                <span>{formatClipTime(at)}</span>
                <input
                    type="range"
                    aria-label="播放位置"
                    min={0}
                    max={length || 1}
                    step={0.05}
                    value={Math.min(at, length || 1)}
                    style={{ "--at": `${length ? (at / length) * 100 : 0}%` } as React.CSSProperties}
                    onChange={e => { const next = Number(e.target.value); setAt(next); if (videoRef.current) videoRef.current.currentTime = next; }}
                />
                <span>{formatClipTime(length)}</span>
            </div>
            {saveFilename && (
                <button
                    type="button"
                    disabled={saving}
                    style={ACTION_BUTTON_STYLE}
                    onClick={async e => {
                        e.stopPropagation();
                        setSaving(true);
                        try {
                            const { downloadUrl } = await import("@/lib/download-utils");
                            await downloadUrl(src, saveFilename);
                        } finally { setSaving(false); }
                    }}
                >{saving ? "儲存中…" : "儲存影片"}</button>
            )}
        </div>,
        document.body,
    );
}
