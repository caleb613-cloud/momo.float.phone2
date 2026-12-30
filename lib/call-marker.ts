// 通話開始／結束那行記號：整則就是一個方括號才算。聊天裡提到「發起了語音通話」「活動取消了」不是記號。
type CallKind = "語音" | "視訊";
const KIND: Record<CallKind, string> = { 語音: "(?:語音|语音)", 視訊: "(?:視訊|视频)" };

export const isCallStartMarker = (content: string, kind: CallKind): boolean =>
    new RegExp(`^\\[.*(?:發起了|发起了)${KIND[kind]}(?:通話|通话)\\]$`).test(content.trim());

export const isCallEndMarker = (content: string): boolean =>
    /^\[.*(?:結束通話了|结束通话了|拒絕了|拒绝了|取消了).*(?:通話|通话)\]$/.test(content.trim());

/** 還沒接通就取消（取消鍵寫完這則馬上結束，所以會是最後一則；接通後掛斷寫的是「結束通話了」） */
export const isCallCancelMarker = (content: string | undefined): boolean =>
    /^\[我取消了群?(?:語音|視訊|影片)通話\]$/.test((content ?? "").trim());

// ── 他撥來時的第一句：接起來才說，不進聊天 ─────────────────────────────

const OPENING = /[\[［【]\s*接通第一句\s*[:：]\s*([^\]］】]*)[\]］】]|[\[［【]\s*接通第一句\s*[\]］】]\s*[:：]?[ \t]*([^\n]*)/g;
/** 還沒寫完（或漏了右括號）：到這一行結束 */
const OPENING_CUT = /[\[［【]\s*接通第一句[^\n\]］】]*$/gm;
export function takeCallOpening(text: string): { cleaned: string; opening: string } {
  if (!text || !text.includes("接通第一句")) return { cleaned: text, opening: "" };
  let opening = "";
  const keep = (value: string | undefined) => { opening ||= (value ?? "").trim(); return ""; };
  const cleaned = text.replace(OPENING, (_, inside?: string, after?: string) => keep(inside ?? after))
    .replace(OPENING_CUT, cut => keep(cut.replace(/^[\[［【]\s*接通第一句\s*[:：]?/, "")));
  return { cleaned: cleaned.replace(/\n{3,}/g, "\n\n").trim(), opening };
}
const CALL_MARK = /[\[［【]我(?:向[^\]］】\n]+)?(?:發起了|发起了)群?(?:語音|语音|視訊|视频|影片)(?:通話|通话)[\]］】]/g;
/** 存進聊天的原文：第一句一律不留；沒響的話，撥電話那行也不留 */
export function rawWithoutCall(raw: string, rang: boolean): string {
  const { cleaned } = takeCallOpening(raw);
  return rang ? cleaned : cleaned.replace(CALL_MARK, "").replace(/\n{3,}/g, "\n\n").trim();
}
/** 正在一個字一個字出現時：撥電話那行和第一句都不顯示 */
export const hideCallMarks = (text: string): string => takeCallOpening(text).cleaned.replace(CALL_MARK, "").replace(/[\[［【]\s*(?:接(?:通(?:第(?:一句?)?)?)?|我(?:向[^\]］】\n]*)?)$/, "");

export const isCallPart = ({ mediaType }: { mediaType?: string }): boolean => mediaType === "voice_call" || mediaType === "video_call";
