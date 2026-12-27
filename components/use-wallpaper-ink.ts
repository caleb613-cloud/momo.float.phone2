"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { ThemeProfile } from "@/lib/theme-types";
import { SURFACES, type Surface } from "@/lib/desktop-appearance";
import { parseAnyColor, type Rgba } from "@/lib/top-color";
import {
  chooseInks, cover, crop, glyphHalo, haloNeed, HALOS, INKS, layPhoto, MIST, readWallpaper, renderScreen, soften, softGlyph, softText, spreadLevels, STAY, textHalo, VEIL,
  type Box, type HaloStyle, type Ink, type InkUnit, type PhotoCopy, type Pixels, type Rgb,
} from "@/lib/wallpaper-ink";
import "./wallpaper-ink.css";

/** 小圖一格是幾個 CSS 像素 */
const CELL = 2;
/** 元件輔文字的顏色，比主文字難讀一點：白的是 night-desk.css 的 --c-home-sub，深的跟 wallpaper-ink.css 同一個 */
const SUB: Record<Ink, Rgb> = { light: [227, 231, 236], dark: [47, 56, 76] };
/** 天氣卡自己墊的底（styles/widgets.css 的 .wg-weather::before），會跟著字色換 */
const WEATHER_VEIL: Record<Ink, Rgb> = { light: [30, 45, 72], dark: [236, 246, 255] };
/** 底是同一種玻璃、字用「文字主色」的元件；自由元件有自己的底圖，不碰 */
const CARDS = ".wg-clock, .wg-calendar, .wg-weather, .wg-kaomoji, .wg-lovenote, .wg-mood-bubble, .wg-my-space, .wg-ios-menu, .wg-music, .wg-interview-magazine, .wg-sp-card, .wg-kw-music-player, .wg-vinyl-record, .wg-couple-chat";
const MARKS = ["data-wallpaper-ink", "data-wallpaper-halo", "data-wallpaper-glyph", "data-wallpaper-glyph-halo", "data-wallpaper-text", "data-wallpaper-mist", "data-wallpaper-shade"];
const VARS = ["--wallpaper-halo", "--wallpaper-glyph-halo", "--wallpaper-shade"];
/** 使用者自己定過的輔文字、點綴色：換成深字時照樣用他的 */
const KEEP = [["--c-home-sub", "--wallpaper-sub"], ["--glyph-sky", "--wallpaper-sky"], ["--glyph-apricot", "--wallpaper-apricot"],
  // 日曆「今天」的底和字是一對，定過底色就兩個都照他的
  ["--c-icon-active", "--wallpaper-today"], ["--c-on-active", "--wallpaper-on-today", "--c-icon-active"]];

/** 底部列、資料夾、元件原本的玻璃色（tokens.css、night-desk.css）。不是這幾個就是有人改過，照他的 */
const GLASS: Record<string, string[]> = {
  "--c-home-glass": ["rgb(65 78 128 / 38%)", "rgb(62 74 88 / 36%)"],
  "--c-home-card": ["rgb(21 31 69 / 30%)", "rgb(62 74 88 / 34%)"],
};
/** 自訂 CSS 提到這些就當成自己設計過 */
const STYLED: Partial<Record<Surface, RegExp>> = { dock: /\.dock(?![\w-])|--dock-/, folder: /\.folder-|--folder-/, widget: /\.widget-|\.wg-|--widget-/ };

type Marks = Record<string, string | null>;
type Layer = Box & { pixels: Pixels };
type Part = { ink: "label" | "glyph" | "text" | "dots"; element: HTMLElement; need: Record<Ink, number>; mist?: number; weight?: "date" | "clock" };
/** 選好顏色、等著算字影的一塊。同一個 scope 用同一組字影 */
type Chosen = { target: HTMLElement; part: Part; ink: Ink; need: number; scope: string; glass?: HTMLElement };
type Unit = InkUnit & { target: HTMLElement; parts: Part[] };

