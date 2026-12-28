// lib/reading-marks.ts — 她自己的劃線、批註、書籤：位置核對、畫在字上、給角色看的字、清單。沒有存檔，存在 reading-storage
import { clipText } from "./clip-text";
import type { ReadingAnnotation, ReadingMark, ReadingMarkColor } from "./reading-types";

export const MARK_COLORS: { id: ReadingMarkColor; label: string }[] = [
    { id: "apricot", label: "杏色" },
    { id: "sage", label: "綠色" },
    { id: "sky", label: "藍色" },
    { id: "rose", label: "粉色" },
];

const short = (text: string, max: number) => { const line = text.replace(/\s+/g, " ").trim(); return line.length > max ? `${clipText(line, max - 1)}…` : line; };

/** 現在那段原文裡在第幾個字；書重新匯入、字挪過就照原文找最近的，找不到回 null */
export function locateMark(mark: ReadingMark, paragraph: string | undefined): { start: number; end: number } | null {
    if (paragraph === undefined) return null;
    if (mark.kind === "bookmark") return { start: Math.min(mark.start, paragraph.length), end: mark.start };
    if (!mark.quote) return null;
    if (paragraph.slice(mark.start, mark.end) === mark.quote) return { start: mark.start, end: mark.end };
    let best = -1;
    for (let at = paragraph.indexOf(mark.quote); at >= 0; at = paragraph.indexOf(mark.quote, at + 1)) if (best < 0 || Math.abs(at - mark.start) < Math.abs(best - mark.start)) best = at;
    return best < 0 ? null : { start: best, end: best + mark.quote.length };
}

export type PlacedMark = { mark: ReadingMark; start: number; end: number };
/** 每一段有哪些劃線、批註，key 是「章:段」 */
export function placeMarks(marks: readonly ReadingMark[], chapters: readonly { paragraphs: string[] }[]): Map<string, PlacedMark[]> {
    const out = new Map<string, PlacedMark[]>();
    for (const mark of marks) {
        if (mark.kind !== "text") continue;
        const at = locateMark(mark, chapters[mark.chapterIndex]?.paragraphs[mark.paragraphIndex]);
        if (!at) continue;
        const key = `${mark.chapterIndex}:${mark.paragraphIndex}`;
        out.set(key, [...(out.get(key) ?? []), { mark, ...at }]);
    }
    return out;
}

/** 一行字切成幾塊，每塊知道自己在哪條劃線裡；疊在一起時後劃的在上面 */
export function cutByMarks(from: number, to: number, placed: readonly PlacedMark[]): { from: number; to: number; mark: ReadingMark | null }[] {
    const here = placed.filter((item) => item.start < to && item.end > from);
    if (here.length === 0) return [{ from, to, mark: null }];
    const edges = [...new Set([from, to, ...here.flatMap((item) => [Math.max(from, item.start), Math.min(to, item.end)])])].sort((a, b) => a - b);
    return edges.slice(1).map((end, i) => ({ from: edges[i], to: end, mark: here.filter((item) => item.start < end && item.end > edges[i]).at(-1)?.mark ?? null }));
}

/** 新劃的跟舊的疊在一起：只有顏色的併成一條，寫過批註的留著 */
export function mergeHighlight(next: ReadingMark, placed: readonly PlacedMark[], paragraph: string): { mark: ReadingMark; replaced: string[] } {
    let { start, end } = next;
    const replaced: string[] = [];
    for (let found = true; found;) {
        found = false;
        for (const item of placed) {
            if (item.mark.id === next.id || item.mark.content || replaced.includes(item.mark.id) || item.start >= end || item.end <= start) continue;
            replaced.push(item.mark.id);
            start = Math.min(start, item.start);
            end = Math.max(end, item.end);
            found = true;
        }
    }
    return { mark: { ...next, start, end, quote: paragraph.slice(start, end) }, replaced };
}

/** 長按時先選到標點為止的一小句；按在標點上就選它前面那句 */
export function clauseAt(paragraph: string, at: number): { start: number; end: number } {
    const stop = /[，。、；：！？,.;:!?…—\s「」『』（）()《》“”]/;
    const chars = Array.from({ length: paragraph.length }, (_, i) => stop.test(paragraph[i]));
    const pressed = Math.max(0, Math.min(paragraph.length - 1, at));
    const before = chars.lastIndexOf(false, pressed), after = chars.indexOf(false, pressed);
    if (before < 0 && after < 0) return wholeRange(paragraph, pressed, pressed + 1);
    const spot = before >= 0 ? before : after;
    let start = spot, end = spot + 1;
    while (start > 0 && !chars[start - 1]) start -= 1;
    while (end < paragraph.length && !chars[end]) end += 1;
    return wholeRange(paragraph, start, end);
}
/** 不把表情符號切成兩半 */
export function wholeRange(paragraph: string, start: number, end: number): { start: number; end: number } {
    const low = (i: number) => { const code = paragraph.charCodeAt(i); return code >= 0xdc00 && code <= 0xdfff; };
    return { start: start > 0 && low(start) ? start - 1 : start, end: end < paragraph.length && low(end) ? end + 1 : end };
}

