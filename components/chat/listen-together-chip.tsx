"use client";

// 私聊標頭的「一起聽中」小標籤：正在播放時顯示；點開看目前歌曲與歌詞，可停止一起聽，停了再按就打開。
// 只讀音樂狀態快取，不碰輸入列與送出流程。

import { useEffect, useState, useSyncExternalStore } from "react";
import { Music } from "lucide-react";
import { useMusicControlsOptional } from "@/lib/music-context";
import {
    getListenTogetherNow,
    isListenTogetherOff,
    setListenTogetherOff,
    subscribeListenTogether,
} from "@/lib/music-lyrics";

export function ListenTogetherChip({ sessionId }: { sessionId: string }) {
    const music = useMusicControlsOptional();
    const off = useSyncExternalStore(
        subscribeListenTogether,
        () => isListenTogetherOff(sessionId),
        () => false,
    );
    const [open, setOpen] = useState(false);
    const [, setTick] = useState(0);

    const playing = !!music?.isPlaying && !!music.currentTrack;
    // 面板開著時才每秒重讀一次歌詞行；歌停了、面板不見了就不讀
    useEffect(() => {
        if (!open || !playing || off) return;
        const t = window.setInterval(() => setTick((n) => n + 1), 1000);
        return () => window.clearInterval(t);
    }, [open, playing, off]);

    if (!playing) return null;
    // 停掉之後標籤留著，再按就打開
    if (off) {
        return (
            <button
                type="button"
                className="chat-listen-chip"
                onClick={() => setListenTogetherOff(sessionId, false)}
                aria-label="沒有一起聽，按一下打開"
            >
                <Music size={12} strokeWidth={2} />
                <span>沒有一起聽</span>
            </button>
        );
    }
    const now = open ? getListenTogetherNow() : null;

    return (
        <>
            <button
                type="button"
                className="chat-listen-chip"
                onClick={() => setOpen(true)}
                aria-label="一起聽中"
            >
                <Music size={12} strokeWidth={2} />
                <span>一起聽中</span>
            </button>
            {open && (
                <div
                    className="modal-overlay"
                    data-ui="modal"
                    role="dialog"
                    aria-modal="true"
                    aria-label="一起聽"
                    onClick={() => setOpen(false)}
                >
                    <div className="modal-dialog" data-ui="modal-dialog" onClick={(e) => e.stopPropagation()}>
                        <h3 className="modal-title">一起聽中</h3>
                        <p className="chat-listen-song">
                            {(now?.title ?? music?.currentTrack?.title) || ""} — {(now?.artist ?? music?.currentTrack?.artist) || ""}
                        </p>
                        <p className="chat-listen-lyric">
                            {now?.hasLyrics === false ? "這首沒有歌詞" : (now?.line || "…")}
                        </p>
                        {now?.trans ? <p className="chat-listen-trans">{now.trans}</p> : null}
                        <div className="chat-listen-actions">
                            <button type="button" className="chat-listen-btn" onClick={() => setOpen(false)}>關閉</button>
                            <button
                                type="button"
                                className="chat-listen-btn"
                                onClick={() => { setListenTogetherOff(sessionId, true); setOpen(false); }}
                            >
                                停止一起聽
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
