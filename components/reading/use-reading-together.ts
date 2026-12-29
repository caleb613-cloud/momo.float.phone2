"use client";
// 共讀紀錄的計時：看書畫面開著、有選陪讀角色時每秒看一次停在哪裡。規則都在 lib/reading-together.ts
import { useEffect, useRef, type RefObject } from "react";
import { isCharacterGone } from "@/lib/gone";
import { isReadingDiscussMessage, loadChatMessages, loadChatSessions, type ChatMessage } from "@/lib/chat-storage";
import { hasAnnotationBy, loadBooks } from "@/lib/reading-storage";
import { isReadingCompanionPicked, pageSpot, pdfSpot, ReadingSession, recordReadingTogether, scrollSpot, type ReadingSpot, type ScrollBlock } from "@/lib/reading-together";
import type { Book, BookChapter, ReadingAnnotation, ReadingMark } from "@/lib/reading-types";

export type ReadingPlace = {
    book: Book;
    companionId: string | null;
    chapters: BookChapter[];
    chapterIndex: number;
    annotations: ReadingAnnotation[];
    /** 她自己的劃線和批註 */
    marks: ReadingMark[];
    body: RefObject<HTMLDivElement | null>;
    mode: "pdf" | "page" | "scroll" | "vertical";
    /** 從 1 開始 */
    pdfPage: number;
    /** 從 0 開始；這一章還沒排好版時 pages 給 null */
    page: number;
    pages: readonly (readonly { chapterIndex: number; paragraphIndex: number }[])[] | null;
};

export function spotNow(place: Omit<ReadingPlace, "book" | "companionId" | "annotations" | "marks">): ReadingSpot | null {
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

/** 在陪讀裡跟他聊過這本；收回的不算。以前的訊息只記書名：書架上有同名的、或這本是之後才匯入的，分不出是哪一本就不算 */
function talkedAbout(characterId: string, book: Book): boolean {
    const sameTitle = loadBooks().some(item => item.id !== book.id && item.title === book.title);
    const added = Date.parse(book.createdAt);
    const about = (msg: ChatMessage) => msg.mediaData?.readingBookId ? msg.mediaData.readingBookId === book.id
        : msg.mediaData?.readingBookTitle === book.title && !sameTitle && !(Date.parse(msg.createdAt) < added);
    return loadChatSessions().some(session => !session.isGroup && session.contactId === characterId
        && loadChatMessages(session.id).some(msg => isReadingDiscussMessage(msg) && !msg.isRetracted && about(msg)));
}

export function useReadingTogether(place: ReadingPlace): void {
    const now = useRef(place);
    useEffect(() => { now.current = place; });
    const active = Boolean(place.companionId) && place.chapters.length > 0;
    const bookId = place.book.id;
    useEffect(() => {
        if (!active) return;
        let session: ReadingSession | null = null;
        // 自動帶上的那位不算：這本書她親手選過他、在陪讀聊過、或他寫過批註，才開始計時
        let asked = "", chosen = false, waited = 0;
        const isChosen = (characterId: string, book: Book, annotations: ReadingAnnotation[]): boolean => {
            if (asked !== characterId) {
                asked = characterId; chosen = false; waited = 0;
                void hasAnnotationBy(book.id, characterId).then(has => { if (has && asked === characterId) chosen = true; }).catch(() => {});
            }
            chosen ||= isReadingCompanionPicked(characterId, book.id)
                || annotations.some(item => item.bookId === book.id && item.characterId === characterId)
                // 聊天可能很長，十秒看一次就好
                || (waited++ % 10 === 0 && talkedAbout(characterId, book));
            return chosen;
        };
        const timer = window.setInterval(() => {
            const { book, companionId, chapters, annotations, marks } = now.current;
            const spot = companionId ? spotNow(now.current) : null;
            if (!spot || !companionId || isCharacterGone(companionId) || !isChosen(companionId, book, annotations)) return;
            if (!session?.matches(companionId, book.id)) session = new ReadingSession({ characterId: companionId, bookId: book.id });
            session.tick(spot);
            const update = session.update(book.title, chapters, annotations, new Date(), marks);
            if (update) recordReadingTogether(update);
        }, 1000);
        return () => window.clearInterval(timer);
    }, [active, bookId]);
}
