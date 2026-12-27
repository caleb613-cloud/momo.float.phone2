"use client";

// 聊天室的日期：每天第一則上面一顆，往上捲的時候頂端浮著目前看到的那一天。
import { useEffect, useRef, useState, type RefObject } from "react";

/** 今天是哪一天；過了午夜、或從背景回來時會變，日期標籤跟著換字 */
export function useTodayKey(): string {
    const [key, setKey] = useState(() => new Date().toDateString());
    useEffect(() => {
        let timer = 0;
        const update = () => {
            window.clearTimeout(timer);
            const now = new Date();
            setKey(now.toDateString());
            timer = window.setTimeout(update, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 500);
        };
        update();
        document.addEventListener("visibilitychange", update);
        return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", update); };
    }, []);
    return key;
}

const SHOW_MS = 1200;
/** 捲到離底這麼近就是在看最新的，不用提示日期（剛開聊天室、自動捲到底也算） */
const NEAR_BOTTOM = 40;

/** 只有自己重畫，不動訊息列表。疊在訊息列表上面，樣子照列表裡的日期（使用者自己設過的顏色也一樣）。 */
export function ChatFloatingDay({ scrollRef }: { scrollRef: RefObject<HTMLDivElement | null> }) {
    const [label, setLabel] = useState("");
    const [shown, setShown] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const list = scrollRef.current;
        if (!list) return;
        let frame = 0, timer = 0;
        const update = () => {
            frame = 0;
            window.clearTimeout(timer);
            if (list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_BOTTOM) { setShown(false); return; }
            const listTop = list.getBoundingClientRect().top;
            let line = listTop;
            for (const bar of list.parentElement?.querySelectorAll(":scope > .page-header, :scope > .chat-reply-hold-banner, :scope > .chat-plugin-header") ?? []) {
                line = Math.max(line, bar.getBoundingClientRect().bottom);
            }
            let current: HTMLElement | null = null, near = false;
            for (const stamp of list.querySelectorAll<HTMLElement>("[data-day-stamp]")) {
                const { top, bottom } = stamp.getBoundingClientRect();
                if (bottom < line) { current = stamp; continue; }
                near = top < line + 44;
                break;
            }
            const pill = ref.current?.firstElementChild;
            if (current && pill instanceof HTMLElement && ref.current) {
                ref.current.style.top = `${Math.round(line - listTop + 10)}px`;
                const look = getComputedStyle(current);
                for (const name of ["color", "text-shadow", "font-family"]) pill.style.setProperty(name, look.getPropertyValue(name), "important");
                setLabel(current.textContent ?? "");
            }
            setShown(!!current && !near);
            timer = window.setTimeout(() => setShown(false), SHOW_MS);
        };
        const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(update); };
        list.addEventListener("scroll", onScroll, { passive: true });
        return () => {
            list.removeEventListener("scroll", onScroll);
            window.clearTimeout(timer);
            if (frame) window.cancelAnimationFrame(frame);
        };
    }, [scrollRef]);
    return (
        <div ref={ref} className="chat-day-float" aria-hidden="true" {...(shown ? { "data-shown": "" } : {})}>
            <span className="chat-sys-msg chat-day-stamp">{label}</span>
        </div>
    );
}

/** 圖片、貼圖讀完會撐高或縮小：本來就停在最底的，讀完還是停在最底 */
export function useKeepBottomOnImageLoad(scrollRef: RefObject<HTMLDivElement | null>): void {
    useEffect(() => {
        const list = scrollRef.current;
        if (!list) return;
        let atBottom = true;
        const onScroll = () => { atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 24; };
        const onLoad = (event: Event) => {
            if (!atBottom || !(event.target instanceof HTMLImageElement)) return;
            const stick = () => { list.scrollTop = list.scrollHeight; };
            stick();
            window.requestAnimationFrame(stick);
        };
        list.addEventListener("scroll", onScroll, { passive: true });
        list.addEventListener("load", onLoad, true);
        return () => { list.removeEventListener("scroll", onScroll); list.removeEventListener("load", onLoad, true); };
    }, [scrollRef]);
}
