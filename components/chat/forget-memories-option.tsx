"use client";

import { useEffect, useState } from "react";
import { memoriesOnlyFromMessages } from "@/lib/forget-with-messages";

/** 刪除訊息的確認視窗裡多一個勾選：相關的記憶也一起忘掉。沒有相關記憶就不出現；預設不勾。 */
export function ForgetMemoriesOption({ characterIds, messageIds, checked, onChange }: {
    characterIds: readonly string[];
    messageIds: readonly string[];
    checked: boolean;
    onChange: (next: boolean) => void;
}) {
    const [count, setCount] = useState(0);
    const who = characterIds.join("|"), what = messageIds.join("|");
    useEffect(() => {
        let here = true;
        void memoriesOnlyFromMessages(who.split("|").filter(Boolean), what.split("|").filter(Boolean))
            .then(found => { if (here) setCount(found.reduce((sum, item) => sum + item.entries.length, 0)); })
            .catch(() => { if (here) setCount(0); });
        return () => { here = false; };
    }, [who, what]);
    if (!count) return null;
    return (
        <label className="chat-forget-option">
            <input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} />
            <span>
                相關的記憶也一起忘掉
                <small>{count} 條，只從這{messageIds.length > 1 ? "幾" : ""}則訊息整理出來的；記憶庫可以復原</small>
            </span>
        </label>
    );
}
