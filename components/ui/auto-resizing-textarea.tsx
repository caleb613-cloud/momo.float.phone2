// components/ui/auto-resizing-textarea.tsx — 跟內容長高的多行輸入框，打字時頁面不跳動。
"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

export function AutoResizingTextarea({
  value,
  onChange,
  placeholder,
  label,
  minHeight = 60,
  maxLength,
  className = "cs-input",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label: string;
  minHeight?: number;
  maxLength?: number;
  /** 照所在頁面自己的欄位樣式 */
  className?: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // 手機轉向、視窗變寬變窄：換行不同，高度重算，字才不會被切掉
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // useLayoutEffect（繪製前同步執行）：把"塌成一行→撐回真實高度"放在同一幀、繪製之前完成，
  // 避免某些核心（如小米瀏覽器）把中間那幀的高度驟減畫出來、並因文件變矮把視口往上夾/拉。
  // 同時記錄並還原最近可滾動祖先的 scrollTop，作為對 reflow 滾動錨定的額外保護。
  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    let scroller: HTMLElement | null = ta.parentElement;
    while (scroller) {
      const oy = getComputedStyle(scroller).overflowY;
      if ((oy === "auto" || oy === "scroll") && scroller.scrollHeight > scroller.clientHeight) break;
      scroller = scroller.parentElement;
    }
    const prevTop = scroller ? scroller.scrollTop : window.scrollY;
    ta.style.height = "auto";
    ta.style.height = `${Math.max(minHeight, ta.scrollHeight)}px`;
    if (scroller) {
      if (scroller.scrollTop !== prevTop) scroller.scrollTop = prevTop;
    } else if (window.scrollY !== prevTop) {
      window.scrollTo(0, prevTop);
    }
  }, [value, minHeight, width]);

  return (
    <textarea
      ref={textareaRef}
      className={`${className} resize-none overflow-hidden`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      maxLength={maxLength}
      aria-label={label}
      rows={1}
      style={{ minHeight, resize: "none" }}
    />
  );
}
