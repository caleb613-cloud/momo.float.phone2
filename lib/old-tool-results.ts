// 查網頁這類的結果只在剛查完那幾輪有用：他答過以後，原文和一長串網址縮成一行，不再每輪帶著。只改送出去的，存檔不動。
import type { ChatMessage } from "./chat-storage";

/** 她又說了這麼多輪以後才縮：剛查完還會追問 */
const KEEP_TURNS = 3;
const SHORT = 160;
const NOT_HERS = new Set(["tool_result", "tool_notice", "memory_write_request"]);

/** 縮成一行 */
export function briefToolResult(content: string, name?: string): string {
  if (content.length <= SHORT) return content;
  const parts = [...content.matchAll(/<action_result name="([^"]*)"[^>]*>([\s\S]*?)<\/action_result>/g)].map(m => ({ name: m[1], body: m[2] }));
  return (parts.length ? parts : [{ name: name ?? "", body: content }]).map(part => {
    const query = /以下是「([^」\n]{1,80})」的實際搜尋結果/.exec(part.body)?.[1];
    if (query) return `[已搜尋：${query}]`;
    const text = part.body.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
    return `[已執行「${part.name || "動作"}」：${text.length > 80 ? `${text.slice(0, 80)}…` : text}]`;
  }).join("\n");
}

export function foldOldToolResults(history: readonly ChatMessage[]): ChatMessage[] {
  const out = history.map(msg => ({ ...msg }));
  let turns = 0, inHers = false;
  for (let i = out.length - 1; i >= 0; i -= 1) {
    const msg = out[i];
    const hers = msg.role === "user" && !NOT_HERS.has(msg.mediaType ?? "");
    if (hers && !inHers) turns += 1;
    if (hers || msg.role === "assistant") inHers = hers;
    if (msg.mediaType !== "tool_result" || turns < KEEP_TURNS) continue;
    msg.content = briefToolResult(msg.content, msg.nativeToolResult?.name);
    if (msg.nativeToolResult) msg.nativeToolResult = { ...msg.nativeToolResult, content: briefToolResult(msg.nativeToolResult.content, msg.nativeToolResult.name) };
  }
  return out;
}

/** 時間軸上的私聊（其他 App、線下附帶的）：同一個算法，toolShort 是縮好的那一行 */
export function foldOldToolEntries<T extends { content: string; authorType?: string; toolShort?: string }>(entries: readonly T[]): T[] {
  const out = [...entries];
  let turns = 0, inHers = false;
  for (let i = out.length - 1; i >= 0; i -= 1) {
    const { authorType, toolShort } = out[i];
    if (authorType === "user" && !inHers) turns += 1;
    if (authorType) inHers = authorType === "user";
    if (toolShort && turns >= KEEP_TURNS) out[i] = { ...out[i], content: toolShort };
  }
  return out;
}
