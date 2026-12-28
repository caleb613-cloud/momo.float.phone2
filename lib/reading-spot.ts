// lib/reading-spot.ts — 閱讀位置用「第幾章、第幾段、第幾個字」記，換排版後照字找回原處

export type ReadingSpot = {
    chapterIndex: number;
    paragraphIndex: number;
    /** 段落裡第幾個字（含換行） */
    offset: number;
    /** 最前面是這則批註，不是字 */
    slip?: string;
    /** 捲動時那行字離畫面起點多遠（px）；翻頁沒有 */
    shift?: number;
};

type PageItem = { kind: string; chapterIndex: number; paragraphIndex: number; charStart?: number; annotation?: { id: string } };

/** 這一頁從哪個字開始 */
export function spotOfPage(items: readonly PageItem[] | undefined): ReadingSpot | null {
    const first = items?.find((item) => item.kind !== "gap");
    if (!first) return null;
    const at = { chapterIndex: first.chapterIndex, paragraphIndex: first.paragraphIndex };
    return first.annotation ? { ...at, offset: Number.MAX_SAFE_INTEGER, slip: first.annotation.id } : { ...at, offset: first.charStart ?? 0 };
}

/** 那個字現在在第幾頁 */
export function pageOfSpot(pages: readonly (readonly PageItem[])[], spot: ReadingSpot): number {
    if (spot.slip) {
        const at = pages.findIndex((page) => page.some((item) => item.annotation?.id === spot.slip));
        if (at >= 0) return at;
    }
    let found = 0;
    for (let page = 0; page < pages.length; page += 1) {
        for (const item of pages[page]) {
            if (item.kind !== "line") continue;
            if (item.paragraphIndex > spot.paragraphIndex || (item.paragraphIndex === spot.paragraphIndex && (item.charStart ?? 0) > spot.offset)) return found;
            found = page;
        }
    }
    return found;
}

/** 以前只存第幾頁、共幾頁：總頁數一樣就照原頁，排版換過就照比例 */
export function pageFromOldCount(page: number, total: number | undefined, now: number): number {
    if (!total || total <= page || total === now) return page;
    return Math.min(Math.max(0, now - 1), Math.floor((page / total) * now));
}

/** 存進度的資料可能是舊的或壞的 */
export function readSpot(raw: unknown, chapters: readonly { paragraphs: string[] }[]): ReadingSpot | null {
    const spot = raw as Partial<ReadingSpot> | null | undefined;
    if (!spot || typeof spot !== "object") return null;
    const { chapterIndex, paragraphIndex, offset, slip, shift } = spot;
    if (!Number.isInteger(chapterIndex) || !Number.isInteger(paragraphIndex) || !Number.isFinite(offset)) return null;
    if (chapters[chapterIndex!]?.paragraphs[paragraphIndex!] === undefined) return null;
    return {
        chapterIndex: chapterIndex!, paragraphIndex: paragraphIndex!, offset: Math.max(0, offset!),
        ...(typeof slip === "string" ? { slip } : {}),
        ...(typeof shift === "number" && Number.isFinite(shift) ? { shift } : {}),
    };
}

// ── 連續捲動（橫排往下、直排往左）：直接問畫面上的字在哪 ──

/** 從畫面起點量，那塊東西從哪開始、到哪結束（px，和 scrollTop／scrollLeft 同單位） */
function measureFrom(body: HTMLElement, vertical: boolean) {
    const base = body.getBoundingClientRect();
    const zoom = base.width / body.offsetWidth || 1;
    return (rect: DOMRect) => vertical
        ? { start: (base.right - rect.right) / zoom, end: (base.right - rect.left) / zoom }
        : { start: (rect.top - base.top) / zoom, end: (rect.bottom - base.top) / zoom };
}

/** 一段的字；註釋的小字不算 */
export function textsOf(block: Element): { node: Text; from: number }[] {
    const out: { node: Text; from: number }[] = [];
    let from = 0;
    for (const line of block.matches(".reading-line") ? [block] : block.querySelectorAll(":scope > .reading-line")) {
        const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
            if (!node.length || node.parentElement?.closest(".reading-footnote-ref")) continue;
            out.push({ node, from });
            from += node.length;
        }
        from += 1;
    }
    return out;
}

