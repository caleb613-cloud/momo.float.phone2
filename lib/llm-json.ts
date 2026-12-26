// lib/llm-json.ts — 從模型回覆取出 JSON：前後夾帶說明、思考、程式碼框，或寫到一半停了都盡量讀。
import { jsonrepair } from "jsonrepair";

const isContainer = (value: unknown): boolean => !!value && typeof value === "object";

/** 讀不出物件或清單就回 null（不把整段文字當成一個字串回傳） */
export function parseLlmJson(content: string): unknown | null {
  const source = content
    .replace(/<(think|thinking|thought|reasoning)>[\s\S]*?<\/\1>/gi, "")
    .trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)(?:```|$)/i.exec(source)?.[1]?.trim();
  for (const text of [fenced, source]) {
    if (!text) continue;
    const start = text.search(/[{[]/);
    if (start < 0) continue;
    const close = text[start] === "{" ? "}" : "]";
    const end = text.lastIndexOf(close);
    const candidates = [text.slice(start), end > start ? text.slice(start, end + 1) : ""];
    for (const candidate of candidates) {
      if (!candidate) continue;
      try {
        const value: unknown = JSON.parse(candidate);
        if (isContainer(value)) return value;
      } catch { /* 往下試 */ }
    }
    // 有完整結尾就修到結尾；寫到一半停的修整段，前面寫好的留得住
    for (const candidate of candidates.reverse()) {
      if (!candidate) continue;
      try {
        const value: unknown = JSON.parse(jsonrepair(candidate));
        if (isContainer(value)) return value;
      } catch { /* 往下試 */ }
    }
  }
  return null;
}

/** 看起來想寫 JSON，但讀不出來：不能把原始碼當正文給人看 */
export function looksLikeJson(content: string): boolean {
  return /^\s*(?:```(?:json)?\s*)?[{[]\s*["{[]/i.test(content) || /"[A-Za-z_]+"\s*:/.test(content);
}
