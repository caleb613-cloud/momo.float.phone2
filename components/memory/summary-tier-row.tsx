"use client";

// 記憶設定：每幾則整理一次，三檔或自己填。只看、只改則數；保留幾則原文照原本的設定。
// 目前的則數不是這三個就顯示「自訂」。
import { useState, type CSSProperties } from "react";
import { NumberField } from "@/components/settings/number-field";
import { Gauge } from "lucide-react";
import type { MemoryConfig } from "@/lib/memory-types";
import { DEFAULT_SUMMARIZED_RAW_TAIL, SUMMARY_TIERS, matchSummaryTier, type SummaryTierId } from "@/lib/memory-types";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

export function SummaryTierRow({ config, onPick, onCustom }: { config: MemoryConfig; onPick: (tier: SummaryTierId) => void; onCustom: (every: number) => void }) {
    const [filling, setFilling] = useState(false);
    const current = matchSummaryTier(config);
    const keep = config.summarizedRawTail ?? DEFAULT_SUMMARIZED_RAW_TAIL;
    const every = config.summarizationEventInterval;
    const custom = filling || !current;
    return (
        <div className="menu-item mem-tier-item">
            <div className="mem-tier-head">
                <span className="card-icon" style={{ "--icon-color": BINDING_ACCENTS.api } as CSSProperties}>
                    <Gauge size={22} strokeWidth={1.75} />
                </span>
                <div className="menu-label-group">
                    <span className="menu-label">整理節奏</span>
                    <span className="menu-desc">每累積 {every} 則訊息整理一次，你的和他的都算。AI 另外直接讀最近 {keep} 則原文</span>
                </div>
            </div>
            <div className="mem-tier-chips" role="radiogroup" aria-label="整理節奏">
                {SUMMARY_TIERS.map(tier => (
                    <button
                        key={tier.id}
                        type="button"
                        role="radio"
                        aria-checked={!custom && current === tier.id}
                        className="ui-chip mem-tier-chip"
                        {...(!custom && current === tier.id ? { "data-selected": "" } : {})}
                        onClick={() => { setFilling(false); onPick(tier.id); }}
                    >
                        <span>{tier.label}</span>
                        <span className="mem-tier-nums">每 {tier.every} 則</span>
                    </button>
                ))}
                <button type="button" role="radio" aria-checked={custom} className="ui-chip mem-tier-chip" {...(custom ? { "data-selected": "" } : {})} onClick={() => setFilling(true)}>
                    <span>自己填</span>
                    <span className="mem-tier-nums">10～200</span>
                </button>
            </div>
            {custom ? (
                <label className="mem-tier-custom">每 <NumberField integer value={every} min={10} max={200} unit="則" onCommit={onCustom} /> 則整理一次</label>
            ) : null}
        </div>
    );
}
