"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Select, Toggle } from "@/components/ui";
import { DEFAULT_VIDEO_FRAMES, VIDEO_FRAME_CHOICES, checkVideoSend, readVideoClip, type VideoClip } from "@/lib/video-clip";
import { RoomSheet } from "./room-sheet";
import { VideoTile } from "./video-tile";

const PAGE = 8;

export type VideoDraft = { file: File; clip: VideoClip; note: string; coverOnly: boolean };

/** 聊天室「＋」→ 影片：看預覽、選幾張畫面、寫一句，再放進聊天。 */
export function VideoInputModal({ canSee, limit, onSend, onSendPhoto, onClose }: {
    /** 他用的 API 有開圖片辨識 */
    canSee: boolean;
    /** 他用的 API 一次收幾張；不知道就不給 */
    limit?: number;
    onSend: (draft: VideoDraft) => void;
    onSendPhoto: (file: File) => void;
    onClose: () => void;
}) {
    const pickRef = useRef<HTMLInputElement>(null);
    const [file, setFile] = useState<File | null>(null);
    const [clip, setClip] = useState<VideoClip | null>(null);
    const [count, setCount] = useState(DEFAULT_VIDEO_FRAMES);
    const [note, setNote] = useState("");
    const [coverOnly, setCoverOnly] = useState(false);
    const [error, setError] = useState("");
    const [page, setPage] = useState(0);
    /** 選了 Live Photo，網頁只拿到照片那張 */
    const [still, setStill] = useState("");
    const choices = limit && limit < VIDEO_FRAME_CHOICES[0] ? [limit, ...VIDEO_FRAME_CHOICES] : VIDEO_FRAME_CHOICES;

    useEffect(() => {
        if (!file) return;
        if (file.type.startsWith("image/")) {
            const url = URL.createObjectURL(file);
            setStill(url);
            return () => { setStill(""); URL.revokeObjectURL(url); };
        }
        const stop = new AbortController();
        setError("");
        setPage(0);
        readVideoClip(file, count, stop.signal)
            .then(next => { if (!stop.signal.aborted) setClip(next); })
            .catch(() => { if (!stop.signal.aborted) { setClip(null); setError("這支影片讀不出來，換一支試試"); } });
        return () => stop.abort();
    }, [file, count]);

    const reading = Boolean(file) && !error && clip?.frames.length !== count;
    const bytes = clip?.frames.reduce((sum, frame) => sum + frame.length, 0) ?? 0;
    const check = checkVideoSend({ count, seconds: clip?.seconds, bytes, canSee, limit });
    const pages = clip ? Array.from({ length: Math.ceil(clip.frames.length / PAGE) }, (_, i) => clip.frames.slice(i * PAGE, (i + 1) * PAGE)) : [];

    return (
        <RoomSheet>
            <div className="modal-overlay" onClick={onClose}>
                <div onClick={e => e.stopPropagation()} className="modal-dialog video-sheet">
                    <div className="ts-16 text-center text-[var(--c-text)]">傳影片</div>
                    <input
                        ref={pickRef}
                        type="file"
                        accept="video/*,image/*"
                        className="hidden"
                        onChange={e => { const next = e.target.files?.[0]; e.target.value = ""; if (next) { setClip(null); setFile(next); } }}
                    />
                    {file && clip ? (
                        <>
                            <div className="video-sheet-look"><VideoTile key={`${file.name}-${file.size}`} cover={clip.cover} seconds={clip.seconds} live={clip.live} loadVideo={async () => URL.createObjectURL(file)} /></div>
                            <div className="video-sheet-row">
                                <span className="menu-label">幾張畫面</span>
                                <Select aria-label="幾張畫面" value={count} onChange={e => setCount(Number(e.target.value))}>
                                    {choices.map(n => <option key={n} value={n}>{n} 張</option>)}
                                </Select>
                            </div>
                            <div className="video-sheet-strip" data-reading={reading ? "" : undefined} onScroll={e => setPage(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}>
                                {pages.map((frames, p) => (
                                    <div key={p} className="video-sheet-page">
                                        {frames.map((frame, i) => (
                                            <span key={i} className="video-sheet-frame" data-tall={clip.height > clip.width ? "" : undefined} style={{ "--shape": `${clip.width} / ${clip.height}` } as CSSProperties}><span><img src={frame} alt={`第 ${p * PAGE + i + 1} 張`} draggable={false} /><b>{p * PAGE + i + 1}</b></span></span>
                                        ))}
                                    </div>
                                ))}
                            </div>
                            <div className="video-sheet-hint" role={check.blocked ? "alert" : undefined} data-blocked={check.blocked ? "" : undefined}>
                                <span>{check.note}</span>
                                {pages.length > 1 && <span>{page * PAGE + 1}–{Math.min(clip.frames.length, (page + 1) * PAGE)}／{clip.frames.length}</span>}
                            </div>
                            <div className="video-sheet-row">
                                <span className="menu-label">只留封面<small>省空間，之後不能播放</small></span>
                                <Toggle checked={coverOnly} onChange={setCoverOnly} label="只留封面" />
                            </div>
                            <textarea value={note} onChange={e => setNote(e.target.value)} placeholder="想一起說的話（可不填）" className="ui-input w-full" rows={1} />
                        </>
                    ) : still ? (
                        <>
                            <div className="video-sheet-look"><img src={still} alt="拿到的照片" className="chat-video-cover" /></div>
                            <div className="video-sheet-hint"><span>只拿到照片，會動的那段沒有傳過來。可以當照片傳，或先在「照片」儲存為影片再選一次。</span></div>
                        </>
                    ) : (
                        <>
                            <button type="button" className="ui-placeholder-gradient video-sheet-pick" onClick={() => pickRef.current?.click()}>
                                {error || (file ? "正在讀影片…" : "點選影片")}
                            </button>
                            <div className="video-sheet-hint"><span>原況照片（Live Photo）要先存成影片：在「照片」打開它，點右上角「更多」，選「儲存為影片」。</span></div>
                        </>
                    )}
                    <div className="flex gap-3 w-full">
                        <button type="button" onClick={onClose} className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1">取消</button>
                        <button
                            type="button"
                            disabled={!still && (!file || !clip || reading || check.blocked)}
                            onClick={() => { if (still && file) onSendPhoto(file); else if (file && clip) onSend({ file, clip, note: note.trim(), coverOnly }); }}
                            className="ui-btn ui-btn-success flex-1"
                        >{still ? "當照片傳" : "放進聊天"}</button>
                    </div>
                </div>
            </div>
        </RoomSheet>
    );
}
