"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, type LucideIcon } from "lucide-react";

export type HeaderActionItem = { label: string; icon: LucideIcon; onSelect: () => void };

/**
 * 右上角那一顆：只有一件事就直接做，兩件以上收進選單。
 * 每一頁標題列最多一顆，要放第二件事就加進 items。
 */
export function HeaderAction({ label, icon: Icon = Plus, items, quick }: { label: string; icon?: LucideIcon; items: HeaderActionItem[]; /** 旁邊一個小字按鈕：捲到哪都要按得到的事（多選） */ quick?: { label: string; onSelect: () => void } }) {
    const [open, setOpen] = useState(false);
    const boxRef = useRef<HTMLDivElement>(null);
    const single = items.length === 1 ? items[0] : null;

    // 點選單旁邊只關選單，那一下不往後面的卡片傳
    useEffect(() => {
        if (!open) return;
        const closeOutside = (event: MouseEvent) => {
            // 「匯入」用程式去點隱藏的檔案欄位，那一下要放行
            if (!event.isTrusted || boxRef.current?.contains(event.target as Node)) return;
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
        };
        const closeByKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
        window.addEventListener("click", closeOutside, true);
        window.addEventListener("keydown", closeByKey);
        return () => {
            window.removeEventListener("click", closeOutside, true);
            window.removeEventListener("keydown", closeByKey);
        };
    }, [open]);

    if (!items.length) return null;
    return (
        <div className="header-action" ref={boxRef}>
            {quick && <button type="button" className="header-action-quick" onClick={quick.onSelect}>{quick.label}</button>}
            <button
                type="button"
                className="page-back-btn"
                aria-label={single ? single.label : label}
                aria-haspopup={single ? undefined : "menu"}
                aria-expanded={single ? undefined : open}
                onClick={single ? single.onSelect : () => setOpen(now => !now)}
            >
                <Icon size={22} strokeWidth={1.5} />
            </button>
            {open && !single && (
                <div className="header-action-menu absolute shadow-xl" role="menu" aria-label={label}>
                    {items.map(item => (
                        // 先做事再關：選檔案的那一下要還在她點的同一瞬間
                        <button key={item.label} type="button" role="menuitem" onClick={() => { item.onSelect(); setOpen(false); }}>
                            <item.icon size={16} strokeWidth={1.6} />
                            <span>{item.label}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
