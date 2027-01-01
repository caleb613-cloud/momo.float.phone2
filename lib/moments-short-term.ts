// lib/moments-short-term.ts — 短期記憶裡的朋友圈：最近幾則、有字數上限。只改送出去的那份，存著的、整理記憶用的、想起記憶用的都是原文。
import { clipText } from "./clip-text";

/** 最多帶幾則 */
export const SHORT_TERM_MOMENT_POSTS = 8;
/** 合計最多幾個字 */
export const SHORT_TERM_MOMENT_CHARS = 2500;
/** 照片只留這麼多字 */
const PHOTO_CHARS = 30;
/** 還是放不下時，太長的正文、留言留到這麼多字 */
const LONG_TEXT_CHARS = 160;

/** keep：要留的（她的留言、回她的、他自己說的）；其餘放不下時先拿掉 */
export type MomentShortLine = { before: string; text: string; after: string; keep: boolean };
export type MomentShort = { head: { before: string; text: string; after: string }; lines: MomentShortLine[] };

/** 生圖用的長描述縮成一小句 */
export function photoNote(description: string | undefined): string {
    const text = description?.replace(/\s+/g, " ").trim() ?? "";
    if (!text) return "";
    let short = text.split(/[。；;！？!?\n]/)[0].trim();
    if (Array.from(short).length > PHOTO_CHARS) {
        const parts = short.split(/(?<=[，,、])/);
        let kept = "";
        for (const part of parts) { if (Array.from(kept + part).length > PHOTO_CHARS) break; kept += part; }
        short = kept.replace(/[，,、\s]+$/, "") || clipText(short, PHOTO_CHARS);
    }
    return `，附了一張照片：${short}`;
}

const render = (moment: MomentShort, lines: readonly MomentShortLine[], max?: number): string => {
    const cut = (text: string) => max !== undefined && text.length > max ? `${clipText(text, max)}…` : text;
    return [moment.head, ...lines].map(part => `${part.before}${cut(part.text)}${part.after}`).join("\n");
};

/** entries 舊到新；回傳留下的那幾則（舊到新），content 換成短的那份 */
export function fitMoments<T extends { content: string; momentShort?: MomentShort }>(entries: readonly T[]): T[] {
    const recent = entries.slice(-SHORT_TERM_MOMENT_POSTS);
    const state = recent.map(entry => ({ entry, lines: entry.momentShort?.lines ?? [], max: undefined as number | undefined }));
    const textOf = (item: typeof state[number]) => item.entry.momentShort ? render(item.entry.momentShort, item.lines, item.max) : item.entry.content;
    const total = () => state.reduce((sum, item) => sum + textOf(item).length, 0);
    // 從最舊的開始：先拿掉別人的留言和讚，再收短長文，最後才整則拿掉（最新一則一定留）
    for (const item of state) { if (total() <= SHORT_TERM_MOMENT_CHARS) break; item.lines = item.lines.filter(line => line.keep); }
    for (const item of state) { if (total() <= SHORT_TERM_MOMENT_CHARS) break; item.max = LONG_TEXT_CHARS; }
    while (state.length > 1 && total() > SHORT_TERM_MOMENT_CHARS) state.shift();
    // 只剩一則還是太長：留言從最舊的拿掉
    while (state[0]?.lines.length > 1 && total() > SHORT_TERM_MOMENT_CHARS) state[0].lines = state[0].lines.slice(1);
    return state.map(item => ({ ...item.entry, content: textOf(item) }));
}
