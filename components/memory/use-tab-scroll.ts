"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * 幾個分頁共用一個捲動區：各記各的位置，第一次進去從頂端開始，回來時接著上次看到的地方。
 * owner 換了（換角色、回清單）就全部重來；ready：內容排好了沒，還沒排好先不還原。
 */
export function useTabScroll(owner: string | undefined, tab: string, shown: boolean, ready: boolean): RefObject<HTMLDivElement | null> {
    const ref = useRef<HTMLDivElement>(null);
    const saved = useRef<{ owner: string | undefined; at: Record<string, number> }>({ owner, at: {} });
    useLayoutEffect(() => {
        if (saved.current.owner !== owner) saved.current = { owner, at: {} };
        const area = ref.current;
        if (!area || !shown || !ready) return;
        const at = saved.current.at;
        area.scrollTop = at[tab] ?? 0;
        const remember = () => { at[tab] = area.scrollTop; };
        area.addEventListener("scroll", remember, { passive: true });
        return () => area.removeEventListener("scroll", remember);
    }, [owner, tab, shown, ready]);
    return ref;
}
