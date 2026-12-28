"use client";

import { Slider } from "@/components/ui/form";
import { READING_LAYOUT_RANGE, shownParagraphGap, type ReadingAppearance } from "@/lib/reading-appearance";
import styles from "./reading-layout-controls.module.css";

type Layout = Pick<ReadingAppearance, "fontSize" | "lineHeight" | "paragraphGap" | "pageMargin" | "writingMode">;

const ROWS = [
    { key: "fontSize", label: "字的大小", unit: "px" },
    { key: "lineHeight", label: "行距", unit: "" },
    { key: "paragraphGap", label: "段距", unit: "px" },
    { key: "pageMargin", label: "邊距", unit: "px" },
] as const;

/** 字的大小、行距、段距、邊距、直橫排：書架的「閱讀外觀」和看書時的「閱讀設定」共用這一組 */
export function ReadingLayoutControls({ value, scrolls, onChange }: { value: Layout; /** 橫排時是連續捲動 */ scrolls: boolean; onChange: (next: Partial<Layout>) => void }) {
    const shown = { ...value, paragraphGap: shownParagraphGap(value, scrolls || value.writingMode === "vertical") };
    return (
        <div className={styles.rows}>
            {ROWS.map(({ key, label, unit }) => {
                const range = READING_LAYOUT_RANGE[key];
                return (
                    <Slider
                        key={key}
                        label={label}
                        aria-label={label}
                        // 以前存過更大或更小的，照原本的留著
                        min={Math.min(range.min, shown[key])}
                        max={Math.max(range.max, shown[key])}
                        step={range.step}
                        value={shown[key]}
                        onChange={(e) => onChange({ [key]: Number(e.target.value) })}
                        displayValue={key === "lineHeight" ? shown.lineHeight.toFixed(1) : `${shown[key]}${unit}`}
                    />
                );
            })}
            <div className={styles.direction} role="radiogroup" aria-label="直橫排">
                <span className="reading-settings-label-inline">直橫排</span>
                {(["horizontal", "vertical"] as const).map((mode) => (
                    <button key={mode} type="button" className="reading-settings-choice" role="radio" aria-checked={value.writingMode === mode} onClick={() => onChange({ writingMode: mode })}>
                        {mode === "horizontal" ? "橫排" : "直排"}
                    </button>
                ))}
            </div>
        </div>
    );
}
