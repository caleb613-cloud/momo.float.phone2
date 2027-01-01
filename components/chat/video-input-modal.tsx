"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { Select, Toggle } from "@/components/ui";
import { DEFAULT_VIDEO_FRAMES, VIDEO_FRAME_CHOICES, checkVideoSend, readVideoClip, type VideoClip } from "@/lib/video-clip";
import { RoomSheet } from "./room-sheet";
import { VideoTile } from "./video-tile";

const PAGE = 8;

export type VideoDraft = { file: File; clip: VideoClip; note: string; coverOnly: boolean };

/** 聊天室「＋」→ 影片：看預覽、選幾張畫面、寫一句，再放進聊天。 */
export function VideoInputModal({ file, dropped, canSee, limit, onSend, onClose }: {
    file: File;
    /** 一次選了好幾支，沒放進來的有幾支 */
    dropped: number;
    /** 他用的 API 有開圖片辨識 */
    canSee: boolean;
    /** 他用的 API 一次收幾張；不知道就不給 */
    limit?: number;
    /** 存好、放進聊天才算完；沒成就留在這個視窗，回傳要寫在視窗裡的話 */
    onSend: (draft: VideoDraft) => Promise<string | void>;
    onClose: () => void;
}) {
    const [clip, setClip] = useState<VideoClip | null>(null);
    const [count, setCount] = useState(DEFAULT_VIDEO_FRAMES);
    const [note, setNote] = useState("");
    const [coverOnly, setCoverOnly] = useState(false);
    const [error, setError] = useState("");
    const [page, setPage] = useState(0);
    const [sending, setSending] = useState(false);
    const [failed, setFailed] = useState("");
    const choices = limit && limit < VIDEO_FRAME_CHOICES[0] ? [limit, ...VIDEO_FRAME_CHOICES] : VIDEO_FRAME_CHOICES;

    useEffect(() => {
        const stop = new AbortController();
        setError("");
        setPage(0);
        readVideoClip(file, count, stop.signal)
            .then(next => { if (!stop.signal.aborted) setClip(next); })
            .catch(() => { if (!stop.signal.aborted) { setClip(null); setError("這支影片讀不出來，換一支試試"); } });
        return () => stop.abort();
    }, [file, count]);

    const reading = !error && clip?.frames.length !== count;
    const bytes = clip?.frames.reduce((sum, frame) => sum + frame.length, 0) ?? 0;
    const check = checkVideoSend({ count, seconds: clip?.seconds, bytes, canSee, limit, fileBytes: file.size, coverOnly });
    const pages = clip ? Array.from({ length: Math.ceil(clip.frames.length / PAGE) }, (_, i) => clip.frames.slice(i * PAGE, (i + 1) * PAGE)) : [];

    return (
        <RoomSheet>
            <div className="modal-overlay" onClick={onClose}>
                <div onClick={e => e.stopPropagation()} className="modal-dialog video-sheet">
                    <div className="ts-16 text-center text-[var(--c-text)]">傳影片</div>
                    {clip ? (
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
                    ) : (
                        <div className="ui-placeholder-gradient video-sheet-wait" role="status">{error || "正在讀影片…"}</div>
                    )}
                    {failed && <div className="video-sheet-hint" role="alert" data-blocked=""><span>{failed}</span></div>}
                    {dropped > 0 && <div className="video-sheet-hint"><span>影片一次一支，另外 {dropped} 支沒放進來</span></div>}
                    <div className="modal-footer" data-ui="modal-footer">
                        <button type="button" onClick={onClose} className="ui-btn ui-btn-ghost ui-btn-bordered-ghost">取消</button>
                        <button
                            type="button"
                            disabled={!clip || reading || check.blocked || sending}
                            onClick={() => { if (!clip) return; setSending(true); setFailed(""); void onSend({ file, clip, note: note.trim(), coverOnly }).then(message => setFailed(message || "")).finally(() => setSending(false)); }}
                            className="ui-btn ui-btn-success flex-1"
                        >{sending ? "存檔中" : "放進聊天"}</button>
                    </div>
                </div>
            </div>
        </RoomSheet>
    );
}
