"use client";

// 記憶設定 › 自動整理：聊天時他自己把重要的事寫進長期記憶。跟聊天工具箱同一份設定（代號 memory_write），只是搬到這裡來選。
import { useState, type CSSProperties } from "react";
import { BookmarkPlus } from "lucide-react";
import { getInternalCapability, loadInternalCapabilities, MEMORY_WRITE_CAPABILITY_ID, saveInternalCapabilities } from "@/lib/internal-capability-storage";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

const CHOICES = [
    { id: "off", label: "關閉" },
    { id: "confirm", label: "先問我" },
    { id: "auto", label: "自動記住" },
] as const;
type Choice = typeof CHOICES[number]["id"];

function read(): Choice {
    const saved = getInternalCapability(MEMORY_WRITE_CAPABILITY_ID);
    return !saved?.enabled || saved.mode === "off" ? "off" : saved.mode === "auto" ? "auto" : "confirm";
}

export function RememberNowRow() {
    const [choice, setChoice] = useState<Choice>(read);
    const pick = (mode: Choice) => {
        saveInternalCapabilities(loadInternalCapabilities().map(item => item.id === MEMORY_WRITE_CAPABILITY_ID ? { ...item, mode, enabled: mode !== "off", updatedAt: Date.now() } : item));
        setChoice(mode);
    };
    return (
        <div className="menu-item mem-tier-item">
            <div className="mem-tier-head">
                <span className="card-icon" style={{ "--icon-color": BINDING_ACCENTS.memory } as CSSProperties}>
                    <BookmarkPlus size={22} strokeWidth={1.75} />
                </span>
                <div className="menu-label-group">
                    <span className="menu-label">聊天時當場記住</span>
                    <span className="menu-desc">聊到重要的事，他當場寫進長期記憶。平常有自動整理，可以不開；關掉不影響自動整理。用到的那則回覆會多用 API</span>
                </div>
            </div>
            <div className="mem-tier-chips mem-now-chips" role="radiogroup" aria-label="聊天時當場記住">
                {CHOICES.map(item => (
                    <button key={item.id} type="button" role="radio" aria-checked={choice === item.id} className="ui-chip mem-tier-chip" {...(choice === item.id ? { "data-selected": "" } : {})} onClick={() => pick(item.id)}>
                        <span>{item.label}</span>
                    </button>
                ))}
            </div>
        </div>
    );
}
