// lib/reading-types.ts — Type definitions for the Reading (閱讀) feature.

import type { ReadingSpot } from "./reading-spot";

export type Book = {
    id: string;
    title: string;
    author?: string;
    format: "txt" | "epub" | "pdf";
    totalChapters: number;
    createdAt: string;
};

/** EPUB 註腳/註釋：錨點在某段落的字元位置，點選彈浮窗顯示 text */
export type ChapterFootnote = {
    paragraphIndex: number;
    /** 錨點在該段落文字中的字元 offset（註釋標記應插入的位置） */
    offset: number;
    /** 顯示標籤，如 "1"、"[1]"、"注1" */
    label: string;
    text: string;
};

export type BookChapter = {
    id: string;
    bookId: string;
    index: number;
    title: string;
    paragraphs: string[];
    /** EPUB only: 註腳/註釋對應關係 */
    footnotes?: ChapterFootnote[];
    /** PDF only: synthetic page chunk start (1-based) */
    pageStart?: number;
    /** PDF only: synthetic page chunk end (1-based) */
    pageEnd?: number;
    /** PDF only: page number (1-based) for each paragraph */
    paragraphPages?: number[];
    /** PDF only: vertical position (0-1 ratio) within page for each paragraph */
    paragraphYPositions?: number[];
};

export type ReadingProgress = {
    bookId: string;
    chapterIndex: number;
    scrollPosition: number;
    companionCharacterId?: string;
    progressFraction?: number;
    progressCurrent?: number;
    progressTotal?: number;
    progressScope?: "book" | "chapter";
    /** 儲存進度時的閱讀模式；滾動模式下 scrollPosition 存的是章節內滾動比例(0-1) */
    readingMode?: "page" | "scroll";
    /** 豎排的比例是在批註紙條跟著內容高低之後存的；沒有這個的是舊排法，開書時換算 */
    shortSlips?: boolean;
    /** 讀到哪一段的哪個字；換過字的大小、行距、直橫排後照這個找回原處。舊進度沒有 */
    spot?: ReadingSpot;
    lastReadAt: string;
};

export type ReadingAnnotation = {
    id: string;
    bookId: string;
    chapterIndex: number;
    paragraphIndex: number;
    characterId: string;
    characterName: string;
    content: string;
    createdAt: string;
};
