// lib/bubble-fit.ts — 文字泡泡換行後，寬度貼著最長的那一行。
// CSS 的 fit-content 一換行就撐在最大寬度；標點不能放行首，「產」。」會整組掉到下一行，右邊就空出兩三個字。
// 這裡量出每一行的右緣，把泡泡縮到最長那行（只差不到兩個字就不縮）；其他行只差一點的，用左右對齊補滿。
// 縮的只是空白，不會多換行，高度不變，捲動位置不動。只在內容或寬度變了才量，捲動時不做事。

const BUBBLES = ":is(.chat-bubble-role-user, .chat-bubble-role-assistant):is([data-msg-id], .chat-stream-bubble):not(.chat-bubble-media, [data-media])";
/** 有這些的照原本：程式碼、表格、圖片、引用、編輯中的輸入框、外掛畫面 */
const KEEP = "pre, table, img, picture, video, audio, canvas, iframe, textarea, input, select, details, blockquote, hr, svg";
/** 差超過幾個字就不撐滿（長網址掉到下一行時，硬撐會把字拉得很開） */
const MAX_STRETCH_EM = 3.4;
/** 最長那行離最大寬度不到這麼多字：不縮，連著幾則的右緣才會齊（「你。」整組掉下去時只差一個字） */
const KEEP_FULL_EM = 2;

export type LineBox = { left: number; right: number; top: number; bottom: number; /** 後面是自動換行（不是段落結尾） */ wraps: boolean };

/** 同一行的字框併起來，算最長的右緣，和自動換行的那幾行能不能補滿；edge 是最大寬度時字能排到的右緣，full＝維持最大寬度 */
export function measureLines(boxes: LineBox[], em: number, edge = Infinity): { right: number; justify: boolean; full: boolean } | null {
    const lines: LineBox[] = [];
    for (const box of boxes) {
        const middle = (box.top + box.bottom) / 2;
        const line = lines.find(item => middle > item.top && middle < item.bottom);
        if (!line) { lines.push({ ...box }); continue; }
        if (box.right >= line.right) line.wraps = box.wraps;
        line.left = Math.min(line.left, box.left);
        line.right = Math.max(line.right, box.right);
        line.top = Math.min(line.top, box.top);
        line.bottom = Math.max(line.bottom, box.bottom);
    }
    if (lines.length < 2) return null;
    const right = Math.max(...lines.map(line => line.right));
    const wrapped = lines.filter(line => line.wraps);
    const fills = (to: number) => wrapped.length > 0 && wrapped.every(line => to - line.right <= em * MAX_STRETCH_EM);
    // 補得滿才維持最大寬度，不然右邊會空一塊
    const full = edge - right < em * KEEP_FULL_EM && fills(edge);
    return { right, justify: full || fills(right), full };
}

/** 這段字屬於哪個段落（往外找到第一個不是行內的） */
function blockOf(element: Element | null): Element | null {
    let at = element;
    while (at && getComputedStyle(at).display.startsWith("inline")) at = at.parentElement;
    return at;
}

type Fit = { bubble: HTMLElement; width: number; justify: boolean };

function read(bubble: HTMLElement): Fit | null {
    if (!bubble.offsetWidth || bubble.querySelector(KEEP)) return null;
    const style = getComputedStyle(bubble);
    if (!/^(start|left|justify)$/.test(style.textAlign)) return null; // 使用者自己置中、靠右的照她的
    const outer = bubble.getBoundingClientRect();
    const scale = outer.width / bubble.offsetWidth || 1; // 進場動畫縮放中也量得準
    const boxes: LineBox[] = [];
    const range = document.createRange();
    const nodes = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    /** 上一段字的最後一框、它在哪個段落；後面接著同段的字（例如網址），那一行也是自動換行 */
    let tail: { box: LineBox; block: Element | null } | null = null;
    while (nodes.nextNode()) {
        const node = nodes.currentNode;
        if (node instanceof Element) { if (node.tagName === "BR") tail = null; continue; }
        if (!node.nodeValue?.trim() || node.parentElement?.closest("style, script")) continue;
        const block = blockOf(node.parentElement);
        if (tail && tail.block === block) tail.box.wraps = true;
        range.selectNodeContents(node);
        const rects = [...range.getClientRects()].filter(rect => rect.width > 0);
        rects.forEach((rect, i) => boxes.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, wraps: i < rects.length - 1 }));
        tail = rects.length > 0 ? { box: boxes[boxes.length - 1], block } : tail;
    }
    for (const inline of bubble.querySelectorAll("code, button")) {
        for (const rect of inline.getClientRects()) boxes.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, wraps: false });
    }
    const after = parseFloat(style.paddingRight) + parseFloat(style.borderRightWidth);
    const lines = measureLines(boxes, parseFloat(style.fontSize) * scale, outer.right - after * scale);
    if (!lines) return null;
    const width = (lines.right - outer.left) / scale + after;
    if (lines.full || !(width > 0) || width > bubble.offsetWidth) return { bubble, width: 0, justify: lines.justify };
    return { bubble, width: Math.ceil(width * 2) / 2, justify: lines.justify };
}

