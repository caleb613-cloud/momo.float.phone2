"use client";

import { useLayoutEffect, type RefObject } from "react";
import { frostFor } from "@/lib/theme-frost";
import { inkOnColor, readColor, toneOf } from "@/lib/own-ink";
import type { OwnStyles } from "./own-css";

type Part = "card" | "panel";
const PARTS: Part[] = ["card", "panel"];

/** 主題設了卡片、面板顏色時，算好霧面玻璃寫在外層：data-frost 記哪幾種要做，--frost-card／-panel（帶主題色的玻璃）、
 *  --frost-soft-*（次要字）、--frost-back-*（後面的天空怎麼模糊）。
 *  自己寫 CSS 指定了底色（mine 認得出來）、或主題色本來就半透明的，照使用者的，不做。接在 useOwnInk 後面。 */
export function useThemeFrost(rootRef: RefObject<HTMLElement | null>, own: OwnStyles, mine: Record<Part, RegExp>) {
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !/--c-(card|panel)\s*:/.test(own.theme)) return;
    const page = document.documentElement;
    const names = PARTS.flatMap((part) => [`--frost-${part}`, `--frost-soft-${part}`, `--frost-back-${part}`]);
    const clear = () => { delete root.dataset.frost; for (const name of names) root.style.removeProperty(name); };
    const start = () => {
      clear();
      const style = getComputedStyle(root);
      const get = (name: string) => style.getPropertyValue(`--own-${name}`).trim();
      const title = get("text-title");
      const done: Part[] = [];
      for (const part of PARTS) {
        const color = part === "panel" ? get("panel") || get("card") : get("card");
        if (!color || mine[part].test(own.global)) continue;
        const [r, g, b, a] = readColor(color);
        const ink = a > 0.98 ? inkOnColor(color, page.dataset.floatTheme === "dark", title) : null;
        if (!ink) continue;
        const [ir, ig, ib] = readColor(ink.color);
        const soft = (title && get("text")) || ink.color;
        const [sr, sg, sb] = readColor(soft);
        const tone = toneOf(ink.color);
        const { veil, firm } = frostFor([r, g, b], [ir, ig, ib], [sr, sg, sb], tone);
        root.style.setProperty(`--frost-${part}`, `rgb(${r} ${g} ${b} / ${Math.round(veil * 100)}%)`);
        root.style.setProperty(`--frost-soft-${part}`, `color-mix(in srgb, ${ink.color} ${firm * 100}%, ${soft})`);
        root.style.setProperty(`--frost-back-${part}`, `var(--frost-${tone === "dark" ? "bright" : "dim"})`);
        done.push(part);
      }
      if (done.length) root.dataset.frost = done.join(" ");
    };
    start();
    const observer = new MutationObserver(start);
    observer.observe(page, { attributes: true, attributeFilter: ["data-float-theme"] });
    return () => { observer.disconnect(); clear(); };
  }, [rootRef, own, mine]);
}
