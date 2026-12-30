"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { watchRaise } from "@/lib/float-raise";

/** 懸浮的小東西住的地方：平常在手機殼裡；手機上聊天室開著時搬到聊天室上面（見 lib/float-raise） */
export function FloatHost({ children, dropPx = 0 }: { children: ReactNode; /** 殼往上移了多少（狀態列設定） */ dropPx?: number }) {
    const slot = useRef<HTMLSpanElement>(null);
    const [box, setBox] = useState<HTMLDivElement | null>(null);
    useEffect(() => {
        const made = document.createElement("div");
        made.className = "phone-float-host";
        const unwatch = watchRaise(raised => {
            const home = raised ? document.body : slot.current;
            if (raised) made.dataset.raised = ""; else delete made.dataset.raised;
            if (home && made.parentElement !== home) home.appendChild(made);
        });
        setBox(made);
        return () => { unwatch(); made.remove(); };
    }, []);
    useEffect(() => { box?.style.setProperty("--status-bar-drop", `${dropPx}px`); }, [box, dropPx]);
    return <span ref={slot} style={{ display: "contents" }}>{box && createPortal(children, box)}</span>;
}
