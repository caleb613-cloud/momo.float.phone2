"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { AlertCircle, Check, Play, Video, X } from "lucide-react";
import { AfterPaint } from "@/components/ui/after-paint";
import { ConfirmDialog } from "@/components/ui/modal";
import { PageShell } from "@/components/ui/page-shell";
import { createThumbShelf, readMediaBlob, type AlbumThumb } from "@/lib/album-thumbs";
import { albumBytes, countWords, deleteAlbumMedia, formatSeconds, groupByMonth, listAlbum, type AlbumItem, type AlbumKind } from "@/lib/chat-album";
import { formatBytes } from "@/lib/data-management/backup";
import { MediaPreviewOverlay } from "./media-preview-overlay";

type Shelf = ReturnType<typeof createThumbShelf>;
type Filter = "all" | AlbumKind;
const FILTERS: Array<[Filter, string]> = [["all", "全部"], ["photo", "照片"], ["video", "影片"]];
const EMPTY: Record<Filter, string> = { all: "還沒有照片或影片", photo: "還沒有照片", video: "還沒有影片" };
/** 一次先排這麼多格，捲到底再補 */
const STEP = 120;
const HOLD_MS = 450;
const HOLD_MOVE = 10;

/** 快捲到、或已經看得到 */
function useNear(ref: RefObject<HTMLElement | null>, tell: (near: boolean) => void) {
    useEffect(() => {
        if (!ref.current) return;
        const watch = new IntersectionObserver(entries => tell(entries.some(entry => entry.isIntersecting)), { rootMargin: "300px 0px" });
        watch.observe(ref.current);
        return () => watch.disconnect();
    }, [ref, tell]);
}

function AlbumCell({ item, shelf, selecting, selected, onOpen, onHold }: {
    item: AlbumItem;
    shelf: Shelf;
    selecting: boolean;
    selected: boolean;
    onOpen: (item: AlbumItem) => void;
    onHold: (item: AlbumItem) => void;
}) {
    const ref = useRef<HTMLButtonElement>(null);
    const [near, setNear] = useState(false);
    const [thumb, setThumb] = useState<AlbumThumb | null>(null);
    const hold = useRef<{ timer: number; x: number; y: number } | null>(null);
    const held = useRef(false);
    useNear(ref, setNear);
    useEffect(() => {
        if (!near) { setThumb(null); return; }
        return shelf.ask(item, setThumb);
    }, [near, item, shelf]);
    const letGo = () => { if (hold.current) window.clearTimeout(hold.current.timer); hold.current = null; };
    useEffect(() => letGo, []);

    const seconds = item.seconds ?? thumb?.seconds;
    const date = new Date(item.at);
    const label = `${item.kind === "video" ? "影片" : "照片"}，${date.getMonth() + 1}月${date.getDate()}日`;
    return (
        <button
            ref={ref}
            type="button"
            className="chat-album-cell"
            aria-label={label}
            {...(selecting ? { "aria-pressed": selected } : {})}
            data-kind={item.kind}
            data-selected={selected ? "" : undefined}
            onPointerDown={event => {
                held.current = false;
                letGo();
                if (selecting) return;
                hold.current = { x: event.clientX, y: event.clientY, timer: window.setTimeout(() => { held.current = true; hold.current = null; onHold(item); }, HOLD_MS) };
            }}
            onPointerMove={event => { if (hold.current && Math.hypot(event.clientX - hold.current.x, event.clientY - hold.current.y) > HOLD_MOVE) letGo(); }}
            onPointerUp={letGo}
            onPointerCancel={letGo}
            onPointerLeave={letGo}
            onContextMenu={event => event.preventDefault()}
            onClick={() => { if (held.current) { held.current = false; return; } onOpen(item); }}
        >
            {thumb?.url ? <img src={thumb.url} alt="" draggable={false} /> : item.kind === "video" && <Video size={22} strokeWidth={1.2} aria-hidden="true" />}
            {item.kind === "video" && (
                <span className="chat-album-time">
                    <Play size={9} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                    {seconds ? formatSeconds(seconds) : "影片"}
                </span>
            )}
            {selecting && <span className="chat-album-mark" aria-hidden="true">{selected && <Check size={13} strokeWidth={2.2} />}</span>}
        </button>
    );
}

