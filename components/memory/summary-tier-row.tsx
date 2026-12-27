"use client";

// 記憶設定：整理節奏三檔（每幾則整理一次）。只看、只改則數；保留幾則原文照原本的設定。
// 目前的則數不是這三個就顯示「自訂」。
import type { CSSProperties } from "react";
import { Gauge } from "lucide-react";
import type { MemoryConfig } from "@/lib/memory-types";
import { DEFAULT_SUMMARIZED_RAW_TAIL, SUMMARY_TIERS, matchSummaryTier, type SummaryTierId } from "@/lib/memory-types";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

export function SummaryTierRow({ config, onPick }: { config: MemoryConfig; onPick: (tier: SummaryTierId) => void }) {
    const current = matchSummaryTier(config);
    const keep = config.summarizedRawTail ?? DEFAULT_SUMMARIZED_RAW_TAIL;
    const every = config.summarizationEventInterval;
    return (
        <div className="menu-item mem-tier-item">
            <div className="mem-tier-head">
                <span className="card-icon" style={{ "--icon-color": BINDING_ACCENTS.api } as CSSProperties}>
                    <Gauge size={22} strokeWidth={1.75} />
                </span>
                <div className="menu-label-group">
                    <span className="menu-label">整理節奏</span>
                    <span className="menu-desc">每累積 {every} 則訊息整理一次，你的和他的都算{current ? "" : "（自訂）"}。AI 另外直接讀最近 {keep} 則原文</span>
                </div>
            </div>
            <div className="mem-tier-chips" role="radiogroup" aria-label="整理節奏">
                {SUMMARY_TIERS.map(tier => (
                    <button
                        key={tier.id}
                        type="button"
                        role="radio"
                        aria-checked={current === tier.id}
                        className="ui-chip mem-tier-chip"
                        {...(current === tier.id ? { "data-selected": "" } : {})}
                        onClick={() => onPick(tier.id)}
                    >
                        <span>{tier.label}</span>
                        <span className="mem-tier-nums">每 {tier.every} 則</span>
                    </button>
                ))}
            </div>
        </div>
    );
}