/** 一則劃線或批註寫成一句 */
export function markLine(mark: ReadingMark, quoteMax: number, noteMax = 200): string {
    const quote = `「${short(mark.quote, quoteMax)}」`;
    return mark.content ? `在${quote}寫了批註：${short(mark.content, noteMax)}` : `劃了${quote}`;
}

const PROMPT_MARKS = 20;
const PROMPT_CHARS = 1200;
/**
 * 給角色看的：這次那段範圍內她劃的、寫的。寫過批註的先留，再留最近的；照書裡的順序列。
 * numberOf 回這段在這次正文裡的編號，不在範圍裡回 0。
 */
export function marksForPrompt(marks: readonly ReadingMark[], userName: string, numberOf: (chapterIndex: number, paragraphIndex: number) => number): string {
    const near = marks.flatMap((mark) => { const no = mark.kind === "text" ? numberOf(mark.chapterIndex, mark.paragraphIndex) : 0; return no > 0 ? [{ mark, no, line: `- 第 ${no} 段，${userName}${markLine(mark, 60)}` }] : []; });
    const order = [...near].sort((a, b) => Number(Boolean(b.mark.content)) - Number(Boolean(a.mark.content)) || (a.mark.createdAt < b.mark.createdAt ? 1 : -1));
    const kept = new Set<string>();
    let chars = 0;
    for (const item of order) {
        if (kept.size >= PROMPT_MARKS || chars + item.line.length > PROMPT_CHARS) break;
        kept.add(item.mark.id);
        chars += item.line.length;
    }
    if (kept.size === 0) return "";
    return [
        `${userName}自己在書上劃的線、寫的批註（不是你寫的，只能看，禁止修改或刪除）：`,
        ...near.filter((item) => kept.has(item.mark.id)).sort((a, b) => a.no - b.no || a.mark.start - b.mark.start).map((item) => item.line),
        `這些是${userName}對書的看法，可以回應，也可以不提。禁止當成${userName}生活裡發生的事；回應時禁止透露後面還沒讀到的內容。`,
    ].join("\n");
}

// ── 目錄抽屜的清單 ──

export type NoteFilter = "all" | "his" | "mine" | "line" | "bookmark";
export type NoteItem = {
    id: string;
    from: "his" | "mine" | "line" | "bookmark";
    chapterIndex: number;
    paragraphIndex: number;
    offset: number;
    /** 那段開頭幾個字，或她劃到的字 */
    quote: string;
    text: string;
    characterId?: string;
    name?: string;
    color?: ReadingMarkColor;
    pdfPage?: number;
    /** 角色寫在還沒讀到的段落：先遮著 */
    unread: boolean;
};

/** 讀到哪：每一章讀到第幾段。沒有紀錄的章節，照現在的位置算前面都讀過 */
export function hasRead(read: Record<number, number> | undefined, chapterIndex: number, paragraphIndex: number): boolean {
    return paragraphIndex <= (read?.[chapterIndex] ?? -1);
}
/** 舊進度沒有 read：之前的章都算讀過，這一章讀到現在這段的前一段 */
export function readFromPlace(chapters: readonly { paragraphs: string[] }[], chapterIndex: number, paragraphIndex: number): Record<number, number> {
    const out: Record<number, number> = {};
    chapters.forEach((chapter, index) => { if (index < chapterIndex) out[index] = Math.max(0, chapter.paragraphs.length - 1); });
    if (paragraphIndex > 0) out[chapterIndex] = paragraphIndex - 1;
    return out;
}

export function listNotes(annotations: readonly ReadingAnnotation[], marks: readonly ReadingMark[], chapters: readonly { paragraphs: string[] }[], read: Record<number, number> | undefined): NoteItem[] {
    const opening = (chapterIndex: number, paragraphIndex: number) => short(chapters[chapterIndex]?.paragraphs[paragraphIndex] ?? "", 24);
    const his: NoteItem[] = annotations.map((item) => ({
        id: item.id, from: "his", chapterIndex: item.chapterIndex, paragraphIndex: item.paragraphIndex, offset: 0,
        quote: opening(item.chapterIndex, item.paragraphIndex), text: item.content, characterId: item.characterId, name: item.characterName,
        unread: !hasRead(read, item.chapterIndex, item.paragraphIndex),
    }));
    const mine: NoteItem[] = marks.map((mark) => {
        const at = locateMark(mark, chapters[mark.chapterIndex]?.paragraphs[mark.paragraphIndex]);
        return {
            id: mark.id, from: mark.kind === "bookmark" ? "bookmark" : mark.content ? "mine" : "line",
            chapterIndex: mark.chapterIndex, paragraphIndex: mark.paragraphIndex, offset: at?.start ?? 0,
            quote: short(mark.quote, 40), text: mark.content ?? "", color: mark.color, pdfPage: mark.pdfPage, unread: false,
        };
    });
    return [...his, ...mine].sort((a, b) => a.chapterIndex - b.chapterIndex || (a.pdfPage ?? 0) - (b.pdfPage ?? 0) || a.paragraphIndex - b.paragraphIndex || a.offset - b.offset);
}

/** 劃線這一格也列「有劃線又寫了批註」的 */
export const filterNotes = (items: readonly NoteItem[], filter: NoteFilter, characterId?: string): NoteItem[] =>
    items.filter((item) => filter === "all" || (filter === "line" ? Boolean(item.color) : item.from === filter) && (filter !== "his" || !characterId || item.characterId === characterId));
