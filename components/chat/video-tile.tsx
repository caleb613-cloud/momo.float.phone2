"use client";

import { useEffect, useRef, useState } from "react";
import { formatClipTime } from "@/lib/video-clip";

/** 聊天泡泡和送出前的預覽共用：先只放封面，按下去才讀影片，滑過去不會佔記憶體。 */
export function VideoTile({ cover, seconds, loadVideo, live, coverOnly, cleaned }: {
    cover: string;
    seconds: number;
    /** 拿影片網址；拿不到回 null。沒給就是只有封面 */
    loadVideo?: () => Promise<string | null>;
    live?: boolean;
    coverOnly?: boolean;
    /** 清空間時清掉了影片，封面留著 */
    cleaned?: boolean;
}) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const [src, setSrc] = useState("");
    const [playing, setPlaying] = useState(false);
    const [at, setAt] = useState(0);
    const [missing, setMissing] = useState(false);

    useEffect(() => () => { if (src.startsWith("blob:")) URL.revokeObjectURL(src); }, [src]);

    const toggle = async () => {
        const video = videoRef.current;
        if (video) { if (video.paused) void video.play().catch(() => setMissing(true)); else video.pause(); return; }
        const url = await loadVideo?.().catch(() => null);
        if (url) setSrc(url); else setMissing(true);
    };

    const canPlay = Boolean(loadVideo) && !coverOnly && !missing;
    return (
        <div className="chat-video" data-playing={playing ? "" : undefined} data-missing={missing ? "" : undefined}>
            <img src={cover} alt="影片封面" className="chat-video-cover" draggable={false} />
            {src && !missing && (
                <video
                    ref={videoRef}
                    src={src}
                    className="chat-video-film"
                    playsInline
                    autoPlay
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                    onEnded={() => { setPlaying(false); setAt(0); }}
                    onTimeUpdate={e => setAt(e.currentTarget.currentTime)}
                    onError={() => { setPlaying(false); setMissing(true); }}
                />
            )}
            {canPlay && (
                <button type="button" className="chat-video-play" aria-label={playing ? "暫停" : "播放影片"} onClick={e => { e.stopPropagation(); void toggle(); }}>
                    <span aria-hidden="true">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">{playing ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /> : <path d="M8.5 5.5v13l10-6.5z" />}</svg>
                    </span>
                </button>
            )}
            {live && <span className="chat-video-tag" data-at="top">Live Photo</span>}
            <span className="chat-video-tag">{missing ? "影片讀不到，只剩封面" : cleaned ? "影片已清掉" : coverOnly ? "只留封面" : formatClipTime(playing || at ? at : seconds)}</span>
            {(playing || at > 0) && !missing && <span className="chat-video-line" aria-hidden="true"><span style={{ width: `${Math.min(100, (at / seconds) * 100)}%` }} /></span>}
        </div>
    );
}
