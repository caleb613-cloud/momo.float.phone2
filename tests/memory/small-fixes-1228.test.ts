// 長測小毛病：少打 API、收多少留多少、群聊認人、工具箱拔掉兩項（假模型、假網路）
process.env.TZ = "Asia/Taipei";
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { isStreamingUnsupportedError } from "../../lib/provider-error-text";
import { callQaChat } from "../../lib/qa-agent-engine";
import { requestScheduleText } from "../../lib/calendar-engine";
import { sendLLMStreamRequest } from "../../lib/chat-engine";
import { noteStreamEnd } from "../../lib/llm-cut";
import { parseGroupChatResponse } from "../../lib/group-chat-engine";
import { getLedgerRecap, isRecapStale, summarizeMonth, type LedgerEntry } from "../../lib/ledger";
import { beginDiaryGeneration, endDiaryGeneration } from "../../lib/diary-generating-tracker";
import { generateDiaryEntryForCharacter } from "../../lib/diary-entry-engine";
import { getEnabledInternalCapabilities, loadInternalCapabilities, saveInternalCapabilities } from "../../lib/internal-capability-storage";
import { loadRestTools, saveRestTools } from "../../lib/tool-storage";
import { nextAtBottom } from "../../components/chat/scroll-hold";
import { loadApiConfigs } from "../../lib/settings-storage";
import { readFileSync } from "node:fs";

