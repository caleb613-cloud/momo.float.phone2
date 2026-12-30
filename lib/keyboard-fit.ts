// lib/keyboard-fit.ts — iPhone 鍵盤開著時，彈窗的遮罩要縮到看得見的那一塊。純計算，掛在畫面上的部分在 components/ui/use-keyboard-fit.ts。

/** 看得見的那一塊；都用同一個座標（getBoundingClientRect 量到的那個） */
export type Visible = { top: number; bottom: number };

/** probeTop：釘在畫面最上面的小點量到的位置。頁面被鍵盤推上去時，不管瀏覽器用哪一種座標回報，加上它都對得回來 */
export function visibleArea(viewport: { offsetTop: number; height: number }, probeTop: number): Visible {
  const top = viewport.offsetTop + probeTop;
  return { top, bottom: top + viewport.height };
}

/** 遮罩上下各要縮多少（畫面上的 px）；沒被鍵盤蓋住就是 null。少於 80 的是瀏覽器工具列收放，不是鍵盤 */
export function keyboardCover(overlay: { top: number; bottom: number }, visible: Visible): { top: number; bottom: number } | null {
  const top = Math.max(0, visible.top - overlay.top), bottom = Math.max(0, overlay.bottom - visible.bottom);
  if (top + bottom < 80 || visible.bottom <= overlay.top || visible.top >= overlay.bottom) return null;
  return { top: Math.round(top), bottom: Math.round(bottom) };
}

/** 蓋住整個畫面的彈窗遮罩：各 App 的名字不同，都帶這幾個字。整頁的畫面不算 */
export const isOverlayName = (className: string): boolean =>
  /overlay|backdrop|scrim|mask|modal/.test(className) && !/story-mini-phone|call-mini-window|watch-overlay/.test(className);