export function charRect(node: Text, at: number): DOMRect {
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, Math.min(node.length, at + 1));
    // 斷行處的字可能有兩塊，取後面那塊
    const rects = range.getClientRects();
    return rects[rects.length - 1] ?? range.getBoundingClientRect();
}

const firstWhere = (count: number, ok: (index: number) => boolean) => {
    let low = 0, high = count;
    while (low < high) {
        const mid = (low + high) >> 1;
        if (ok(mid)) high = mid;
        else low = mid + 1;
    }
    return low;
};

/** 畫面最前面那行是哪個字 */
export function spotInView(body: HTMLElement, content: HTMLElement, vertical: boolean): ReadingSpot | null {
    const from = measureFrom(body, vertical);
    const blocks = [...content.querySelectorAll<HTMLElement>(".reading-scroll-block")];
    for (let index = firstWhere(blocks.length, (at) => from(blocks[at].getBoundingClientRect()).end > 1); index < blocks.length; index += 1) {
        const texts = textsOf(blocks[index]);
        const last = texts[texts.length - 1];
        if (!last || from(charRect(last.node, last.node.length - 1)).end <= 1) continue;
        const text = texts[firstWhere(texts.length, (at) => from(charRect(texts[at].node, texts[at].node.length - 1)).end > 1)];
        const at = firstWhere(text.node.length, (char) => from(charRect(text.node, char)).end > 1);
        return {
            chapterIndex: Number(blocks[index].closest("[data-chapter-index]")?.getAttribute("data-chapter-index")),
            paragraphIndex: Number(blocks[index].dataset.paragraph),
            offset: text.from + at,
            shift: from(charRect(text.node, at)).start,
        };
    }
    return null;
}

/** 那個字現在在不在畫面裡 */
export function spotShown(body: HTMLElement, content: HTMLElement, vertical: boolean, spot: Pick<ReadingSpot, "chapterIndex" | "paragraphIndex" | "offset">): boolean {
    const block = content.querySelector<HTMLElement>(`[data-chapter-index="${spot.chapterIndex}"] [data-paragraph="${spot.paragraphIndex}"]`);
    const text = block && [...textsOf(block)].reverse().find((item) => item.from <= spot.offset);
    if (!text) return false;
    const at = measureFrom(body, vertical)(charRect(text.node, Math.min(text.node.length - 1, spot.offset - text.from)));
    return at.end > 1 && at.start < (vertical ? body.clientWidth : body.clientHeight);
}

/** 捲到那個字，跟記下來的時候離畫面起點一樣遠；找不到回 false */
export function scrollToSpot(body: HTMLElement, content: HTMLElement, vertical: boolean, spot: ReadingSpot): boolean {
    const block = content.querySelector<HTMLElement>(`[data-chapter-index="${spot.chapterIndex}"] [data-paragraph="${spot.paragraphIndex}"]`);
    if (!block) return false;
    const from = measureFrom(body, vertical);
    if (spot.shift === undefined && spot.paragraphIndex === 0 && spot.offset === 0) {
        // 從翻頁換過來、又在章首：回到這一章的開頭，留原本的天頭
        if (vertical) body.scrollLeft = body.scrollWidth;
        else body.scrollTop += from(block.parentElement!.getBoundingClientRect()).start;
        return true;
    }
    const texts = textsOf(block);
    const text = [...texts].reverse().find((item) => item.from <= spot.offset);
    const start = text
        ? from(charRect(text.node, Math.min(text.node.length - 1, spot.offset - text.from))).start
        : from(block.getBoundingClientRect()).start;
    const move = start - (spot.shift ?? 12);
    if (Math.abs(move) < 0.5) return true;
    if (vertical) body.scrollLeft -= move;
    else body.scrollTop += move;
    return true;
}
