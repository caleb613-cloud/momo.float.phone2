"use client";

// 記憶設定：整理節奏三檔（保留最近幾則原文／每幾則整理一次）。
// 只是一次設好兩個數字；目前的數字對不上任何一檔就顯示「自訂」，不會改掉使用者原本的設定。
import type { CSSProperties } from "react";
import { Gauge } from "lucide-react";
import type { MemoryConfig } from "@/lib/memory-types";
import { DEFAULT_MEMORY_CONFIG, DEFAULT_SUMMARIZED_RAW_TAIL, SUMMARY_TIERS, matchSummaryTier, type SummaryTierId } from "@/lib/memory-types";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

export function SummaryTierRow({ config, onPick }: { config: MemoryConfig; onPick: (tier: SummaryTierId) => void }) {
    const current = matchSummaryTier(config);
    const keep = config.summarizedRawTail ?? DEFAULT_SUMMARIZED_RAW_TAIL;
    const every = config.summarizationEventInterval;
    // 沒動過的預設不叫自訂
    const custom = config.summarizedRawTail !== undefined || every !== DEFAULT_MEMORY_CONFIG.summarizationEventInterval;
    return (
        <div className="menu-item mem-tier-item">
            <div className="mem-tier-head">
                <span className="card-icon" style={{ "--icon-color": BINDING_ACCENTS.api } as CSSProperties}>
                    <Gauge size={22} strokeWidth={1.75} />
                </span>
                <div className="menu-label-group">
                    <span className="menu-label">整理節奏</span>
                    <span className="menu-desc">每累積 {every} 則訊息整理一次，你的和他的都算{current || !custom ? "" : "（自訂）"}。AI 另外直接讀最近 {keep} 則原文</span>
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
