// lib/line-list.ts — 「一行一個」的清單欄位：打字時保留原文，存檔的是整理後的清單。

export type LineListParser = (text: string) => string[];

/** 預設的剔除文字：去頭尾空格、拿掉空行 */
export const parseStripTexts: LineListParser = text => text.split("\n").map(line => line.trim()).filter(Boolean);

/** 正則的要移除文字：只拿掉空行，空格是內容的一部分 */
export const parseTrimStrings: LineListParser = text => text.split("\n").filter(line => line.length > 0);

/** 輸入框該顯示什麼：原文整理後跟存檔一致就顯示原文；存檔從外面換掉了就顯示存檔 */
export function lineListText(draft: string | null, value: readonly string[], parse: LineListParser): string {
    if (draft !== null) {
        const parsed = parse(draft);
        if (parsed.length === value.length && parsed.every((line, i) => line === value[i])) return draft;
    }
    return value.join("\n");
}
