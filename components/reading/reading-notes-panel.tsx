"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, Check, Trash2 } from "lucide-react";
import { filterNotes, listNotes, type NoteFilter, type NoteItem } from "@/lib/reading-marks";
import type { BookChapter, ReadingAnnotation, ReadingMark } from "@/lib/reading-types";
import { splitBilingualText } from "@/lib/bilingual-text";
import styles from "./reading-marks.module.css";

const FILTERS: { id: NoteFilter; label: string; empty: string }[] = [
    { id: "all", label: "全部", empty: "還沒有筆記。\n長按書上的字可以劃線，\n也可以寫下自己的批註。" },
    { id: "his", label: "他的", empty: "角色還沒有寫批註。\n按下方的「請他批註」，\n他會寫在書上。" },
    { id: "mine", label: "我的", empty: "還沒有寫過批註。\n長按書上的字，選「寫批註」。" },
    { id: "line", label: "劃線", empty: "還沒有劃線。\n長按書上的字，選一個顏色。" },
    { id: "bookmark", label: "書籤", empty: "還沒有書籤。\n按標題列的書籤圖示，\n夾在正在讀的這一段。" },
];
const STEP = 120;

/** 整本書的書籤、劃線、批註。點了跳過去；刪除都交給外面先問過 */
export function ReadingNotesPanel({ annotations, marks, chapters, read, isPdf, userName, onJump, onDelete }: {
    annotations: ReadingAnnotation[] | null;
    marks: ReadingMark[];
    chapters: BookChapter[];
    read: Record<number, number>;
    isPdf: boolean;
    userName: string;
    onJump: (item: NoteItem) => void;
    /** what：問的時候怎麼稱呼這一批 */
    onDelete: (items: NoteItem[], what?: string) => void;
}) {
    const [filter, setFilter] = useState<NoteFilter>("all");
    const [who, setWho] = useState("");
    const [picking, setPicking] = useState(false);
    const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
    const [shown, setShown] = useState(STEP);
    const moreRef = useRef<HTMLDivElement>(null);
    const items = useMemo(() => listNotes(annotations ?? [], marks, chapters, read), [annotations, chapters, marks, read]);
    const people = useMemo(() => [...new Map(items.filter((item) => item.from === "his").map((item) => [item.characterId!, item.name!]))], [items]);
    const oneName = people.some(([id]) => id === who) ? who : "";
    const list = useMemo(() => filterNotes(items, filter, oneName), [filter, items, oneName]);
    const chosen = list.filter((item) => picked.has(item.id));
    const single = filter === "his" ? people.find(([id]) => id === (oneName || (people.length === 1 ? people[0][0] : ""))) : undefined;

    useEffect(() => { setShown(STEP); }, [filter, oneName]);
    // 先畫一段，快捲到底再接著畫
    useEffect(() => {
        const more = moreRef.current;
        if (!more) return;
        const watch = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) setShown((count) => count + STEP); }, { root: more.parentElement, rootMargin: "800px" });
        watch.observe(more);
        return () => watch.disconnect();
    }, [list.length, shown]);

    const toggle = (id: string) => setPicked((prev) => { const next = new Set(prev); if (!next.delete(id)) next.add(id); return next; });
    const leave = () => { setPicking(false); setPicked(new Set()); };
    const name = (item: NoteItem) => item.from === "his" ? item.name : item.from === "bookmark" ? "書籤" : item.from === "line" ? "劃線" : userName;
    let chapter = -1;
    return (
        <>
            <div className={`${styles.filters} reading-serif`} role="group" aria-label="篩選">
                {FILTERS.map((item) => <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => { setFilter(item.id); leave(); }}>{item.label}</button>)}
            </div>
            {filter === "his" && people.length > 1 && (
                <div className={`${styles.filters} reading-serif`} role="group" aria-label="哪個角色">
                    {[["", "每個人"] as [string, string], ...people].map(([id, label]) => <button key={id} type="button" aria-pressed={oneName === id} onClick={() => { setWho(id); leave(); }}>{label}</button>)}
                </div>
            )}
            {list.length > 0 && (
                <div className={styles.bar}>
                    <span>{picking ? `選了 ${chosen.length} 則` : `${list.length} 則`}</span>
                    {picking ? (
                        <span className="reading-serif">
                            <button type="button" onClick={() => setPicked(chosen.length === list.length ? new Set() : new Set(list.map((item) => item.id)))}>{chosen.length === list.length ? "全部不選" : "全選"}</button>
                            <button type="button" onClick={leave}>完成</button>
                        </span>
                    ) : <button type="button" className="reading-serif" onClick={() => setPicking(true)}>選取</button>}
                </div>
            )}
            <div className={styles.list}>
                {annotations && list.length === 0 && <div className={styles.empty}>{FILTERS.find((item) => item.id === filter)!.empty.split("\n").map((line) => <div key={line}>{line}</div>)}</div>}
                {list.slice(0, shown).map((item) => {
                    const head = item.chapterIndex !== chapter;
                    chapter = item.chapterIndex;
                    const here = head && single ? list.filter((other) => other.chapterIndex === item.chapterIndex) : [];
                    const title = chapters[item.chapterIndex]?.title || `第 ${item.chapterIndex + 1} 章`;
                    return (
                        <div key={item.id}>
                            {head && (
                                <div className={styles.chapter}>
                                    <span className="reading-serif">{title}</span>
                                    {single && !picking && <button type="button" className="reading-serif" onClick={() => onDelete(here, `${single[1]}在「${title}」寫的`)}>刪這章 {here.length} 則</button>}
                                </div>
                            )}
                            <div className={styles.row}>
                                <button type="button" className={styles.open} onClick={() => picking ? toggle(item.id) : onJump(item)}>
                                    <span className={styles.who}>
                                        {item.from === "bookmark" && <Bookmark size={12} strokeWidth={1.4} />}
                                        {item.color && <i data-color={item.color} />}
                                        <span>{name(item)}</span>
                                        {item.unread ? <em>還沒讀到</em> : item.pdfPage && isPdf ? <em>第 {item.pdfPage} 頁</em> : null}
                                    </span>
                                    {item.unread ? <span className={styles.veil} style={{ display: "block" }} aria-hidden="true" /> : (
                                        <>
                                            {item.quote && <span className={styles.quote}>{item.quote}</span>}
                                            {item.text && <span className={styles.text}>{item.from === "his" ? splitBilingualText(item.text)?.original ?? item.text : item.text}</span>}
                                        </>
                                    )}
                                </button>
                                {picking
                                    ? <button type="button" className={styles.side} role="checkbox" aria-checked={picked.has(item.id)} aria-label={`選取${name(item)}這則`} onClick={() => toggle(item.id)}><span className={styles.tick}><Check size={13} strokeWidth={2} /></span></button>
                                    : <button type="button" className={styles.side} aria-label={`刪除${name(item)}這則`} onClick={() => onDelete([item])}><Trash2 size={16} strokeWidth={1.3} /></button>}
                            </div>
                        </div>
                    );
                })}
                {shown < list.length && <div ref={moreRef} style={{ height: 1 }} />}
            </div>
            {picking && <div className={`${styles.foot} reading-serif`}><button type="button" disabled={chosen.length === 0} onClick={() => onDelete(chosen)}>刪除 {chosen.length} 則</button></div>}
        </>
    );
}
