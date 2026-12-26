"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useChatPortalTarget } from "@/components/chat/use-chat-viewport";

/** 新訊息、來電橫幅的位置。手機版的聊天室掛在 body 上，會蓋住手機框裡的所有東西，
 *  聊天室開著時橫幅也要跟出去；桌機和其他畫面留在框裡，跟原本一樣。 */
export function NoticeMount({ roomOpen, shell, children }: {
  roomOpen: boolean;
  /** 手機框上跟字型、動效有關的 data-*，出去之後照樣要有 */
  shell: Record<`data-${string}`, string | undefined>;
  children: ReactNode;
}) {
  const outside = useChatPortalTarget() && roomOpen;
  const box = useRef<HTMLDivElement>(null);
  const hasNotice = Boolean(children);

  // 鍵盤打開時手機會把整頁往上推，橫幅跟著看得到的那一塊走。只讀位置，不動鍵盤和聊天室
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!outside || !hasNotice || !viewport) return;
    const follow = () => box.current?.style.setProperty("--notice-shift", `${Math.max(0, viewport.offsetTop)}px`);
    follow();
    viewport.addEventListener("resize", follow);
    viewport.addEventListener("scroll", follow);
    return () => {
      viewport.removeEventListener("resize", follow);
      viewport.removeEventListener("scroll", follow);
    };
  }, [outside, hasNotice]);

  if (!hasNotice) return null;
  if (!outside) return <>{children}</>;
  return createPortal(
    <div ref={box} className="phone-shell app-open-shell notice-mount" {...shell} style={{ display: "contents" }}>{children}</div>,
    document.body,
  );
}
