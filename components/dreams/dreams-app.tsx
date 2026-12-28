// components/dreams/dreams-app.tsx — 夢境劇場（獨立 App）：上方切換角色，下方偷看一場夢、寫一場夢。
// 夢只存在這裡（float_dreams_v1／float_dream_stories_v1），不寫回聊天與記憶。
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { OwnCSS, useOwnCSS, useOwnInk, useOwnText, type InkSpot } from "@/components/ui/own-css";
import { useThemeFrost, type FrostOptions } from "@/components/ui/theme-frost";
import { PageShell } from "@/components/ui/page-shell";
import { loadCharacters } from "@/lib/character-storage";
import { visibleIdIn } from "@/lib/character-view";
import { useVisibleCharacters } from "@/components/ui/use-character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import { DreamTheatre } from "./dream-theatre";

type CharLite = { id: string; name: string };

/** 上次在夢境劇場選的角色（裝置狀態，不進備份） */
export const DREAMS_LAST_CHAR_KEY = "float_dreams_last_char";

/** 使用者鋪了底時要自己選深字或淺字的地方；樣式在 styles/dreams.css「使用者自己的顏色」 */
/** 設了主題色時的薄玻璃；mine：使用者自己寫 CSS 指定了底色就不套。清單後面整片都是雲，兩段給同一個顏色 */
const FROST: FrostOptions = {
    mine: { card: /--c-card\s*:|\.dream-(?:list|empty)[^{}]*\{[^}]*background/ },
    day: { sky: [152, 168, 182], clouds: [152, 168, 182] },
    night: { sky: [40, 62, 90], clouds: [40, 62, 90] },
};
const INK_SPOTS: Record<string, InkSpot> = {
    page: { at: [".page-body"] },
    head: { at: [".page-header"] },
    card: { at: [".dream-list", ".dream-empty"], paint: "card" },
    panel: { at: [".modal-dialog"], paint: "panel" },
};

/** 預設選角：上次在夢境劇場選的；沒有紀錄（或那個角色已刪）就選清單第一個。清單只放看得到的人。 */
export function pickDreamsCharacterId(list: readonly { id: string }[], last: string | null): string {
    if (list.length === 0) return "";
    return last && list.some(c => c.id === last) ? last : list[0].id;
}

function readLast(): string | null {
    try { return window.localStorage.getItem(DREAMS_LAST_CHAR_KEY); } catch { return null; }
}

export function DreamsApp({ onClose }: { onClose: () => void }) {
    const [all, setAll] = useState<CharLite[]>([]);
    const chars = useVisibleCharacters("dreams", all);
    const [picked, setCharId] = useState<string | null>(null);
    // 隱藏的換到下一位；紀錄不改寫，取消隱藏就回到他
    const charId = pickDreamsCharacterId(chars, picked && visibleIdIn("dreams", picked, all));
    const rowRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        setAll(loadCharacters().map(c => ({ id: c.id, name: c.name })));
        setCharId(readLast());
    }, []);

    // 選中的那顆捲進可見範圍（只捲角色列，不動整頁）
    useEffect(() => {
        const row = rowRef.current;
        const el = row?.querySelector<HTMLElement>('[aria-selected="true"]');
        if (!row || !el) return;
        const left = row.scrollLeft + el.getBoundingClientRect().left - row.getBoundingClientRect().left;
        const target = left - (row.clientWidth - el.offsetWidth) / 2;
        row.scrollTo({ left: Math.max(0, target), behavior: "auto" });
    }, [charId, chars.length]);

    function choose(id: string) {
        setCharId(id);
        try { window.localStorage.setItem(DREAMS_LAST_CHAR_KEY, id); } catch { /* 存不了就算了 */ }
    }

    const currentIndex = chars.findIndex(c => c.id === charId);
    const current = chars[currentIndex];
    const skyRef = useRef<HTMLDivElement>(null);
    const swipe = useRef<{ x: number; y: number } | null>(null);

    function drag(x: number, y: number) {
        if (!swipe.current || chars.length < 2) return 0;
        const dx = x - swipe.current.x;
        if (Math.abs(dx) <= Math.abs(y - swipe.current.y)) return 0;
        return dx;
    }

    function finishSwipe(dx = 0) {
        swipe.current = null;
        skyRef.current?.style.removeProperty("--drag");
        if (Math.abs(dx) < 44) return;
        const next = (currentIndex + (dx < 0 ? 1 : -1) + chars.length) % chars.length;
        choose(chars[next].id);
    }

    // 使用者自己的主題色、全域 CSS；沒設就什麼都不做
    const pageRef = useRef<HTMLElement | null>(null);
    const bodyRef = useCallback((body: HTMLDivElement | null) => { pageRef.current = body?.parentElement ?? null; }, []);
    const own = useOwnCSS();
    useOwnInk(pageRef, useOwnText(own), INK_SPOTS, charId || "none");
    useThemeFrost(pageRef, own, FROST);

    return (
        <PageShell title="夢境劇場" onBack={onClose} className="dreams-app" bodyRef={bodyRef}>
            <OwnCSS own={own} scope=".dreams-app" />
            <div className="dream-sky" ref={skyRef} aria-hidden="true"
                style={{ transform: `translateX(calc(${4 - 8 * Math.max(0, currentIndex) / Math.max(1, chars.length - 1)}% + var(--drag, 0px)))` }} />
            {chars.length === 0 ? (
                <p className="dreams-empty"><NoOneHere hidden={all.length > 0}>還沒有角色，先到「角色」建一個</NoOneHere></p>
            ) : (
                <>
                    <div className="dreams-chars" role="tablist" aria-label="誰的夢" ref={rowRef}>
                        {chars.map(c => (
                            <button key={c.id} type="button" role="tab" className="dreams-char"
                                aria-selected={c.id === charId} onClick={() => choose(c.id)}>
                                {c.name}
                            </button>
                        ))}
                    </div>
                    <div className="dream-scenes"
                        onTouchStart={e => {
                            if (e.touches.length !== 1 || !(e.target as Element).closest(".dream-body")) return;
                            const { clientX: x, clientY: y } = e.touches[0];
                            swipe.current = { x, y };
                        }}
                        onTouchMove={e => {
                            if (!swipe.current) return;
                            const dx = drag(e.touches[0].clientX, e.touches[0].clientY);
                            skyRef.current?.style.setProperty("--drag", Math.max(-30, Math.min(30, dx / 4)) + "px");
                        }}
                        onTouchEnd={e => finishSwipe(drag(e.changedTouches[0].clientX, e.changedTouches[0].clientY))}
                        onTouchCancel={() => finishSwipe()}>
                        {current && <DreamTheatre key={current.id} characterId={current.id} characterName={current.name || "ta"} />}
                    </div>
                </>
            )}
        </PageShell>
    );
}
