"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { trackBubbleFit } from "@/lib/bubble-fit";
import { trackRoomWidth } from "@/lib/chat-room-art";

/** 聊天室外層上的記號：使用者的顏色、背景圖的玻璃種類。柔焦底（data-photo-mist）要跟桌布對位置，這裡不帶 */
const MARKS = ["data-room-art", "data-own", "data-room-back", "data-room-image", "data-room-own", "data-has-bg-image", "data-photo-tone"];
/** 聊天資訊整頁換過的顏色變數：照聊天室當下算出來的值放回去 */
const COLORS = ["text-title", "text", "icon", "icon-active", "on-active", "panel", "panel-border", "card", "card-border", "input", "input-border", "header-bg", "page-body-bg", "success", "danger"].map(name => `--c-${name}`);

/** 查詢聊天記錄的訊息：放進跟聊天室一樣的外層，泡泡、卡片、頭像就直接吃聊天室那一套樣式，不另外寫一份。
 *  版面（捲動、高度、底）照查詢頁自己的，在 styles/chat-info-art.css。 */
export function ChatHistoryRoom({ sessionId, children }: { sessionId: string; children: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const room = el.closest(".chat-settings-layer")?.parentElement?.querySelector<HTMLElement>(`:scope > .chat-room-wrapper.session-${CSS.escape(sessionId)}`);
        const copy = () => {
            for (const name of MARKS) {
                const value = room?.getAttribute(name) ?? (name === "data-room-art" ? "" : null);
                if (value === null) el.removeAttribute(name);
                else el.setAttribute(name, value);
            }
            if (!room) return;
            const colors = getComputedStyle(room);
            for (const name of COLORS) el.style.setProperty(name, colors.getPropertyValue(name));
            for (const name of [...room.style]) {
                if (name.startsWith("--") && name !== "--room-width") el.style.setProperty(name, room.style.getPropertyValue(name));
            }
        };
        copy();
        const observer = new MutationObserver(copy);
        if (room) observer.observe(room, { attributes: true, attributeFilter: [...MARKS, "style"] });
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-float-theme", "data-float-dark"] });
        const stop = trackRoomWidth(el);
        const stopFit = trackBubbleFit(el);
        return () => { observer.disconnect(); stop(); stopFit(); };
    }, [sessionId]);
    return (
        <div ref={ref} className={`session-${sessionId} chat-room-wrapper chat-history-room`} data-room-art="">
            <div className="page-body">{children}</div>
        </div>
    );
}
