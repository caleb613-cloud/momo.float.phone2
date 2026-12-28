// lib/taiwan-phrasing.ts — 「台灣繁中用語」開關：開著時提示詞加一句，人設另有指定口音時照人設。
import { TONE_RULE } from "./tone-rule";
import { loadChatAppSettings } from "./chat-storage";

export const TAIWAN_PHRASING_LINE = `說中文時用台灣的繁體中文和台灣慣用語，不用大陸用語（例如不說「嘴欠」）。${TONE_RULE}`;

export function isTaiwanPhrasingEnabled(): boolean {
    return loadChatAppSettings().taiwanPhrasing !== false;
}

/** offline：線下的口氣規則跟著內建文風那邊送，這裡不重複 */
export function buildTaiwanPhrasingLine(offline = false): string {
    if (!isTaiwanPhrasingEnabled()) return "";
    return offline ? TAIWAN_PHRASING_LINE.replace(TONE_RULE, "人設另有指定口音或語言時照人設。") : TAIWAN_PHRASING_LINE;
}
