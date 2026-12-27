// 聊天室捲動位置：照片晚一點才讀出來、把版面撐開時，讓畫面停在原本看的地方。只碰 scrollTop，不碰高度和鍵盤。
import { useEffect, useLayoutEffect, useState, type RefObject } from "react";

const HOLD_MS = 12_000;
const USER_MOVES = ["wheel", "touchmove", "keydown"] as const;

/** 停在最底嗎：離底很近就是；她自己往上捲才算離開。照片換上來時會先縮再撐開，位置跟著變不是她捲的 */
export function nextAtBottom(was: boolean, lastTop: number, top: number, distance: number, byUser: boolean): boolean {
    if (distance < 24) return true;
    return byUser && top < lastTop - 1 ? false : was;
}

/** 程式要帶去看舊訊息（跳到搜尋結果、載入更多）之前先說一聲，免得又被拉回最底 */
const LEAVE_BOTTOM = "chat-leave-bottom";
export const leaveBottom = (list: HTMLElement): void => { list.dispatchEvent(new Event(LEAVE_BOTTOM)); };
/** 手指放開後還會滑一段 */
const USER_WINDOW_MS = 1500;

/** 現在畫面上真的那個捲動區。聊天室剛打開時外框會整個換掉一次，只在一開始綁的監聽會留在舊的上面 */
export function useScrollElement(scrollRef: RefObject<HTMLDivElement | null>): HTMLDivElement | null {
    const [element, setElement] = useState<HTMLDivElement | null>(null);
    useLayoutEffect(() => { if (scrollRef.current !== element) setElement(scrollRef.current); });
    return element;
}

/** 圖片、貼圖讀完會撐高或縮小：本來就停在最底的，讀完還是停在最底 */
export function useKeepBottomOnImageLoad(list: HTMLDivElement | null): void {
    useEffect(() => {
        if (!list) return;
        let atBottom = true, last = list.scrollTop, movedAt = -Infinity;
        const onMove = () => { movedAt = performance.now(); };
        const onLeave = () => { atBottom = false; };
        const stick = () => { if (!atBottom) return; list.scrollTop = list.scrollHeight; last = list.scrollTop; };
        const onScroll = () => { atBottom = nextAtBottom(atBottom, last, list.scrollTop, list.scrollHeight - list.scrollTop - list.clientHeight, performance.now() - movedAt < USER_WINDOW_MS); last = list.scrollTop; };
        const onLoad = (event: Event) => {
            if (!atBottom || !(event.target instanceof HTMLImageElement)) return;
            stick();
            window.requestAnimationFrame(stick);
        };
        const moves = [...USER_MOVES, "pointerdown"];
        moves.forEach(name => list.addEventListener(name, onMove, { passive: true }));
        list.addEventListener(LEAVE_BOTTOM, onLeave);
        list.addEventListener("scroll", onScroll, { passive: true });
        list.addEventListener("load", onLoad, true);
        return () => {
            moves.forEach(name => list.removeEventListener(name, onMove));
            list.removeEventListener(LEAVE_BOTTOM, onLeave);
            list.removeEventListener("scroll", onScroll);
            list.removeEventListener("load", onLoad, true);
        };
    }, [list]);
}

/**
 * 載入更早的訊息之後，row 上面的東西大小一變就 restore 一次。
 * 她自己捲動、或過了一陣子就停（done）。回傳的函式是提早停。
 */
export function holdRowPosition(list: HTMLElement, row: HTMLElement, restore: () => void, done: () => void): () => void {
    let frame = 0;
    const again = () => { restore(); if (!frame) frame = window.requestAnimationFrame(() => { frame = 0; restore(); }); };
    const above = Array.from(list.children).filter(child => !child.contains(row) && Boolean(child.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING));
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(again);
    above.forEach(child => observer?.observe(child));
    const onLoad = (event: Event) => { if (event.target instanceof HTMLImageElement) again(); };
    list.addEventListener("load", onLoad, true);
    const timer = window.setTimeout(done, HOLD_MS);
    USER_MOVES.forEach(name => list.addEventListener(name, done, { passive: true }));
    return () => {
        observer?.disconnect();
        list.removeEventListener("load", onLoad, true);
        window.clearTimeout(timer);
        if (frame) window.cancelAnimationFrame(frame);
        USER_MOVES.forEach(name => list.removeEventListener(name, done));
    };
}
