"use client";

// 設定 › 預設：內建文風開關。存在聊天設定裡，跟著備份。
import { useState } from "react";
import { Toggle } from "@/components/ui/form";
import { loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";

export function HouseProseRow() {
    const [on, setOn] = useState(() => loadChatAppSettings().houseProse !== false);
    const change = (value: boolean) => {
        setOn(value);
        saveChatAppSettings({ ...loadChatAppSettings(), houseProse: value });
    };
    return (
        <div className="menu-group">
            <div className="menu-item">
                <div className="menu-label-group">
                    <span className="menu-label">內建文風</span>
                    <span className="menu-desc">線下、劇情、日記、信這些長文都照同一套寫法，線上聊天不受影響</span>
                </div>
                <div className="menu-right">
                    <Toggle checked={on} onChange={change} />
                </div>
            </div>
        </div>
    );
}
