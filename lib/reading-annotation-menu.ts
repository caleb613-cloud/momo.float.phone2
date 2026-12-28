/** 閱讀批註長按選單的位置：貼著紙條看得到的那一段，不出畫面 */
export type Box = { left: number; top: number; right: number; bottom: number };

const GAP = 8;
const EDGE = 8;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(Math.max(min, max), value));

/** bounds：能放選單的範圍；point：手指按下的地方。紙條整條都捲出去了回 null */
export function placeAnnotationMenu(slip: Box, bounds: Box, menu: { width: number; height: number }, point: { x: number; y: number }): { left: number; top: number } | null {
    const seen: Box = { left: Math.max(slip.left, bounds.left), top: Math.max(slip.top, bounds.top), right: Math.min(slip.right, bounds.right), bottom: Math.min(slip.bottom, bounds.bottom) };
    if (seen.right - seen.left < 1 || seen.bottom - seen.top < 1) return null;
    const area: Box = { left: bounds.left + EDGE, top: bounds.top + EDGE, right: bounds.right - EDGE, bottom: bounds.bottom - EDGE };
    const left = clamp(clamp(point.x, seen.left, seen.right) - menu.width / 2, area.left, area.right - menu.width);
    const top = clamp(clamp(point.y, seen.top, seen.bottom) - menu.height / 2, area.top, area.bottom - menu.height);
    // 先放下面，再上面；直排的紙條上下都頂到頁邊，就放旁邊
    if (seen.bottom + GAP + menu.height <= area.bottom) return { left, top: seen.bottom + GAP };
    if (seen.top - GAP - menu.height >= area.top) return { left, top: seen.top - GAP - menu.height };
    if (seen.left - GAP - menu.width >= area.left) return { left: seen.left - GAP - menu.width, top };
    if (seen.right + GAP + menu.width <= area.right) return { left: seen.right + GAP, top };
    // 紙條佔滿整頁：疊在紙條上，手指的上面或下面
    const above = clamp(point.y, seen.top, seen.bottom) - 24 - menu.height;
    return { left, top: above >= area.top ? above : clamp(point.y + 24, area.top, area.bottom - menu.height) };
}