const isWhite = (value: string) => {
  const color = parseAnyColor(value);
  return !color || color.every((channel, at) => channel === (at < 3 ? 255 : 1));
};
const blurOf = (value: string | undefined) => Number(/blur\(\D*([\d.]+)px/.exec(value ?? "")?.[1] ?? 0);
const set = (element: HTMLElement, name: string, value: string | null) => {
  if (value === null) element.removeAttribute(name);
  else if (element.getAttribute(name) !== value) element.setAttribute(name, value);
};
const setVar = (element: HTMLElement, name: string, value: string | null) => {
  if (value === null) element.style.removeProperty(name);
  else if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
};
const unmark = (element: HTMLElement) => {
  for (const name of MARKS) element.removeAttribute(name);
  for (const name of VARS) element.style.removeProperty(name);
};

/** 一輪計算：量位置、疊上每一層玻璃、選顏色。先全部讀完才寫，不會來回重排 */
function paint(shell: HTMLElement, screen: Pixels, theme: ThemeProfile, vars: Record<string, string>, dockSkin: PhotoCopy | null) {
  const css = theme.globalCustomCSS || "";
  const shellStyle = getComputedStyle(shell);
  // 使用者（主題色、裝扮、自訂 CSS 或美化包）自己定過的顏色就照他的
  const written = (name: string) => Boolean(vars[name]) || new RegExp(`${name}\\s*:`).test(css);
  const own = (name: string) => written(name) || !isWhite(shellStyle.getPropertyValue(name));
  const ownLabel = own("--c-home-label");
  const ownText = own("--c-home-text");
  const ownGlyph = own("--c-desktop-icon");
  const ownShadow = written("--home-label-shadow");
  /** 這種玻璃沒被使用者改過：亮照片上可以換成霧白的 */
  const plain = (part: "dock" | "folder" | "widget") => {
    const { token } = SURFACES[part];
    const known = (value: string) => { const color = parseAnyColor(value); return GLASS[token].some(name => parseAnyColor(name)?.every((channel, at) => Math.abs(channel - (color?.[at] ?? -9)) < 0.02)); };
    return ![token, ...["effect", "tint", "transparency", "blur"].map(name => `--desktop-${part}-${name}`)].some(written)
      && !STYLED[part]!.test(css) && known(shellStyle.getPropertyValue(token)) && !(part === "dock" && dockSkin);
  };
  const plains = { dock: plain("dock"), folder: plain("folder"), widget: plain("widget") };
  const partOf = (element: Element) => element.matches(".dock") ? "dock" as const : element.matches(".folder-panel, .folder-glyph-box") ? "folder" as const : element.matches(CARDS) ? "widget" as const : null;
  const kept = KEEP.map(([name, copy, pair]) => [copy, written(name) || (pair && written(pair)) ? shellStyle.getPropertyValue(name).trim() || null : null] as const);

  // offsetLeft 不受縮放、抖動、翻頁的位移影響
  const spots = new Map<HTMLElement, { x: number; y: number }>();
  const spot = (element: HTMLElement): { x: number; y: number } => {
    let at = spots.get(element);
    if (!at) {
      at = { x: element.offsetLeft, y: element.offsetTop };
      const parent = element.offsetParent;
      if (parent instanceof HTMLElement && parent !== shell && shell.contains(parent)) {
        const base = spot(parent);
        at = { x: at.x + base.x + parent.clientLeft, y: at.y + base.y + parent.clientTop };
      }
      spots.set(element, at);
    }
    return at;
  };
  const styles = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (element: Element) => styles.get(element) ?? styles.set(element, getComputedStyle(element)).get(element)!;
  const boxOf = (element: HTMLElement): Box => {
    const { x, y } = spot(element);
    // 每一頁都當成正停在畫面上來算
    const page = element.closest<HTMLElement>(".icon-grid, .folder-page");
    const shift = page && page !== element && page.parentElement ? spot(page).x - spot(page.parentElement).x : 0;
    return { x: x - shift, y, width: element.offsetWidth, height: element.offsetHeight };
  };
  const cut = (layer: Layer, box: Box) => crop(layer.pixels, {
    x: (box.x - layer.x) / CELL, y: (box.y - layer.y) / CELL, width: box.width / CELL, height: box.height / CELL,
  });
  const base: Layer = { x: 0, y: 0, width: shell.clientWidth, height: shell.clientHeight, pixels: screen };
  const layers = { plain: new Map<Element, Layer>(), mist: new Map<Element, Layer>() };
  /** 這個元素畫完自己的底之後，看起來的樣子。misty：沒改過的玻璃換成霧白的話 */
  const surface = (element: HTMLElement | null, misty = false): Layer => {
    if (!element || element === shell || !shell.contains(element)) return base;
    const cache = misty ? layers.mist : layers.plain;
    const ready = cache.get(element);
    if (ready) return ready;
    let layer = surface(element.parentElement, misty);
    const style = styleOf(element);
    const part = partOf(element);
    let color: Rgba | null = parseAnyColor(style.backgroundColor);
    if (part && plains[part]) {
      if (misty) color = [...MIST.color, MIST.alpha];
      // 上一輪已經換過了，要看原本的
      else if (element.closest("[data-wallpaper-mist], [data-wallpaper-shade]")) color = parseAnyColor(shellStyle.getPropertyValue(SURFACES[part].token));
    }
    // 滑動時玻璃會先關掉模糊，那時改看設定值
    const blur = blurOf(style.getPropertyValue("backdrop-filter") || style.getPropertyValue("-webkit-backdrop-filter"))
      || (shell.dataset.glassBusy === "1" && color && color[3] > 0 ? blurOf(shell.style.getPropertyValue(part === "dock" ? "--dock-filter" : "--widget-filter")) : 0);
    const skinned = part === "dock" && dockSkin;
    if (blur > 0 || (color && color[3] > 0) || skinned) {
      const box = boxOf(element);
      let pixels = soften(cut(layer, box), blur / CELL);
      if (color) pixels = cover(pixels, [color[0], color[1], color[2]], color[3]);
      if (skinned && shell.dataset.dockEffect !== "transparent") pixels = layPhoto(pixels, dockSkin, Number(shellStyle.getPropertyValue("--dock-skin-opacity")) || 1);
      layer = { ...box, pixels };
    }
    cache.set(element, layer);
    return layer;
  };
  /** 換成霧白玻璃之後，深字還缺多少 */
  const mistNeed = (element: HTMLElement | null, box: Box) => element?.closest(".dock, .folder-panel") ? haloNeed(cut(surface(element, true), box), "dark") : undefined;
  const needs = (pixels: Pixels, sub?: boolean): Record<Ink, number> => ({
    light: haloNeed(pixels, "light", sub ? SUB.light : INKS.light),
    dark: haloNeed(pixels, "dark", sub ? SUB.dark : INKS.dark),
  });

  const marks = new Map<HTMLElement, { marks: Marks; vars: Marks }>();
  const range = document.createRange();
  const textPart = (element: HTMLElement, ink: Part["ink"], weight?: Part["weight"]): Part => {
    const box = boxOf(element);
    // 名稱比格子短很多，只看有字的那一段
    range.selectNodeContents(element);
    const width = Math.min(box.width, (range.getBoundingClientRect().width || box.width) + 4);
    const area = { ...box, x: box.x + (box.width - width) / 2, width };
    return { ink, element, weight, need: needs(cut(surface(element.parentElement), area)), mist: mistNeed(element.parentElement, area) };
  };
  const glyphParts = (item: HTMLElement): Part[] => {
    if (ownGlyph) return [];
    const plate = item.querySelector<HTMLElement>(".icon-glyph-box:not(.icon-glyph-box-skin)");
    const glyph = plate?.querySelector(".icon-glyph:not(.icon-glyph-hidden), .folder-mini-glyph");
    if (!plate || !glyph) return [];
    const style = styleOf(plate);
    // 有底板（純色、玻璃或自訂 CSS 給的底）就照原樣
    if ((parseAnyColor(style.backgroundColor)?.[3] ?? 0) > 0 || style.backgroundImage !== "none") return [];
    const box = boxOf(plate);
    const folder = plate.classList.contains("folder-glyph-box");
    const size = folder ? box.width : Math.min(box.width, glyph.clientWidth || 32);
    const height = Math.min(box.height, size);
    const edge = 2;
    // 無底板的圖案貼著框的下緣
    const y = folder ? box.y : box.y + box.height - height;
    const area = { x: box.x + (box.width - size) / 2 - edge, y: y - edge, width: size + edge * 2, height: height + edge * 2 };
    return [{ ink: "glyph", element: plate, need: needs(cut(surface(item), area)), mist: mistNeed(item, area) }];
  };
  const itemUnit = (item: HTMLElement): Unit | null => {
    const label = item.querySelector<HTMLElement>(".icon-label");
    return unitOf(item, [...glyphParts(item), ...label && !ownLabel ? [textPart(label, "label")] : []]);
  };
  const unitOf = (target: HTMLElement, parts: Part[]): Unit | null => parts.length ? {
    target, parts, row: String(Math.round(boxOf(target).y / 12)),
    need: { light: Math.max(...parts.map(part => part.need.light)), dark: Math.max(...parts.map(part => part.need.dark)) },
  } : null;

  const chosen: Chosen[] = [];
  const mark = (element: HTMLElement) => marks.get(element) ?? marks.set(element, { marks: {}, vars: {} }).get(element)!;
  /** @param glass 這群共用的那塊玻璃。都是深字就換成霧白；都是白字又不夠清楚，就把整塊玻璃調深一點，字上不加陰影 */
  const settle = (units: (Unit | null)[], scope: string, glass?: HTMLElement | null) => {
    const list = units.filter(unit => unit !== null);
    const inks = chooseInks(list, scope === "桌面" || scope === "圓點" ? STAY : undefined);
    const misty = Boolean(glass) && list.length > 0 && inks.every(ink => ink === "dark");
    const shaded = glass && inks.every(ink => ink === "light") ? glass : undefined;
    if (misty) mark(glass!).marks["data-wallpaper-mist"] = "";
    // 同一個時鐘的時間和日期不分兩種顏色
    const byTarget = new Map<HTMLElement, { unit: Unit; ink: Ink }[]>();
    list.forEach((unit, at) => byTarget.set(unit.target, [...byTarget.get(unit.target) ?? [], { unit, ink: inks[at] }]));
    for (const [target, group] of byTarget) {
      const parts = group.flatMap(({ unit }) => unit.parts);
      const total = (ink: Ink) => parts.reduce((sum, part) => sum + part.need[ink], 0);
      const ink = group.every(entry => entry.ink === group[0].ink) ? group[0].ink : total("dark") < total("light") ? "dark" : "light";
      for (const part of parts) chosen.push({ target, part, ink, scope, glass: shaded, need: misty ? part.mist ?? part.need[ink] : part.need[ink] });
    }
  };
  /** 同一群、同一種字色用同一組字影，濃度看最需要的那個，不會有的重有的沒有 */
  const cast = () => {
    const levels = new Map<string, number>();
    for (const { scope, ink, need } of chosen) levels.set(scope + ink, Math.max(levels.get(scope + ink) ?? 0, need));
    const style = (new URLSearchParams(window.location.search).get("halo") ?? "now") as HaloStyle;
    const wide = shell.clientWidth / 4;
    const veil = new Map<Chosen, number>();
    if (style !== "now") for (const [key, top] of levels) {
      const group = chosen.filter(one => one.scope + one.ink === key);
      const base = Math.min(VEIL, top);
      const byPage = new Map<Element | null, Chosen[]>();
      for (const one of group) { const page = one.target.closest(".icon-grid, .folder-page"); byPage.set(page, [...byPage.get(page) ?? [], one]); }
      for (const list of byPage.values()) {
        // 圖示和它的名稱一起看，不會圖示淡名稱深
        const spots = list.map(one => { const box = boxOf(one.target); return { x: box.x + box.width / 2, y: box.y + box.height / 2, need: Math.max(...list.filter(other => other.target === one.target).map(other => other.need)) }; });
        const levelsHere = style === "B" ? spreadLevels(spots, base, wide * 0.8) : spots.map(() => base);
        list.forEach((one, at) => veil.set(one, levelsHere[at]));
      }
    }
    if (style !== "now" || window.location.search.includes("halo=")) console.info("字影", style, JSON.stringify([...levels].map(([key, top]) => [key, +top.toFixed(2), chosen.filter(one => one.scope + one.ink === key).map(one => +one.need.toFixed(2) + (veil.has(one) ? "→" + veil.get(one)!.toFixed(2) : ""))])));
    for (const one of chosen) {
      const { target, part, ink, scope, glass } = one;
      const need = levels.get(scope + ink)!;
      const soft = veil.get(one);
      // 本來的白字就夠清楚：完全照原樣
      if (ink === "light" && need <= 0) continue;
      if (glass) {
        const [red, green, blue, alpha] = parseAnyColor(shellStyle.getPropertyValue(SURFACES[glass.matches(".widget-wrap") ? "widget" : "dock"].token))!;
        const whole = alpha + need * (1 - alpha);
        const mixed = [red, green, blue].map((value, at) => Math.round((value * alpha * (1 - need) + HALOS.light[at] * need) / whole));
        mark(glass).marks["data-wallpaper-shade"] = "";
        mark(glass).vars["--wallpaper-shade"] = `rgb(${mixed.join(" ")} / ${Math.round(whole * 100)}%)`;
        continue;
      }
      const at = mark(part.ink === "text" && part.element !== target ? part.element : target);
      if (part.ink === "glyph") {
        at.marks["data-wallpaper-glyph"] = ink;
        if (need > 0) {
          at.marks["data-wallpaper-glyph-halo"] = "";
          at.vars["--wallpaper-glyph-halo"] = soft === undefined ? glyphHalo(ink, need) : softGlyph(ink, soft);
        }
        continue;
      }
      mark(target).marks[part.ink === "text" ? "data-wallpaper-text" : "data-wallpaper-ink"] = ink;
      if (part.ink === "dots") {
        // 圓點夠大，白的留原本的陰影，深的不用
        if (ink === "light") delete at.marks["data-wallpaper-ink"];
        else if (!ownShadow) {
          at.marks["data-wallpaper-halo"] = "";
          at.vars["--wallpaper-halo"] = "none";
        }
      } else if (part.ink === "text" || !ownShadow) {
        at.marks["data-wallpaper-halo"] = "";
        at.vars["--wallpaper-halo"] = soft === undefined ? textHalo(ink, need, part.weight) : softText(ink, soft, part.weight);
      }
    }
  };

  const all = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)];
  for (const grid of all(shell, ".icon-grid")) {
    const units = all(grid, ".icon-item").sort((a, b) => spot(a).x - spot(b).x).map(itemUnit);
    const cards: Unit[] = [];
    if (!ownText) for (const wrap of all(grid, ".widget-wrap")) {
      const clock = wrap.querySelector(".wg-large-time");
      if (clock) {
        // 大時鐘直接壓在桌布上，跟圖示一起看
        for (const line of clock.children) units.push(unitOf(wrap, [textPart(line as HTMLElement, "text", line.classList.contains("wg-lt-time") ? "clock" : "date")]));
        continue;
      }
      const card = wrap.querySelector<HTMLElement>(CARDS);
      if (!card) continue;
      const box = boxOf(card);
      const weather = card.classList.contains("wg-weather") && shell.dataset.widgetEffect !== "transparent";
      const need = { light: 0, dark: 0 };
      let mist = 0;
      // 卡片分六塊看，角落的小字才不會被整張平均掉
      for (let tile = 0; tile < 6; tile++) {
        const area = { x: box.x + tile % 2 * box.width / 2, y: box.y + Math.floor(tile / 2) * box.height / 3, width: box.width / 2, height: box.height / 3 };
        const pixels = cut(surface(card), area);
        const part = weather
          ? { light: haloNeed(cover(pixels, WEATHER_VEIL.light, 0.15), "light"), dark: haloNeed(cover(pixels, WEATHER_VEIL.dark, 0.2), "dark") }
          : needs(pixels, true);
        need.light = Math.max(need.light, part.light);
        need.dark = Math.max(need.dark, part.dark);
        mist = Math.max(mist, haloNeed(cut(surface(card, true), area), "dark", SUB.dark));
      }
      const unit = unitOf(wrap, [{ ink: "text", element: wrap, need, mist }]);
      if (unit) cards.push(unit);
    }
    settle(units, "桌面");
    // 整塊調深的每張看自己的；只能加字影的才共用一組
    for (const card of cards) settle([card], plains.widget ? `元件${chosen.length}` : "元件", plains.widget ? card.target : null);
    // 縮著的資料夾也是一塊玻璃：亮的地方換成霧白，裡面的小圖跟著變深
    if (plains.folder && !ownGlyph) for (const plate of all(grid, ".folder-glyph-box")) {
      const item = plate.closest<HTMLElement>(".icon-item")!;
      if (!plate.querySelector(".folder-mini-glyph")) continue;
      const need = needs(cut(surface(plate), boxOf(plate)));
      if (chooseInks([{ row: "", need }])[0] !== "dark") continue;
      mark(item).marks["data-wallpaper-mist"] = "";
      mark(item).marks["data-wallpaper-glyph"] = "dark";
    }
  }
  const dock = shell.querySelector<HTMLElement>(".dock");
  settle(all(shell, ".dock > .dock-item").map(itemUnit), "底部列", plains.dock ? dock : null);
  if (!ownLabel) settle(all(shell, ".page-controls").map(dots => unitOf(dots, [{ ink: "dots", element: dots, need: needs(cut(surface(dots), boxOf(dots))) }])), "圓點");
  const name = shell.querySelector<HTMLElement>(".folder-name-input");
  if (name && !ownLabel) settle([unitOf(name, [{ ink: "label", element: name, need: needs(cut(surface(name.parentElement), boxOf(name))) }])], "資料夾");
  const panel = shell.querySelector<HTMLElement>(".folder-panel");
  const dotsIn = panel?.querySelector<HTMLElement>(".folder-dots");
  const inside = [
    ...all(shell, ".folder-app").map(itemUnit),
    ...dotsIn && !ownLabel ? [unitOf(dotsIn, [{ ink: "dots", element: dotsIn, need: needs(cut(surface(dotsIn), boxOf(dotsIn))), mist: mistNeed(dotsIn, boxOf(dotsIn)) }])] : [],
  ];
  if (panel && plains.folder) {
    // 打開時後面會先壓暗；玻璃仍照照片本來的亮暗選，跟縮著的資料夾、底部列同一套
    const glass = parseAnyColor(shellStyle.getPropertyValue(SURFACES.folder.token))!;
    const need = needs(cover(cut(base, boxOf(panel)), [glass[0], glass[1], glass[2]], glass[3]));
    if (chooseInks([{ row: "", need }])[0] === "dark") for (const unit of inside) if (unit) unit.need = { light: 1, dark: 0 };
  }
  settle(inside, "資料夾", plains.folder ? panel : null);
  cast();

  for (const element of all(shell, MARKS.map(mark => `[${mark}]`).join())) if (!marks.has(element)) unmark(element);
  for (const [copy, value] of kept) setVar(shell, copy, value);
  for (const [element, next] of marks) {
    for (const mark of MARKS) set(element, mark, next.marks[mark] ?? null);
    for (const name of VARS) setVar(element, name, next.vars[name] ?? null);
  }
  // 自訂 CSS 直接寫了名稱或圖案的顏色：字影是配我們選的顏色算的，拿掉
  const mismatch = [...marks].filter(([element, next]) => {
    const ink = (next.marks["data-wallpaper-ink"] ?? next.marks["data-wallpaper-text"]) as Ink | undefined;
    const sample = next.marks["data-wallpaper-text"] ? element.querySelector(".widget-glass") : element.matches("input") ? element : element.querySelector(".icon-label");
    const color = ink && sample && parseAnyColor(getComputedStyle(sample).color);
    return color && INKS[ink].some((channel, at) => Math.abs(channel - color[at]) > 1);
  });
  for (const [element] of mismatch) for (const mark of ["data-wallpaper-ink", "data-wallpaper-halo", "data-wallpaper-text"]) element.removeAttribute(mark);
}

