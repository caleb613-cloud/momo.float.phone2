import { useCallback, useRef } from "react";

/**
 * 點進詳情時清單會整個換掉，返回後要停在原本的位置。
 * 回傳值掛在清單的捲動區當 ref；key 換了（例如換分頁）各記各的，傳 null 表示從最上面開始、不記。
 */
export function useScrollReturn(key: string | null) {
  const saved = useRef(new Map<string, number>());
  const release = useRef<(() => void) | null>(null);
  return useCallback((el: HTMLElement | null) => {
    release.current?.();
    release.current = null;
    if (!el) return;
    el.scrollTop = key === null ? 0 : saved.current.get(key) ?? 0;
    if (key === null) return;
    const remember = () => saved.current.set(key, el.scrollTop);
    el.addEventListener("scroll", remember, { passive: true });
    release.current = () => el.removeEventListener("scroll", remember);
  }, [key]);
}
