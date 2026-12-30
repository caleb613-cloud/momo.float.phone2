"use client";

import { useState } from "react";
import { NumberField } from "@/components/settings/number-field";
import { setRandomVisit } from "@/lib/random-visits";
import { VISIT_CAP_MAX, visitPrefs } from "@/lib/random-visits-store";

/** 隨機找你：這一位的時段、一天最多幾次 */
export function RandomVisitFields({ characterId, name, onChanged }: { characterId: string; name: string; onChanged: () => void }) {
    const [prefs, setPrefs] = useState(() => visitPrefs(characterId));
    const [same, setSame] = useState(false);
    const save = (change: Partial<typeof prefs>) => {
        const next = { ...visitPrefs(characterId), ...change };
        // 清空就留著原本的；開始和結束一樣不算一段
        if (!next.from || !next.to) return;
        setSame(next.from === next.to);
        if (next.from === next.to) return;
        setRandomVisit(characterId, change);
        setPrefs(visitPrefs(characterId));
        onChanged();
    };
    return (
        <div className="random-visit-fields">
            <div className="auto-api-line">
                <span>時段</span>
                <span className="auto-api-number random-visit-times">
                    <input type="time" aria-label={`${name}最早幾點`} value={prefs.from} onChange={event => save({ from: event.target.value })} />
                    至
                    <input type="time" aria-label={`${name}最晚幾點`} value={prefs.to} onChange={event => save({ to: event.target.value })} />
                </span>
            </div>
            {same && <p className="auto-api-limit" role="alert">開始和結束不能一樣，先照 {prefs.from} 至 {prefs.to}</p>}
            <div className="auto-api-line">
                <span>一天最多</span>
                <span className="auto-api-number"><NumberField integer value={prefs.cap} min={1} max={VISIT_CAP_MAX} unit="次" onCommit={cap => save({ cap })} />次</span>
            </div>
            <p className="auto-api-limit">可填 1 到 {VISIT_CAP_MAX} 次</p>
        </div>
    );
}
