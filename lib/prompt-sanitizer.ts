import { extractHiddenBlocks } from "./hidden-blocks";
import { parseStateValues } from "./state-value-parser";

export function stripStateAndInnerForPrompt(text: string): string {
    if (!text) return "";
    const withoutState = parseStateValues(text).cleanText;
    // 舊訊息裡漏寫收尾的 [內心] 也在這裡拿掉，不再送給模型
    return extractHiddenBlocks(withoutState).cleaned
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}
