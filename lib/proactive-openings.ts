// lib/proactive-openings.ts — 他前幾次先開口是怎麼開的：從聊天紀錄的標記（proactiveId、追發的 followUpIndex）取，不另外存。
// 沒有標記的舊訊息當作不知道，不猜。純函式。

import type { ChatMessage } from "./chat-storage";
import { clipText } from "./clip-text";

const KEEP = 5;
const MAX_CHARS = 24;
/** 不是他傳出去的訊息：工具紀錄、通知 */
const NOT_SAID = new Set(["tool_notice", "tool_call", "tool_result", "memory_write_request", "system_instruction"]);
const KINDS: Record<string, string> = { image: "照片", video: "影片", audio: "語音", sticker: "貼圖" };

/** 最近幾次，新的在前；一次裡被收回、刪掉的不算，整次都沒了就不列 */
export function proactiveOpenings(history: readonly ChatMessage[], keep = KEEP): ChatMessage[][] {
    const found: Array<{ key: string; said: ChatMessage[] }> = [];
    let key = "";
    for (const message of [...history].reverse()) {
        // 她說過話，或中間隔著別的回覆：就算追發的次數一樣，也是另一次
        if (message.role === "user" && !message.id.startsWith("_marker_")) { key = ""; continue; }
        if (message.role !== "assistant" || NOT_SAID.has(message.mediaType ?? "")) continue;
        const mark = message.proactiveId || (message.followUpIndex ? `追發${message.followUpIndex}` : "");
        if (!mark) { key = ""; continue; }
        if (mark !== key) {
            if (found.filter(item => item.said.length).length >= keep) break;
            found.push({ key: mark, said: [] });
            key = mark;
        }
        if (!message.isRetracted && (message.mediaType || message.content?.trim())) found[found.length - 1].said.unshift(message);
    }
    return found.map(item => item.said).filter(said => said.length).slice(0, keep);
}

/** 給主動訊息那一輪看的一小段；一次都沒有就是空的。hidden：這句有不能再貼出來的字 */
export function usedOpeningsText(history: readonly ChatMessage[], hidden: (text: string) => boolean = () => false): string {
    const lines = proactiveOpenings(history).map(said => {
        const [first] = said, kind = first.mediaType && first.mediaType !== "quote" ? KINDS[first.mediaType] ?? "卡片" : "";
        const text = kind ? "" : first.content.replace(/https?:\/\/\S+/g, "（連結）").replace(/\s+/g, " ").trim();
        const opening = kind ? `第一則是${kind}` : !text || hidden(text) ? "" : `「${text.length > MAX_CHARS ? `${clipText(text, MAX_CHARS)}…` : text}」`;
        return `- ${[opening, `共 ${said.length} 則`].filter(Boolean).join("，")}`;
    });
    return lines.length ? `### 你前幾次主動開口的第一則（新到舊，都用過了）\n${lines.join("\n")}\n禁止再用同樣的開頭、順序和口頭禪。` : "";
}
