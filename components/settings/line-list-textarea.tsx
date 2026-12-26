"use client";

import { useState, type TextareaHTMLAttributes } from "react";
import { lineListText, type LineListParser } from "@/lib/line-list";

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange" | "onBlur"> & {
    value: readonly string[];
    parse: LineListParser;
    onChange: (next: string[]) => void;
};

/** 每打一個字就存整理後的清單（離開頁面也不會丟），畫面保留原文，離開欄位才整理。 */
export function LineListTextarea({ value, parse, onChange, ...rest }: Props) {
    const [draft, setDraft] = useState<string | null>(null);
    return (
        <textarea
            {...rest}
            value={lineListText(draft, value, parse)}
            onChange={(e) => {
                setDraft(e.target.value);
                onChange(parse(e.target.value));
            }}
            onBlur={() => setDraft(null)}
        />
    );
}
