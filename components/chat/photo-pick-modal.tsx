"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { isIOSBrowser } from "@/lib/download-utils";
import { MAX_PHOTOS_PER_SEND } from "@/lib/vision-size";
import { RoomSheet } from "./room-sheet";

/** 有寫 image/*：iPhone 選單才會同時列出照片和影片 */
export const PHOTO_PICK_ACCEPT = "image/*,video/*";

const readAsDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
});

/** 在手機選單選好照片之後的預覽：看一眼、拿掉、再加，照選的順序送。 */
export function PhotoPickModal({ files, videosAfter, limit, onAdd, onRemove, onSend, onClose }: {
    files: File[];
    /** 一起選到的影片，照片送完接著傳 */
    videosAfter: number;
    /** 他用的 API 一次收幾張；不知道就不給 */
    limit?: number;
    onAdd: () => void;
    onRemove: (file: File) => void;
    onSend: (dataUrls: string[]) => void;
    onClose: () => void;
}) {
    const most = Math.min(limit ?? MAX_PHOTOS_PER_SEND, MAX_PHOTOS_PER_SEND);
    const shown = useMemo(() => files.slice(0, most), [files, most]);
    const [urls, setUrls] = useState<ReadonlyMap<File, string>>(new Map());
    const [sending, setSending] = useState(false);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        const next = new Map(shown.map(file => [file, URL.createObjectURL(file)] as const));
        setUrls(next);
        return () => next.forEach(url => URL.revokeObjectURL(url));
    }, [shown]);

    const send = async () => {
        setSending(true);
        setFailed(false);
        try {
            onSend(await Promise.all(shown.map(readAsDataUrl)));
        } catch {
            setFailed(true);
        }
        setSending(false);
    };

    const notes = [
        failed ? "有照片讀不出來，拿掉那張再試" : "",
        files.length > most ? `一次最多 ${most} 張，後面 ${files.length - most} 張沒放進來` : shown.length > 1 ? `一次最多 ${most} 張` : "",
        videosAfter ? "影片要分開傳，照片送出後接著傳影片" : "",
        // 網頁分不出選到的是不是原況照片，所以 iPhone 上傳一張時都提一句
        shown.length === 1 && !videosAfter && isIOSBrowser() ? "原況照片只會傳靜止的那張。要會動的：在「照片」打開它，點右上角「更多」，選「儲存為影片」，再選那支影片。" : "",
    ].filter(Boolean);

    return (
        <RoomSheet>
            <div className="modal-overlay" onClick={onClose}>
                <div onClick={e => e.stopPropagation()} className="modal-dialog photo-pick">
                    <div className="ts-16 text-center text-[var(--c-text)]">傳送照片</div>
                    <div className="photo-pick-list" data-one={shown.length === 1 ? "" : undefined}>
                        {shown.map((file, i) => (
                            <div key={i} className="photo-pick-item">
                                {urls.get(file) && <img src={urls.get(file)} alt={`第 ${i + 1} 張`} draggable={false} />}
                                {shown.length > 1 && <b>{i + 1}</b>}
                                <button type="button" aria-label={`拿掉第 ${i + 1} 張`} onClick={() => { if (files.length === 1 && !videosAfter) onClose(); else onRemove(file); }}><span><X size={12} strokeWidth={2} /></span></button>
                            </div>
                        ))}
                        {shown.length < most && (
                            <button type="button" className="photo-pick-add" aria-label="再加照片" onClick={onAdd}><Plus size={20} strokeWidth={1.5} /></button>
                        )}
                    </div>
                    {notes.length > 0 && <div className="video-sheet-hint" data-blocked={failed ? "" : undefined}><span>{notes.map(note => <span key={note} className="block">{note}</span>)}</span></div>}
                    <div className="modal-footer" data-ui="modal-footer">
                        <button type="button" onClick={onClose} className="ui-btn ui-btn-ghost ui-btn-bordered-ghost">取消</button>
                        <button type="button" onClick={() => void send()} disabled={sending || !shown.length} className="ui-btn ui-btn-success flex-1">傳送</button>
                    </div>
                </div>
            </div>
        </RoomSheet>
    );
}
