"use client";

import { useEffect, useRef, useState } from "react";
import { NumberField } from "./number-field";

export type DayRangeValue = { min: number; max: number };

/** 「最少 ＿ 天、最多 ＿ 天」，單位可以換。最少大於最多時不改她填的字，寫一句提示，等改對了才存。 */
export function DayRange({ value, limit, unit = "天", onCommit }: { value: DayRangeValue; limit: number; unit?: string; onCommit: (next: DayRangeValue) => void }) {
    const [draft, setDraft] = useState(value);
    const latest = useRef(draft);
    latest.current = draft;
    useEffect(() => { setDraft({ min: value.min, max: value.max }); }, [value.min, value.max]);
    const change = (patch: Partial<DayRangeValue>) => {
        const next = { ...latest.current, ...patch };
        latest.current = next;
        setDraft(next);
        if (next.min <= next.max) onCommit(next);
    };
    return (
        <span className="day-range">
            <span className="day-range-fields">
                <span>最少<NumberField integer min={1} max={limit} value={draft.min} unit={unit} onCommit={min => change({ min })} />{unit}</span>
                <span>最多<NumberField integer min={1} max={limit} value={draft.max} unit={unit} onCommit={max => change({ max })} />{unit}</span>
            </span>
            {draft.min > draft.max && <span className="day-range-error" role="alert">最少不能比最多大，先照 {value.min}～{value.max} {unit}</span>}
        </span>
    );
}
