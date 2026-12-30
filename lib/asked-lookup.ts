// lib/asked-lookup.ts — 她最新這句是在叫他上網查：緊貼最新訊息提醒一次，沒真的查就禁止說查完了。
// 只看字，不打 API；平常聊天不加。他也可以不查。
import type { ChatMessage } from "./chat-storage";
import { speechOf } from "./rested-topics";
import type { EnabledTool } from "./tool-storage";

/** 在問查了沒、說別的查、叫他別查 */
const NOT_ASKING = /[查搜](?:過|到|了|完|出)|檢查|調查|抽查|審查|盤查|偵查|搜集|搜身|查(?:我|你|他|她)?的?(?:手機|勤|崗|房|收|理|水表|稅)|(?:不用|不必|不要|不准|別|懶得|沒|有沒有|不想)(?:再|去|幫我|給我|上網)*[查搜]|(?<![幫替給])我(?:自己|剛剛?|先|再|來|去|有|想|要|會|已經)*(?:上網)?[查搜]|怎麼[查搜]/;
const ASKS = /(?:幫我|幫忙|替我|給我|你|去|快|再|先|來|可以|能不能|麻煩|直接)(?:上網|網路上)?(?:去)?[查搜]|[查搜](?:一下|一查|看看|看|詢|尋|個|嗎|吧|呢|啦|喔|$)|上網(?:查|搜|看|找)|google|估狗|(?:打開|用|開)(?:你的|那個)?(?:網頁搜尋|檢視網頁|瀏覽器)/i;
const OPENS = /(?:打開|點開|點進去|看看?|看一下)(?:一下)?(?:我(?:貼|傳|給)的)?(?:這個|這篇|那個|那篇)?(?:網頁(?!搜尋)|網址|網站|連結)|https?:\/\//i;

export function asksToLookUp(text: string): boolean {
  return OPENS.test(text) || text.split(/[，,。.！!？?\n；;～~\s]+/).some(part => part && !NOT_ASKING.test(part) && ASKS.test(part));
}

/** 要附的那一行；不用附就是空字串 */
export function lookupLine(history: readonly ChatMessage[], tools: readonly EnabledTool[], who = "你"): string {
  const names = ["網頁搜尋", "檢視網頁"].filter(name => tools.some(tool => tool.name === name));
  if (!names.length) return "";
  const hers: string[] = [];
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const line = history[i];
    if (line.mediaType === "tool_call" || line.mediaType === "tool_result") return "";
    if (speechOf(line, "user")) hers.push(line.content);
    // 他已經回過、或這一輪已經查了：不再提醒
    else if (line.role === "assistant" && !line.isRetracted) break;
  }
  if (!hers.some(asksToLookUp)) return "";
  return `對方這次是叫${who}上網查。要查，這一輪就真的執行${names.map(name => `「${name}」`).join("或")}；不想查，就照${who}的個性說不查，或逗回去。還沒拿到結果，禁止說查了、查完了、看過了，禁止編查到什麼。`;
}
