"use client";
import { useEffect, type ReactNode, type RefObject } from "react";

/** 面板和小彈窗；共用的確認視窗放不了 ref，所以由 useSkyPanels 統一找 */
const PANELS = ".cs-sheet, .wt-paper, .modal-dialog, .char-punched-hole-note";

/** 角色檔案、編輯頁的捲動區 */
export function SkyFile({ editing, children }: { editing: boolean; children: ReactNode }) {
  return <div className="cs-file" data-editing={editing}>{children}</div>;
}

/** 長文一段一段分開 */
export function LongText({ text }: { text: string }) {
  return <p>{text.split("\n").map((line, index) => <span key={index} className="cs-line">{line || "\u200b"}</span>)}</p>;
}

/** 面板打開時：底下的大照片退淡，雲才透得過來 */
function trackPanel(panel: HTMLElement, app: HTMLElement) {
  const photo = app.querySelector<HTMLElement>(".cs-stage, .cs-hero .cs-portrait");
  if (!photo) return () => {};
  const under = () => {
    // 用 offset 量，不受面板進場位移影響
    const from = (panel.offsetParent?.getBoundingClientRect().top ?? 0) + panel.offsetTop - photo.getBoundingClientRect().top;
    photo.style.setProperty("--under-top", `${Math.round(from)}px`);
    photo.style.setProperty("--under-end", `${Math.round(from + panel.offsetHeight)}px`);
  };
  under();
  const resized = new ResizeObserver(under);
  resized.observe(panel);
  return () => resized.disconnect();
}

export function useSkyPanels(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const app = ref.current;
    if (!app) return;
    const open = new Map<HTMLElement, () => void>();
    const look = () => {
      for (const [panel, stop] of open) if (!panel.isConnected) { stop(); open.delete(panel); }
      for (const panel of app.querySelectorAll<HTMLElement>(PANELS)) if (!open.has(panel)) open.set(panel, trackPanel(panel, app));
    };
    const changed = new MutationObserver(look);
    changed.observe(app, { childList: true, subtree: true });
    look();
    return () => { changed.disconnect(); open.forEach(stop => stop()); };
  }, [ref]);
}
