"use client";

import { useLayoutEffect, type RefObject } from "react";
import { frostFor, type Rgb, type Skies } from "@/lib/theme-frost";
import { inkOnColor, readColor } from "@/lib/own-ink";
import type { OwnStyles } from "./own-css";

type Part = "card" | "panel";
/** mine：看得出使用者自己寫 CSS 指定了這塊的底色；day、night：這個 App 淺色、深色的天空 */
export type FrostOptions = { mine: Partial<Record<Part, RegExp>>; day: Skies; night: Skies };

const rgb = (color: Rgb) => `rgb(${color.map(Math.round).join(" ")})`;

/** 主題設了卡片、面板顏色時，算好薄玻璃寫在外層：data-frost 記哪幾種要做，--frost-card（帶主題色的玻璃）、
 *  --frost-card-ink-sky／-clouds、--frost-card-soft-sky／-clouds（壓在天空、雲海上的字），面板的是 --frost-panel…。
 *  會從天空捲到雲海的用 --frost-card-fixed、-fixed-ink、-fixed-soft：厚一點，從頭到尾同一種字色。
 *  自己寫 CSS 指定了底色、或主題色本來就半透明的，照使用者的，不做。接在 useOwnInk 後面。 */
export function useThemeFrost(rootRef: RefObject<HTMLElement | null>, own: OwnStyles, { mine, day, night }: FrostOptions) {
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !/--c-(card|panel)\s*:/.test(own.theme)) return;
    const page = document.documentElement;
    let names: string[] = [];
    const clear = () => { delete root.dataset.frost; for (const name of names) root.style.removeProperty(name); names = []; };
    const put = (name: string, value: string) => { names.push(name); root.style.setProperty(name, value); };
    const start = () => {
      clear();
      const dark = page.dataset.floatTheme === "dark";
      const style = getComputedStyle(root);
      const get = (name: string) => style.getPropertyValue(`--own-${name}`).trim();
      const solid = (color: string) => { const [r, g, b] = readColor(color); return [r, g, b] as const; };
      const title = get("text-title");
      const done: Part[] = [];
      for (const part of ["card", "panel"] as const) {
        const color = part === "panel" ? get("panel") || get("card") : get("card");
        if (!color || !mine[part] || mine[part].test(own.global) || readColor(color)[3] < 0.98) continue;
        const ink = inkOnColor(color, dark, title);
        if (!ink) continue;
        const frost = frostFor(solid(color), solid(ink.color), solid(title && get("text") || ink.color), dark ? night : day);
        put(`--frost-${part}`, `rgb(${frost.tint.map(Math.round).join(" ")} / ${Math.round(frost.veil * 100)}%)`);
        const { fixed } = frost;
        put(`--frost-${part}-fixed`, `rgb(${fixed.tint.map(Math.round).join(" ")} / ${Math.round(fixed.veil * 100)}%)`);
        put(`--frost-${part}-fixed-ink`, rgb(fixed.ink));
        put(`--frost-${part}-fixed-soft`, rgb(fixed.soft));
        for (const side of ["sky", "clouds"] as const) {
          put(`--frost-${part}-ink-${side}`, rgb(frost[side].ink));
          put(`--frost-${part}-soft-${side}`, rgb(frost[side].soft));
        }
        done.push(part);
      }
      if (done.length) root.dataset.frost = done.join(" ");
    };
    start();
    const observer = new MutationObserver(start);
    observer.observe(page, { attributes: true, attributeFilter: ["data-float-theme"] });
    return () => { observer.disconnect(); clear(); };
  }, [rootRef, own, mine, day, night]);
}