const sse = (...parts: string[]) => new Response(parts.map(part => `data: ${part}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
const delta = (content: string, finish?: string) => JSON.stringify({ choices: [{ delta: { content }, ...(finish ? { finish_reason: finish } : {}) }] });
const whole = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
async function net<T>(answer: (body: { stream?: boolean; messages: { content: unknown }[] }, n: number) => Response, run: () => Promise<T>) {
  const old = globalThis.fetch, sent: { stream?: boolean; messages: { content: unknown }[] }[] = [];
  (globalThis as { fetch: unknown }).fetch = async (_url: string, init: { body: string }) => { const body = JSON.parse(init.body); sent.push(body); return answer(body, sent.length); };
  try { return { value: await run().then(value => ({ value }), (error: Error) => ({ error })), sent }; } finally { globalThis.fetch = old; }
}

test("263 工坊：一整份 JSON 直接用；限流、太長、空的不再送一次；真的不收串流才改", async () => {
  newChar();
  const ask = () => callQaChat([{ role: "user", content: "你好" }] as never);
  const ok = await net(() => whole("好。"), ask);
  assert.equal(ok.sent.length, 1); assert.equal((ok.value as { value: { content: string } }).value.content, "好。");
  for (const bad of [() => new Response("rate limit", { status: 429 }), () => new Response("context length exceeded", { status: 400 }), () => whole("")]) assert.equal((await net(bad, ask)).sent.length, 1);
  const plain = await net((body, n) => n === 1 ? new Response("stream is not supported", { status: 400 }) : whole("好。"), ask);
  assert.deepEqual(plain.sent.map(body => Boolean(body.stream)), [true, false]);
});

test("264 日曆：內容太長不當成不支援串流；真的不支援時下一次關掉串流", async () => {
  newChar(); const api = { ...loadApiConfigs()[0], baseUrl: "http://cal.test/v1" };
  const ask = () => requestScheduleText({ apiConfig: api, preset: null, regexes: [], ownerName: "阿澈" } as never, [{ role: "user", content: "排" }] as never, true);
  assert.equal((await net(() => new Response("context length exceeded", { status: 400 }), ask)).sent.length, 1);
  const plain = await net((_b, n) => n === 1 ? new Response("streaming not allowed", { status: 400 }) : whole("排好"), ask);
  assert.deepEqual(plain.sent.map(body => Boolean(body.stream)), [true, false]);
  assert.equal(isStreamingUnsupportedError(new Error("API Stream 404: model not found")), false);
});

test("262 線下摘要：單人和群聊最多只補一次", () => {
  for (const file of ["lib/chat-engine.ts", "lib/group-chat-engine.ts"]) assert.match(readFileSync(file, "utf8"), /MAX_SUMMARY_RETRY = [^;]*\? 0 : 1;/);
});

test("257 字收到就交出去，只扣住像時間戳的括號", async () => {
  newChar(); const got: string[] = [];
  const parts = ["保留一半的測試。", "（笑）走吧", "(2026-12-28 ", "10:00) 到了", "（20"];
  await net(() => sse(...parts.map(part => delta(part)), delta("", "stop"), "[DONE]"), () => sendLLMStreamRequest(loadApiConfigs()[0], null, [{ role: "user", content: "x" }] as never, [], undefined, {}, { onDelta: text => { got.push(text); } }));
  assert.deepEqual(got.slice(0, 2), ["保留一半的測試。", "（笑）走吧"]);
  assert.equal(got.join(""), "保留一半的測試。（笑）走吧到了（20");
});

test("258 沒有收尾記號：內容留著、提醒一次；同一個服務連兩次都這樣就不再跳", async () => {
  newChar(); const notices: string[] = [];
  const win = globalThis as unknown as { window: EventTarget }; const listen = (e: Event) => notices.push((e as CustomEvent).detail);
  win.window.addEventListener("global-notice", listen);
  const api = { ...loadApiConfigs()[0], baseUrl: "http://noend.test/v1" };
  const ask = () => sendLLMStreamRequest(api, null, [{ role: "user", content: "x" }] as never, [], undefined, {}, {});
  const r = await net(() => sse(delta("明天就約在七點，記得帶")), ask);
  assert.equal((r.value as { value: { content: string } }).value.content, "明天就約在七點，記得帶"); assert.equal(r.sent.length, 1);
  assert.equal(notices.length, 1);
  await net(() => sse(delta("a")), ask); await net(() => sse(delta("b")), ask); await net(() => sse(delta("c")), ask);
  assert.equal(notices.length, 2, "知道是它的習慣就不跳了");
  await net(() => sse(delta("d"), "[DONE]"), ask); await net(() => sse(delta("e", "stop")), ask);
  assert.equal(notices.length, 2);
  assert.equal(noteStreamEnd("x|y", true), false);
  win.window.removeEventListener("global-notice", listen);
});

test("252 253 群聊：少了括號也認得出是誰；對不到不硬塞；緊鄰一字不差的只留一則", () => {
  const names = new Map([["測試甲", "a"], ["測試乙", "b"], ["乙", "c"]]);
  const parse = (text: string) => parseGroupChatResponse(text, names).map(item => [item.characterId, item.responseText]);
  assert.deepEqual(parse("測試乙：今天有空\n乙: 我也是"), [["b", "今天有空"], ["c", "我也是"]]);
  assert.deepEqual(parse("[測試甲]: 我說：好\n時間：七點"), [["a", "我說：好\n時間：七點"]]);
  assert.deepEqual(parse("[測試乙]: 重複吧。\n[測試乙]: 重複吧。\n[測試甲]: 重複吧。\n[測試乙]: 重複吧。"), [["b", "重複吧。"], ["a", "重複吧。"], ["b", "重複吧。"]]);
});

test("260 同一位正在寫日記時不再送一次", async () => {
  const { id } = newChar(); beginDiaryGeneration(id);
  const r = await net(() => whole("{}"), () => generateDiaryEntryForCharacter(id, [], "timer"));
  assert.equal(r.sent.length, 0); assert.match((r.value as { error: Error }).error.message, /正在寫/); endDiaryGeneration(id);
});

test("265 記帳回顧：改帳後標明，按更新才再送一次；舊的沒記數字不亂標", async () => {
  const { id } = newChar(); const month = "2026-12";
  const of = (amount: number) => summarizeMonth([{ id: "1", type: "expense", amount, category: "餐飲", note: "", date: "2026-12-03" } as LedgerEntry], month);
  assert.equal((await net(() => whole("省著點"), () => getLedgerRecap(month, id, of(45), 100))).sent.length, 1);
  assert.equal(isRecapStale(month, id, of(45), 100), false); assert.equal(isRecapStale(month, id, of(145), 100), true);
  assert.equal((await net(() => whole("x"), () => getLedgerRecap(month, id, of(145), 100))).sent.length, 0, "不自動更新");
  const again = await net(() => whole("花多了"), () => getLedgerRecap(month, id, of(145), 100, true));
  assert.equal(again.sent.length, 1); assert.match(JSON.stringify(again.sent[0].messages), /145/); assert.equal(isRecapStale(month, id, of(145), 100), false);
});

test("工具箱：搜尋和天氣查詢拔掉，舊安裝存的也不見；便籤牆關著時不送給模型、設定還在", () => {
  saveRestTools([{ id: "builtin_weather", name: "天氣查詢", enabled: true }, { id: "builtin_search", name: "搜尋", enabled: true }, { id: "mine", name: "天氣查詢", endpoint: "https://a.test", enabled: true }] as never);
  assert.deepEqual(loadRestTools().map(tool => tool.id).sort(), ["builtin_web_reader", "builtin_web_search", "mine"], "只認 id，自己做的同名工具不動");
  saveInternalCapabilities(loadInternalCapabilities().map(item => item.name === "便籤牆" ? { ...item, enabled: true } : item));
  assert.ok(!getEnabledInternalCapabilities("chat").some(item => item.name === "便籤牆"));
  assert.equal(loadInternalCapabilities().find(item => item.name === "便籤牆")?.enabled, true);
});

test("307 停在最底：照片撐開不算她捲走，往上移才算", () => {
  assert.equal(nextAtBottom(true, 1000, 1000, 2950, true), true); assert.equal(nextAtBottom(true, 1000, 600, 2950, false), true); assert.equal(nextAtBottom(true, 1000, 900, 300, true), false);
  assert.equal(nextAtBottom(false, 900, 1200, 10, true), true); assert.equal(nextAtBottom(false, 900, 950, 500, true), false);
});
