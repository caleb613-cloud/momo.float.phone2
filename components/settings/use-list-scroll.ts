"use client";

import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * 清單 → 內頁 → 清單時回到原本的捲動位置；進內頁、換一筆都從頂端開始。
 * 位置在清單上邊捲邊記，所以不管從哪個入口離開清單都記得到。回傳「下次回清單從頂端」。
 */
export function useListScroll(containerRef: RefObject<HTMLElement | null>, inList: boolean, activeId: string | null, ready: boolean): () => void {
    const saved = useRef(0);
    const cameFromDetail = useRef(false);
    useLayoutEffect(() => {
        const parent = containerRef.current?.closest(".page-body");
        if (!parent) return;
        parent.scrollTop = inList && cameFromDetail.current ? saved.current : 0;
        cameFromDetail.current = !inList;
        if (!inList) return;
        const remember = () => { saved.current = parent.scrollTop; };
        parent.addEventListener("scroll", remember, { passive: true });
        return () => parent.removeEventListener("scroll", remember);
    }, [containerRef, inList, activeId, ready]);
    return useCallback(() => { saved.current = 0; }, []);
}

/** 剛新增的條目捲到頁首下面：展開後很高，對齊開頭才看得到標題。頁首浮在捲動區上面，要扣掉它的高度。 */
export function scrollToSwipeItem(container: HTMLElement | null, id: string): void {
    const item = container?.querySelector(`[data-swipe-id="${CSS.escape(id)}"]`);
    const parent = item?.closest(".page-body");
    if (!item || !parent) return;
    const inset = parseFloat(getComputedStyle(parent).paddingTop) || 0;
    parent.scrollTo({ top: parent.scrollTop + item.getBoundingClientRect().top - parent.getBoundingClientRect().top - inset - 8, behavior: "smooth" });
}
