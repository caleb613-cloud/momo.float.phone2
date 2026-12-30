// lib/float-raise.ts — 手機上聊天室整間搬到 document.body（Fix D），殼裡的懸浮球、音樂小窗、桌寵不管層級多高都被它蓋住。
// 聊天室開著時把這些小東西也搬出來，放在聊天室上面；聊天室自己開了彈窗、或離開聊天室，就放回殼裡。
// 只搬 DOM 節點，不重新掛載，位置和開著的面板都不會不見。桌機聊天室留在殼裡，用不到。
const PHONE = "(max-width: 500px) and (hover: none) and (pointer: coarse)";
const ROOM = ".chat-viewport[data-portal]";
const COVERS = ".modal-overlay, [role=\"dialog\"], [role=\"alertdialog\"]";

const shown = (el: Element): boolean => el.getClientRects().length > 0;

/** 現在要不要搬到聊天室上面 */
export function shouldRaise(doc: Document, phone: boolean): boolean {
    if (!phone) return false;
    const room = [...doc.querySelectorAll(ROOM)].find(shown);
    return Boolean(room) && ![...room!.querySelectorAll(COVERS)].some(shown);
}

const listeners = new Set<(raised: boolean) => void>();
let raised = false, stop: (() => void) | null = null;

function start(): () => void {
    const query = window.matchMedia(PHONE);
    let timer: number | undefined, room: Element | null = null;
    const inside = new MutationObserver(() => later());
    const check = () => {
        timer = undefined;
        const now = query.matches ? document.querySelector(ROOM) : null;
        if (now !== room) {
            inside.disconnect(); room = now;
            if (room) inside.observe(room, { childList: true, subtree: true });
        }
        const next = shouldRaise(document, query.matches);
        if (next === raised) return;
        raised = next;
        listeners.forEach(tell => tell(next));
    };
    // 回覆一個字一個字跑的時候會一直有變動：湊在一起看
    const later = () => { timer ??= window.setTimeout(check, 80); };
    const outside = new MutationObserver(later);
    outside.observe(document.body, { childList: true });
    // 聊天室開關時會在 html 上掛 chat-active
    outside.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    query.addEventListener("change", later);
    check();
    return () => { inside.disconnect(); outside.disconnect(); query.removeEventListener("change", later); window.clearTimeout(timer); raised = false; };
}

export function watchRaise(tell: (raised: boolean) => void): () => void {
    listeners.add(tell);
    stop ??= start();
    tell(raised);
    return () => { listeners.delete(tell); if (!listeners.size) { stop?.(); stop = null; } };
}
