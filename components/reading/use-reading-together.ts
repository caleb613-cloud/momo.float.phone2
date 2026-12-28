"use client";
// 共讀紀錄的計時：看書畫面開著、有選陪讀角色時每秒看一次停在哪裡。規則都在 lib/reading-together.ts
import { useEffect, useRef, type RefObject } from "react";
import { isCharacterGone } from "@/lib/gone";
import { pageSpot, pdfSpot, ReadingSession, recordReadingTogether, scrollSpot, type ReadingSpot, type ScrollBlock } from "@/lib/reading-together";
import type { Book, BookChapter, ReadingAnnotation } from "@/lib/reading-types";

export type ReadingPlace = {
    book: Book;
    companionId: string | null;
    chapters: BookChapter[];
    chapterIndex: number;
    annotations: ReadingAnnotation[];
    body: RefObject<HTMLDivElement | null>;
    mode: "pdf" | "page" | "scroll" | "vertical";
    /** 從 1 開始 */
    pdfPage: number;
    /** 從 0 開始；這一章還沒排好版時 pages 給 null */
    page: number;
    pages: readonly (readonly { chapterIndex: number; paragraphIndex: number }[])[] | null;
};

function spotNow(place: ReadingPlace): ReadingSpot | null {
    const body = place.body.current;
    // 回到書架（畫面收起來）、切到別的 App、螢幕關掉都不算
    if (!body || document.hidden || body.clientHeight === 0 || body.closest("[data-away]")) return null;
    if (place.mode === "pdf") return pdfSpot(place.chapterIndex, place.pdfPage, place.chapters);
    if (place.mode === "page") return place.pages ? pageSpot(place.chapterIndex, place.page, place.pages) : null;
    const blocks: ScrollBlock[] = [...body.querySelectorAll<HTMLElement>("[data-chapter-index]")].flatMap(chapter => {
        const chapterIndex = Number(chapter.getAttribute("data-chapter-index"));
        return [...chapter.children].map((element, paragraphIndex) => ({ chapterIndex, paragraphIndex, rect: () => element.getBoundingClientRect() }));
    });
    return scrollSpot(blocks, body.getBoundingClientRect(), place.mode === "vertical");
}

export function useReadingTogether(place: ReadingPlace): void {
    const now = useRef(place);
    useEffect(() => { now.current = place; });
    const active = Boolean(place.companionId) && place.chapters.length > 0;
    const bookId = place.book.id;
    useEffect(() => {
        if (!active) return;
        let session: ReadingSession | null = null;
        const timer = window.setInterval(() => {
            const { book, companionId, chapters, annotations } = now.current;
            const spot = companionId ? spotNow(now.current) : null;
            if (!spot || !companionId || isCharacterGone(companionId)) return;
            if (!session?.matches(companionId, book.id)) session = new ReadingSession({ characterId: companionId, bookId: book.id });
            session.tick(spot);
            const update = session.update(book.title, chapters, annotations);
            if (update) recordReadingTogether(update);
        }, 1000);
        return () => window.clearInterval(timer);
    }, [active, bookId]);
}
