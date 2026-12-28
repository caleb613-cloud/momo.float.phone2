"use client";

import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";

import { Input } from "@/components/ui/form";
import { numberLimitNote, settleNumberDraft } from "@/lib/number-draft";

/**
 * 打字時留著原字，離開欄位才檢查範圍並存。
 * 填超過範圍時收到最近的數字，旁邊寫一句「最多 70 天」。
 * 沒離開欄位就關頁或切到背景也會存，所以 onCommit 要拿最新的存檔來改，不要用畫面上的舊資料。
 */
export function NumberField({ value, min, max, step, integer, disabled, unit, onCommit }: {
    value: number;
    min: number;
    max: number;
    step?: number;
    integer?: boolean;
    disabled?: boolean;
    /** 提示裡數字後面的單位 */
    unit?: string;
    onCommit: (next: number) => void;
}) {
    const [draft, setDraft] = useState<string | null>(null);
    const [note, setNote] = useState("");
    const draftRef = useRef<string | null>(null);
    const commitRef = useRef<() => void>(() => {});
    useEffect(() => {
        commitRef.current = () => {
            const text = draftRef.current;
            if (text === null) return;
            draftRef.current = null;
            setDraft(null);
            setNote(numberLimitNote(text, { min, max }, unit));
            const next = settleNumberDraft(text, value, { min, max, integer });
            if (next !== value) onCommit(next);
        };
    });
    useEffect(() => {
        const flush = () => commitRef.current();
        const flushHidden = () => { if (document.visibilityState === "hidden") flush(); };
        window.addEventListener("pagehide", flush);
        document.addEventListener("visibilitychange", flushHidden);
        return () => {
            window.removeEventListener("pagehide", flush);
            document.removeEventListener("visibilitychange", flushHidden);
            flush();
        };
    }, []);
    return (<>
        <Input
            className="num-field"
            style={{ "--num-digits": Math.max(2, String(max).length + (integer ? 0 : 2)) } as CSSProperties}
            type="number"
            min={min}
            max={max}
            step={step}
            disabled={disabled}
            value={draft ?? value}
            onChange={(event) => { draftRef.current = event.target.value; setDraft(event.target.value); setNote(""); }}
            onBlur={() => commitRef.current()}
        />
        {note && <span className="num-note" role="status">{note}</span>}
    </>
    );
}
