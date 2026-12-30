"use client";

import { useEffect } from "react";
import { isOverlayName, keyboardCover, visibleArea } from "@/lib/keyboard-fit";

/** 這些不歸這裡管：聊天室自己會跟著鍵盤縮，通話、特調的編輯視窗也有自己的做法 */
const OWN_KEYBOARD = ".chat-viewport, [data-call-art], [data-kb-own]";
const NOT_TYPING = /^(button|checkbox|radio|range|color|file|image|submit|reset|hidden)$/;

function typingIn(element: Element | null): HTMLElement | null {
  if (!(element instanceof HTMLElement)) return null;
  if (element instanceof HTMLInputElement) return NOT_TYPING.test(element.type) || element.readOnly ? null : element;
  return element instanceof HTMLTextAreaElement ? (element.readOnly ? null : element) : element.isContentEditable ? element : null;
}

/** 輸入框外面那層蓋滿畫面的遮罩，和裡面的那張視窗 */
function overlayOf(target: HTMLElement): { overlay: HTMLElement; panel: HTMLElement } | null {
  if (target.closest(OWN_KEYBOARD)) return null;
  let panel = target;
  for (let node = target.parentElement; node && node !== document.body; panel = node, node = node.parentElement) {
    if (!isOverlayName(typeof node.className === "string" ? node.className : "")) continue;
    if (!/^(absolute|fixed)$/.test(getComputedStyle(node).position)) continue;
    // 量的時候可能已經縮過，用外層的高度看它本來是不是蓋滿
    const box = node.getBoundingClientRect(), wide = document.documentElement.clientWidth;
    if (box.width >= wide * 0.9 && (node.hasAttribute("data-kb-fit") || box.height >= window.innerHeight * 0.7)) return { overlay: node, panel };
  }
  return null;
}

/**
 * iPhone：鍵盤開著時，正在打字的那個彈窗縮到鍵盤上面那一塊，貼在下面的就停在鍵盤上緣，置中的就在剩下的地方置中；鍵盤收起就回原位。
 * 樣式在 styles/keyboard-fit.css。Android 是整個手機框往上移（useAndroidCaretKeyboardLift），這裡不做，才不會移兩次。
 */
export function useKeyboardFit(): void {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || /Android/i.test(navigator.userAgent) || !window.matchMedia("(hover: none) and (pointer: coarse)").matches) return;
    const probe = document.createElement("div");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;visibility:hidden;pointer-events:none";
    document.body.appendChild(probe);

    type Fitted = { overlay: HTMLElement; panel: HTMLElement; target: HTMLElement; /** 遮罩原本離上下多遠，多半是 0 */ inset: { top: number; bottom: number }; cover: { top: number; bottom: number } };
    let fitted: Fitted | null = null;
    const timers = new Set<number>();
    const clear = () => {
      if (!fitted) return;
      const { overlay, panel } = fitted;
      fitted = null;
      overlay.removeAttribute("data-kb-fit");
      overlay.style.removeProperty("--kb-top");
      overlay.style.removeProperty("--kb-bottom");
      panel.removeAttribute("data-kb-panel");
    };
    const update = () => {
      const target = typingIn(document.activeElement), found = target && overlayOf(target);
      if (!target || !found) return clear();
      if (fitted && fitted.overlay !== found.overlay) clear();
      const { overlay, panel } = found, css = getComputedStyle(overlay), px = (value: string) => Number.parseFloat(value) || 0;
      const inset = fitted?.inset ?? { top: px(css.top), bottom: px(css.bottom) };
      const box = overlay.getBoundingClientRect(), scale = box.height / (overlay.offsetHeight || box.height) || 1;
      // 縮過的加回去，算出原本的位置。不能先放回原位再量：視窗裡捲到哪裡會不見
      const was = fitted?.cover ?? { top: 0, bottom: 0 };
      const hidden = keyboardCover({ top: box.top - was.top * scale, bottom: box.bottom + was.bottom * scale }, visibleArea(viewport, probe.getBoundingClientRect().top));
      if (!hidden) return clear();
      const cover = { top: Math.round(hidden.top / scale), bottom: Math.round(hidden.bottom / scale) };
      const moved = !fitted || fitted.target !== target || cover.top !== was.top || cover.bottom !== was.bottom;
      if (fitted && fitted.panel !== panel) fitted.panel.removeAttribute("data-kb-panel");
      fitted = { overlay, panel, target, inset, cover };
      overlay.style.setProperty("--kb-top", `${inset.top + cover.top}px`);
      overlay.style.setProperty("--kb-bottom", `${inset.bottom + cover.bottom}px`);
      overlay.setAttribute("data-kb-fit", "");
      if (!panel.hasAttribute("data-kb-panel")) panel.setAttribute("data-kb-panel", "");
      // 視窗自己不會捲、內容又比剩下的地方高：讓它整張捲
      if (panel.scrollHeight > panel.clientHeight + 1 && !/auto|scroll/.test(getComputedStyle(panel).overflowY)) panel.setAttribute("data-kb-panel", "scroll");
      if (moved) target.scrollIntoView({ block: "nearest" });
    };
    // 鍵盤有動畫，iPhone 有時不報最後的高度，多量幾次
    const settle = (delays: readonly number[]) => {
      for (const delay of delays) {
        const id = window.setTimeout(() => { timers.delete(id); update(); }, delay);
        timers.add(id);
      }
    };
    const onFocusIn = () => { update(); settle([50, 250, 600]); };
    // 按「儲存」時輸入框會先失焦：等一下再放回去，按鈕才不會在手指下面跑掉
    const onFocusOut = () => settle([250, 600]);
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      for (const id of timers) window.clearTimeout(id);
      clear();
      probe.remove();
    };
  }, []);
}
