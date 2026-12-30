// lib/reading-pick.ts — 在書頁上選字：手指下是哪個字、選到的字在畫面哪裡。不用瀏覽器自己的選取，iPhone 的系統選單才不會跳出來疊在一起
import { charRect, textsOf } from "./reading-spot";

export type PickRange = { chapterIndex: number; paragraphIndex: number; start: number; end: number };
export type PickBox = { left: number; top: number; right: number; bottom: number };

type Line = { element: HTMLElement; chapterIndex: number; paragraphIndex: number; from: number };
function readLine(element: HTMLElement): Line {
    const [chapterIndex, paragraphIndex, from] = (element.dataset.line ?? "").split(":").map(Number);
    return { element, chapterIndex, paragraphIndex, from };
}
const linesOf = (body: HTMLElement, chapterIndex: number, paragraphIndex: number) =>
    [...body.querySelectorAll<HTMLElement>(`[data-line^="${chapterIndex}:${paragraphIndex}:"]`)].map(readLine).filter((line) => line.element.offsetWidth > 0);

/** 這行裡手指碰到的字；照閱讀順序用二分找，一段幾千字也不卡 */
function charIn(line: Line, x: number, y: number, vertical: boolean): number {
    const texts = textsOf(line.element);
    const total = texts.reduce((sum, text) => sum + text.node.length, 0);
    const before = (at: number) => {
        const text = [...texts].reverse().find((item) => item.from <= at)!;
        const rect = charRect(text.node, at - text.from);
        if (vertical) return rect.left > x || (rect.right >= x && rect.bottom <= y);
        return rect.bottom < y || (rect.top <= y && rect.right <= x);
    };
    let low = 0, high = total;
    while (low < high) { const mid = (low + high) >> 1; if (before(mid)) low = mid + 1; else high = mid; }
    return line.from + Math.max(0, Math.min(total - 1, low));
}

/** 手指下的字；within 給了就只找那一段（拖到段落外面，算最近的那行） */
export function pickAt(body: HTMLElement, x: number, y: number, vertical: boolean, within?: Pick<PickRange, "chapterIndex" | "paragraphIndex">): { chapterIndex: number; paragraphIndex: number; at: number } | null {
    let line: Line | undefined;
    if (within) {
        const far = (rect: DOMRect) => Math.max(rect.top - y, y - rect.bottom, 0) + Math.max(rect.left - x, x - rect.right, 0);
        line = linesOf(body, within.chapterIndex, within.paragraphIndex).map((item) => ({ item, far: far(item.element.getBoundingClientRect()) })).sort((a, b) => a.far - b.far)[0]?.item;
    } else {
        const element = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-line]");
        if (element && body.contains(element)) line = readLine(element);
    }
    if (!line || textsOf(line.element).length === 0) return null;
    return { chapterIndex: line.chapterIndex, paragraphIndex: line.paragraphIndex, at: charIn(line, x, y, vertical) };
}

/** 選到的字在畫面上的方塊，照閱讀順序；不在畫面上回空的 */
export function boxesOf(body: HTMLElement, range: PickRange): PickBox[] {
    return linesOf(body, range.chapterIndex, range.paragraphIndex).flatMap((line) => textsOf(line.element).flatMap(({ node, from }) => {
        const start = Math.max(0, range.start - line.from - from), end = Math.min(node.length, range.end - line.from - from);
        if (start >= end) return [];
        const part = document.createRange();
        part.setStart(node, start);
        part.setEnd(node, end);
        return [...part.getClientRects()].filter((rect) => rect.width > 0.5 && rect.height > 0.5).map(({ left, top, right, bottom }) => ({ left, top, right, bottom }));
    }));
}
