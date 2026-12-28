"use client";

// 重新生成的版本切換：最後一輪泡泡下面很小的「2/3」。接在列表最後面、不佔高度，泡泡的位置不會變。

import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReplyVersionView } from "@/lib/reply-versions";
import type { VersionLock } from "@/lib/reply-versions-store";

export const VERSION_LOCK_TEXT: Record<VersionLock, string> = {
    action: "這幾版裡，他有做過別的事（收錢、寄信、排行程這類），換了會對不起來，所以不能切換",
    memory: "這一輪已經整理進記憶，不能再切換",
    cloud: "這個聊天有接微信，雲端那份換不了，所以不能切換",
};

export function ReplyVersionPager({ view, onChange, onLocked }: { view: ReplyVersionView; onChange: (to: number) => void; onLocked: (lock: VersionLock) => void }) {
    const { index, count, lock } = view;
    const label = `${index + 1}/${count}`;
    if (lock) return (
        <div className="chat-msg-time-line chat-reply-version" data-locked="">
            <button type="button" onClick={() => onLocked(lock)} aria-label={`第 ${index + 1} 版，共 ${count} 版，不能切換`}>{label} 不能切換</button>
        </div>
    );
    return (
        <div className="chat-msg-time-line chat-reply-version" role="group" aria-label="重新生成的版本">
            <button type="button" disabled={index === 0} onClick={() => onChange(index - 1)} aria-label="上一版"><ChevronLeft aria-hidden="true" /></button>
            <span aria-live="polite" aria-label={`第 ${index + 1} 版，共 ${count} 版`}>{label}</span>
            <button type="button" disabled={index === count - 1} onClick={() => onChange(index + 1)} aria-label="下一版"><ChevronRight aria-hidden="true" /></button>
        </div>
    );
}
