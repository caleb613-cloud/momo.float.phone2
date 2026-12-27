"use client";

import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";

import { Input } from "@/components/ui/form";
import { settleNumberDraft } from "@/lib/number-draft";

/**
 * 打字時留著原字，離開欄位才檢查範圍並存。
 * 沒離開欄位就關頁或切到背景也會存，所以 onCommit 要拿最新的存檔來改，不要用畫面上的舊資料。
 */
export function NumberField({ value, min, max, step, integer, disabled, onCommit }: {
    value: number;
    min: number;
    max: number;
    step?: number;
    integer?: boolean;
    disabled?: boolean;
    onCommit: (next: number) => void;
}) {
    const [draft, setDraft] = useState<string | null>(null);
    const draftRef = useRef<string | null>(null);
    const commitRef = useRef<() => void>(() => {});
    useEffect(() => {
        commitRef.current = () => {
            const text = draftRef.current;
            if (text === null) return;
            draftRef.current = null;
            setDraft(null);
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
    return (
        <Input
            className="num-field"
            style={{ "--num-digits": Math.max(2, String(max).length + (integer ? 0 : 2)) } as CSSProperties}
            type="number"
            min={min}
            max={max}
            step={step}
            disabled={disabled}
            value={draft ?? value}
            onChange={(event) => { draftRef.current = event.target.value; setDraft(event.target.value); }}
            onBlur={() => commitRef.current()}
        />
    );
}
