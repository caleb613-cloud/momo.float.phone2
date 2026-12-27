// components/chat/state-values-panel.tsx

import type { StateValue } from "@/lib/chat-storage";

// 好感度粉、佔有慾紫、焦慮值橘；其他數值用天空的深淺和灰綠，依名稱固定。顏色在 styles/tokens.css。
const sky = (depth: number) => `color-mix(in srgb,var(--c-icon-active) ${depth}%,var(--ui-sky))`;
const KNOWN_COLORS: Record<string, string> = {
    "好感度": "var(--ui-rose)",
    "佔有慾": "var(--ui-lilac)",
    "焦慮值": "var(--ui-amber-soft)",
};
const OTHER_COLORS = [sky(20), "var(--ui-sage)", sky(100)];

function nameIndex(name: string): number {
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
        hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    return Math.abs(hash) % OTHER_COLORS.length;
}

/** 每個數值的顏色。其他數值照名稱挑，同一色用過了就往下一個，全用過才重複。 */
export function stateValueColors(names: string[]): Record<string, string> {
    const colors: Record<string, string> = {};
    const used = OTHER_COLORS.map(() => 0);
    for (const name of [...new Set(names)].sort()) {
        if (KNOWN_COLORS[name]) { colors[name] = KNOWN_COLORS[name]; continue; }
        const least = Math.min(...used);
        let index = nameIndex(name);
        while (used[index] > least) index = (index + 1) % OTHER_COLORS.length;
        used[index] += 1;
        colors[name] = OTHER_COLORS[index];
    }
    return colors;
}

type Props = {
    stateValues: StateValue[];
};

export function StateValuesPanel({ stateValues }: Props) {
    if (!stateValues || stateValues.length === 0) return null;

    const colors = stateValueColors(stateValues.map(sv => sv.name));
    return (
        <div className="state-panel">
            {stateValues.map((sv) => {
                const color = colors[sv.name];
                const isHigh = sv.value > 80;
                return (
                    <div key={sv.name} className="flex items-center gap-1.5">
                        <span className="w-12 text-right ts-10 text-[var(--c-text)] font-medium shrink-0 leading-none">
                            {sv.name}
                        </span>
                        <div className="state-bar-track">
                            <div
                                className="state-bar-fill"
                                style={{
                                    width: `${sv.value}%`,
                                    background: `linear-gradient(90deg, color-mix(in srgb, ${color} 55%, transparent), color-mix(in srgb, ${color} 95%, transparent))`,
                                }}
                                {...(isHigh ? { "data-high": "" } : {})}
                            />
                        </div>
                        <span className="w-[22px] text-right ts-10 font-mono text-[var(--c-text)] font-semibold shrink-0 leading-none">
                            {Math.round(sv.value)}
                        </span>
                    </div>
                );
            })}
        </div>
    );
}
