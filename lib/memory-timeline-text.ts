// lib/memory-timeline-text.ts
// 記憶庫時間線的顯示用小工具：貼圖標記、舊訊息的內心。只管畫面，存的內容和提示詞照舊。

import { findCustomStickerByName, loadStickerPacks, type StickerItem as CustomSticker } from "./custom-sticker-storage";
import { extractHiddenBlocks } from "./hidden-blocks";
import type { NativeTimelineEntry } from "./short-term-assembler";
import { findStickerByName } from "./sticker-data";

const STICKER_TAG = /\[表情包?\s*[：:]([^\]]*)\]/g;

/** 把 [表情包:名字]、[表情:名字] 拆出來，其餘照原文 */
export function splitStickerTags(text: string): (string | { sticker: string })[] {
    const parts: (string | { sticker: string })[] = [];
    let pos = 0;
    for (const m of text.matchAll(STICKER_TAG)) {
        if (m.index > pos) parts.push(text.slice(pos, m.index));
        parts.push({ sticker: m[1].trim() });
        pos = m.index + m[0].length;
    }
    if (pos < text.length || !parts.length) parts.push(text.slice(pos));
    return parts;
}

export const withoutStickerTags = (text: string) => text.replace(STICKER_TAG, "");

/** 找貼圖：先找說話的人和這位角色的圖集，再找其他圖集（她在群聊用的、後來改了分配的），最後才是內建 */
export function findMemorySticker(name: string, characterIds: readonly (string | undefined)[]): { custom?: CustomSticker; emoji?: string; url?: string } | null {
    if (!name) return null;
    for (const id of characterIds) {
        const custom = id ? findCustomStickerByName(id, name) : undefined;
        if (custom) return { custom };
    }
    const custom = loadStickerPacks().flatMap(pack => pack.stickers).find(item => item.name === name);
    if (custom) return { custom };
    const builtIn = findStickerByName(name);
    return builtIn?.stickerUrl || builtIn?.emoji ? { url: builtIn.stickerUrl, emoji: builtIn.emoji } : null;
}

/** 舊訊息把內心寫在正文裡，組時間線時會整段拿掉；畫面上補回來，放在這則的下面（標籤不顯示）。回傳新物件，不改原本的。 */
export function withOldInnerThoughts(events: NativeTimelineEntry[], messages: readonly { id: string; role: string; content?: string }[]): NativeTimelineEntry[] {
    const thoughts = new Map<string, string>();
    for (const msg of messages) {
        const inner = msg.role === "assistant" && msg.content ? extractHiddenBlocks(msg.content).innerMonologue : "";
        if (inner) thoughts.set(msg.id, inner);
    }
    if (!thoughts.size) return events;
    return events.map(event => {
        const inner = event.sourceApp === "chat" && (event.sourceDetail === "direct" || event.sourceDetail === "group") ? thoughts.get(event.id) : undefined;
        return inner ? { ...event, content: `${event.content}\n（內心：${inner}）` } : event;
    });
}