/**
 * 換成自己的照片後，桌面的名稱、線條圖示、時鐘日期看照片該處的明暗選深字或淺字。
 * 沒換桌布時什麼都不做。照片縮小讀一次就留著，滑動翻頁時不會跑。
 * @param watch 排列、元件、資料夾這些一變就要重算的東西
 */
export function useWallpaperInk(shellRef: RefObject<HTMLElement | null>, url: string | null, theme: ThemeProfile, vars: Record<string, string>, dockSkinUrl: string | null, watch: unknown[]) {
  const latest = useRef<() => void>(() => {});
  const cache = useRef<{ url: string; photo: PhotoCopy; key: string; screen: Pixels | null } | null>(null);
  const painted = useRef(0);
  const skin = useRef<{ url: string; photo: PhotoCopy | null } | null>(null);
  const { wallpaperOpacity: opacity, wallpaperScale: scale, wallpaperX: x, wallpaperY: y, wallpaperBlur: blur } = theme;

  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    let stopped = false;
    let timer = 0;
    if (!url) {
      cache.current = null;
      latest.current = () => {};
      for (const [, copy] of KEEP) shell.style.removeProperty(copy);
      for (const element of shell.querySelectorAll<HTMLElement>(MARKS.map(mark => `[${mark}]`).join())) unmark(element);
      return;
    }
    const run = () => {
      const kept = cache.current;
      if (stopped || kept?.url !== url || !shell.clientWidth || !shell.querySelector(".icon-grid")) return;
      const fit = { opacity, scale, x, y, blur };
      const key = [shell.clientWidth, shell.clientHeight, opacity, scale, x, y, blur].join();
      if (kept.key !== key) {
        kept.key = key;
        kept.screen = renderScreen(kept.photo, { width: shell.clientWidth, height: shell.clientHeight }, fit, CELL);
      }
      painted.current = performance.now();
      if (kept.screen) paint(shell, kept.screen, theme, vars, skin.current?.url === dockSkinUrl ? skin.current?.photo ?? null : null);
    };
    latest.current = run;
    // 拖圖示時排列會連續變好幾次，停下來再算
    if (cache.current?.url === url) {
      if (performance.now() - painted.current > 200) run();
      else timer = window.setTimeout(run, 200);
    } else void readWallpaper(url).then(photo => {
      if (stopped || !photo) return;
      cache.current = { url, photo, key: "", screen: null };
      run();
    });
    if (dockSkinUrl && skin.current?.url !== dockSkinUrl) void readWallpaper(dockSkinUrl).then(photo => {
      if (stopped) return;
      skin.current = { url: dockSkinUrl, photo };
      run();
    });
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shellRef, url, opacity, scale, x, y, blur, theme.globalCustomCSS, vars, dockSkinUrl, ...watch]);

  const active = Boolean(url);
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell || !active) return;
    const again = () => latest.current();
    const resized = new ResizeObserver(again);
    resized.observe(shell);
    const themed = new MutationObserver(again);
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-float-theme", "data-float-dark"] });
    return () => {
      resized.disconnect();
      themed.disconnect();
    };
  }, [shellRef, active]);
}
