"use client";

import { useLayoutEffect, useRef } from "react";

/**
 * 從內頁返回清單時，回到剛剛捲到的位置。
 * view 是清單的名稱（換到別的清單就從頂端開始），inDetail 是正開著內頁。
 */
export function useReturnScroll<T extends HTMLElement>(view: string, inDetail: boolean) {
  const ref = useRef<T | null>(null);
  const saved = useRef({ view, top: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (inDetail) {
      if (el) el.scrollTop = 0;
      return;
    }
    if (saved.current.view !== view) saved.current = { view, top: 0 };
    if (!el) return;
    el.scrollTop = saved.current.top;
    const remember = () => { saved.current = { view, top: el.scrollTop }; };
    el.addEventListener("scroll", remember, { passive: true });
    return () => el.removeEventListener("scroll", remember);
  }, [view, inDetail]);

  return ref;
}