function clear(bubble: HTMLElement): void {
    bubble.style.removeProperty("width");
    bubble.removeAttribute("data-fit");
}

/** 先全部放開、再全部量、最後全部寫，瀏覽器只排版兩次 */
function fit(bubbles: Iterable<HTMLElement>): void {
    const list = [...bubbles].filter(bubble => bubble.isConnected);
    list.forEach(clear);
    for (const found of list.map(read)) {
        if (!found) continue;
        if (found.width) found.bubble.style.width = `${found.width}px`;
        found.bubble.setAttribute("data-fit", found.justify ? "full" : "");
    }
}

/** 掛在訊息清單上，回傳收掉的函式 */
export function trackBubbleFit(list: HTMLElement): () => void {
    const settled = new WeakMap<HTMLElement, string>();
    const sizeOf = (bubble: HTMLElement) => `${bubble.offsetWidth}x${bubble.offsetHeight}`;
    const run = (bubbles: Set<HTMLElement>) => {
        if (bubbles.size === 0) return;
        fit(bubbles);
        for (const bubble of bubbles) settled.set(bubble, sizeOf(bubble));
    };
    let listWidth = 0;
    // 字級、字型、樣式、翻譯展開：泡泡大小會變；聊天室寬度變了就全部重來
    const resized = new ResizeObserver(entries => {
        const changed = new Set<HTMLElement>();
        for (const { target } of entries) {
            const element = target as HTMLElement;
            if (element === list) {
                if (!list.clientWidth || list.clientWidth === listWidth) continue;
                listWidth = list.clientWidth;
                for (const bubble of list.querySelectorAll<HTMLElement>(BUBBLES)) changed.add(bubble);
            } else if (element.offsetWidth && settled.get(element) !== sizeOf(element)) changed.add(element);
        }
        run(changed);
    });
    const add = (bubble: HTMLElement, into: Set<HTMLElement>) => { into.add(bubble); resized.observe(bubble); };
    // 新訊息、改過的字、逐字出現：在畫出來之前就量好，不會先寬再縮
    const edited = new MutationObserver(records => {
        const changed = new Set<HTMLElement>();
        for (const record of records) {
            const holder = (record.target instanceof Element ? record.target : record.target.parentElement)?.closest<HTMLElement>(BUBBLES);
            if (holder) add(holder, changed);
            for (const node of record.addedNodes) {
                if (!(node instanceof HTMLElement)) continue;
                if (node.matches(BUBBLES)) add(node, changed);
                for (const bubble of node.querySelectorAll<HTMLElement>(BUBBLES)) add(bubble, changed);
            }
            for (const node of record.removedNodes) {
                if (!(node instanceof HTMLElement) || node.isConnected) continue;
                if (node.matches(BUBBLES)) resized.unobserve(node);
                for (const bubble of node.querySelectorAll<HTMLElement>(BUBBLES)) resized.unobserve(bubble);
            }
        }
        run(changed);
    });
    const first = new Set<HTMLElement>();
    for (const bubble of list.querySelectorAll<HTMLElement>(BUBBLES)) add(bubble, first);
    listWidth = list.clientWidth;
    run(first);
    resized.observe(list);
    edited.observe(list, { childList: true, characterData: true, subtree: true });
    return () => {
        resized.disconnect();
        edited.disconnect();
        for (const bubble of list.querySelectorAll<HTMLElement>("[data-fit]")) clear(bubble);
    };
}
