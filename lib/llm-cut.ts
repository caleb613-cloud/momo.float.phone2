// lib/llm-cut.ts — 模型寫到一半停了（長度上限、安全過濾、其他）：夢境與劇情共用的判斷與提示文字。
import { isSafetyFinishReason, isTruncationFinishReason } from "./api-helpers";
import { isGeminiSafetyReason } from "./gemini-safety";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export type LlmCut = "length" | "safety" | "gemini_safety" | "other";

/** 這次的結束原因算不算「沒寫完就停了」：正常結束（stop／end_turn 等）或沒給原因都不算 */
export function llmCutReason(finishReason: string | undefined): LlmCut | undefined {
  if (!finishReason) return undefined;
  if (isTruncationFinishReason(finishReason)) return "length";
  if (isGeminiSafetyReason(finishReason)) return "gemini_safety";
  if (isSafetyFinishReason(finishReason)) return "safety";
  const r = finishReason.trim().toLowerCase();
  if (r === "recitation" || r === "other" || r === "malformed_function_call" || r === "spii") return "other";
  return undefined;
}

/** 各家說「正常寫完」的說法 */
const ENDED_WELL = new Set(["stop", "end_turn", "stop_sequence", "eos", "eos_token", "end", "complete", "completed", "finished", "finish", "done", "success", "finish_reason_stop"]);
/**
 * 沒說為什麼結束、或說了一個不認得的原因時，也看得出沒寫完（給有「接著寫」的長文用）：
 * 不認得的原因當作停在半路；什麼都沒說的，結尾不是一句完整的話才算。
 */
export function llmStoppedShort(finishReason: string | undefined, text: string): LlmCut | undefined {
  const known = llmCutReason(finishReason);
  if (known) return known;
  const reason = String(finishReason ?? "").trim().toLowerCase();
  if (ENDED_WELL.has(reason)) return undefined;
  if (reason && reason !== "null" && reason !== "unspecified" && reason !== "finish_reason_unspecified") return "other";
  return /[。！？!?…～~—」』”"）)】*.]$/.test(text.trim()) ? undefined : "other";
}

export const LLM_CUT_MESSAGES: Record<LlmCut, string> = {
  length: "模型寫到長度上限，在這裡停了",
  safety: "模型的安全過濾在這裡停了",
  gemini_safety: "Gemini 的安全過濾在這裡擋下了",
  other: "模型在這裡停了",
};

const APP_LABELS: Array<[RegExp, string]> = [
  [/^chat/, "聊天"], [/^moments/, "朋友圈"], [/^diary/, "日記"], [/^reading/, "閱讀"], [/^shopping/, "購物"],
  [/^xiaohongshu/, "小紅書"], [/^interview/, "在場"], [/^checkphone/, "查手機"], [/^game/, "遊戲"], [/^vn/, "漫卷"],
  [/^cocreate/, "共創"], [/^mixology/, "特調"], [/^dwelling/, "棲所"], [/^black_market/, "小劇場"], [/^letters/, "時光信"], [/^threads/, "脆"],
];
/** 沒有收尾記號就結束的服務：連兩次都這樣就是它的習慣，不再提醒；哪天又有收尾記號就重新算 */
const NO_END_KEY = "float_llm_no_end_v1";
registerKvMigration(NO_END_KEY);
const noEndTimes = new Map<string, number>();
const knownNoEnd = (): string[] => { try { const list: unknown = JSON.parse(kvGet(NO_END_KEY) ?? "[]"); return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : []; } catch { return []; } };

/** 串流收完時記一筆。回傳這次有沒有提醒「可能沒收完」 */
export function noteStreamEnd(service: string, ended: boolean): boolean {
  const known = knownNoEnd();
  if (ended) {
    noEndTimes.delete(service);
    if (known.includes(service)) kvSet(NO_END_KEY, JSON.stringify(known.filter(item => item !== service)));
    return false;
  }
  if (known.includes(service)) return false;
  const times = (noEndTimes.get(service) ?? 0) + 1;
  noEndTimes.set(service, times);
  if (times >= 2) kvSet(NO_END_KEY, JSON.stringify([...known, service].slice(-20)));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("global-notice", { detail: "這次的回覆沒有收到結束記號，可能沒收完。收到的都留著了" }));
  return true;
}

let lastNoticeAt = 0;

/** 寫到長度上限、被過濾切斷，而呼叫的 App 沒有自己說明時：跳一則提示。不重試、不多送一次。 */
export function noticeLlmCut(finishReason: string | undefined, appId?: string): boolean {
  const cut = llmCutReason(finishReason);
  if (!cut || typeof window === "undefined") return false;
  const now = Date.now();
  if (now - lastNoticeAt < 8000) return false; // 同時好幾個角色在寫，只說一次
  lastNoticeAt = now;
  const label = APP_LABELS.find(([re]) => re.test(appId ?? "chat"))?.[1];
  window.dispatchEvent(new CustomEvent("global-notice", { detail: `${label ? `${label}：` : ""}${LLM_CUT_MESSAGES[cut]}，內容可能不完整` }));
  return true;
}

/** 接著寫的指示：從斷點直接接下去，不重複 */
export function llmResumeInstruction(previousText: string): string {
  const tail = previousText.replace(/<[^>]+>/g, "").replace(/\s+$/, "").slice(-30);
  return `上一段寫到「${tail}」就斷了。從斷掉的地方直接接下去，第一個字緊接著最後一個字，不要重複已經寫過的內容，把這一段寫完。`;
}