function AlbumPreview({ item, onJump, onClose }: { item: AlbumItem; onJump: () => void; onClose: () => void }) {
    const [url, setUrl] = useState("");
    const [failed, setFailed] = useState(false);
    const video = item.kind === "video" && Boolean(item.src);
    const src = item.src || item.cover || "";
    useEffect(() => {
        if (/^https?:|^\//i.test(src)) { setUrl(src); return; }
        let made = "", left = false;
        readMediaBlob(src).then(blob => {
            if (left) return;
            if (!blob) { setFailed(true); return; }
            made = URL.createObjectURL(blob);
            setUrl(made);
        }).catch(() => { if (!left) setFailed(true); });
        return () => { left = true; if (made) URL.revokeObjectURL(made); };
    }, [src]);
    const extension = video ? ".mp4" : ".png";
    return (
        <MediaPreviewOverlay
            imageUrl={video ? undefined : url || undefined}
            videoUrl={video ? url || undefined : undefined}
            note={failed ? "檔案讀不出來" : "載入中…"}
            saveFilename={/\.\w{2,5}$/.test(item.name) ? item.name : `${item.name}${extension}`}
            onJump={onJump}
            onClose={onClose}
        />
    );
}

function MoreWhenNear({ onNear }: { onNear: () => void }) {
    const ref = useRef<HTMLDivElement>(null);
    const tell = useCallback((near: boolean) => { if (near) onNear(); }, [onNear]);
    useNear(ref, tell);
    return <div ref={ref} className="chat-album-more" aria-hidden="true" />;
}

/** 聊天資訊 → 照片和影片 */
export function ChatAlbumPage({ sessionId, onClose, onJump }: {
    sessionId: string;
    onClose: () => void;
    onJump: (messageId: string) => void;
}) {
    const [items, setItems] = useState<AlbumItem[]>(() => listAlbum(sessionId));
    const [filter, setFilter] = useState<Filter>("all");
    const [limit, setLimit] = useState(STEP);
    const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
    const [asking, setAsking] = useState<{ words: string; bytes: number } | null>(null);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState("");
    const [open, setOpen] = useState<AlbumItem | null>(null);
    const [shelf, setShelf] = useState<Shelf | null>(null);
    useEffect(() => { const made = createThumbShelf(); setShelf(made); return () => made.close(); }, []);
    useEffect(() => {
        const refresh = (event: Event) => {
            if ((event as CustomEvent<{ sessionId?: string }>).detail?.sessionId === sessionId) setItems(listAlbum(sessionId));
        };
        window.addEventListener("chat-messages-updated", refresh);
        return () => window.removeEventListener("chat-messages-updated", refresh);
    }, [sessionId]);

    const shown = useMemo(() => (filter === "all" ? items : items.filter(item => item.kind === filter)), [items, filter]);
    const months = useMemo(() => groupByMonth(shown.slice(0, limit)), [shown, limit]);
    const chosen = useMemo(() => (picked ? items.filter(item => picked.has(item.id)) : []), [items, picked]);
    const allPicked = shown.length > 0 && shown.every(item => picked?.has(item.id));

    const stop = () => { setPicked(null); setAsking(null); };
    const start = useCallback((first?: AlbumItem) => { setNotice(""); setPicked(new Set(first ? [first.id] : [])); }, []);
    const tap = (item: AlbumItem) => {
        if (!picked) { setOpen(item); return; }
        const next = new Set(picked);
        if (!next.delete(item.id)) next.add(item.id);
        setPicked(next);
    };
    const toggleAll = () => {
        const next = new Set(picked);
        for (const item of shown) if (allPicked) next.delete(item.id); else next.add(item.id);
        setPicked(next);
    };
    const ask = async () => {
        if (busy || chosen.length === 0) return;
        setBusy(true);
        setNotice("");
        try { setAsking({ words: countWords(chosen), bytes: await albumBytes(sessionId, new Set(chosen.map(item => item.id))) }); } finally { setBusy(false); }
    };
    const remove = async () => {
        const words = asking?.words ?? "";
        setAsking(null);
        setBusy(true);
        setNotice("正在刪除…");
        try {
            const result = await deleteAlbumMedia(sessionId, new Set(chosen.map(item => item.id)));
            setNotice([
                result.failed ? `刪了 ${result.deleted} 個，${result.failed} 個沒刪成，等一下再試` : `已刪除 ${words}`,
                result.freedBytes > 0 ? `空出約 ${formatBytes(result.freedBytes)}` : "",
                result.kept ? `${result.kept} 個檔案別處還在用，那邊照樣看得到` : "",
            ].filter(Boolean).join("，"));
            setItems(listAlbum(sessionId));
            setPicked(null);
        } catch {
            setNotice("手機資料讀不完整，這次沒有刪，等一下再試");
        } finally {
            setBusy(false);
        }
    };

    const size = asking && asking.bytes > 0 ? `大約 ${formatBytes(asking.bytes)}，` : "";
    return (
        <div className="chat-info-sub chat-album">
            <PageShell
                title={picked ? (chosen.length ? `已選 ${chosen.length} 個` : "選擇") : "照片和影片"}
                leftAction={
                    <button type="button" className="page-back-btn" disabled={busy && Boolean(picked)} aria-label={picked ? "取消選擇" : "關閉"} onClick={picked ? stop : onClose}>
                        <X size={22} strokeWidth={1.5} />
                    </button>
                }
                rightAction={picked ? (
                    <button type="button" className="chat-album-act" data-danger="" disabled={busy || chosen.length === 0} onClick={() => void ask()}>刪除</button>
                ) : items.length > 0 ? (
                    <button type="button" className="chat-album-act" onClick={() => start()}>選擇</button>
                ) : undefined}
            >
                {items.length > 0 && (
                    <div className="chat-album-bar">
                        <div className="chat-album-filter" role="group" aria-label="看哪一種">
                            {FILTERS.map(([value, text]) => (
                                <button key={value} type="button" aria-pressed={filter === value} onClick={() => { setFilter(value); setLimit(STEP); }}>{text}</button>
                            ))}
                        </div>
                        {picked && shown.length > 0 && <button type="button" className="chat-album-all" onClick={toggleAll}>{allPicked ? "全部不選" : "全選"}</button>}
                    </div>
                )}
                {notice && <p className="chat-album-notice" role="status">{notice}</p>}
                {shown.length === 0 ? (
                    <div className="chat-album-empty">
                        <span className="menu-label">{EMPTY[filter]}</span>
                        <span className="menu-desc">你們傳過的會收在這裡</span>
                    </div>
                ) : (
                    <AfterPaint>
                        {shelf && months.map(month => (
                            <section key={month.key} className="chat-album-month">
                                <h3>{month.title}</h3>
                                <div className="chat-album-grid">
                                    {month.items.map(item => (
                                        <AlbumCell key={item.id} item={item} shelf={shelf} selecting={Boolean(picked)} selected={Boolean(picked?.has(item.id))} onOpen={tap} onHold={start} />
                                    ))}
                                </div>
                            </section>
                        ))}
                        {limit < shown.length && <MoreWhenNear key={limit} onNear={() => setLimit(value => value + STEP)} />}
                    </AfterPaint>
                )}
                {asking && (
                    <ConfirmDialog
                        title={`刪除 ${asking.words}？`}
                        message={`${size}刪掉就不能復原。\n只刪檔案，訊息和對話都會留著。`}
                        icon={AlertCircle}
                        variant="danger"
                        confirmLabel="刪除"
                        onConfirm={() => void remove()}
                        onCancel={() => setAsking(null)}
                    />
                )}
            </PageShell>
            {open && <AlbumPreview item={open} onJump={() => { const id = open.id; setOpen(null); onJump(id); }} onClose={() => setOpen(null)} />}
        </div>
    );
}
