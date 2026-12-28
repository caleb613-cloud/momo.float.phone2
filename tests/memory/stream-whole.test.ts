// 一次收完的請求改成邊收邊等：結果要跟非串流一樣，而且任何情況都只送一次（假 API）
import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { simpleLLMCall } from "../../lib/api-helpers";
import { sendLLMRequest, sendLLMStreamRequest } from "../../lib/chat-engine";
import { STREAM_BROKEN_MESSAGE } from "../../lib/llm-stream-collect";
import { resolveGroupDrop, type DragRow } from "../../lib/preset-drag";

type Sent = { url: string; body: Record<string, unknown> };
let sent: Sent[] = [];
let answer: (req: Sent) => Response | Promise<Response> = () => new Response("");
globalThis.fetch = (async (url: unknown, init: RequestInit) => {
    const req = { url: String(url), body: JSON.parse(String(init.body)) };
    sent.push(req);
    return answer(req);
}) as typeof fetch;
console.log = () => {}; console.warn = () => {}; console.info = () => {};
beforeEach(() => { sent = []; });

let n = 0;
/** 每個測試一個新網址：哪些服務不收串流是照網址記的 */
const cfg = (provider = "openai") => ({ id: `a${++n}`, name: "假", provider, apiKey: "k", baseUrl: `https://relay${n}.test/v1`, defaultModel: "m" }) as never;
const sse = (events: unknown[], done = true) => new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join("") + (done ? "data: [DONE]\n\n" : ""), { headers: { "Content-Type": "text/event-stream" } });
const delta = (content: string, finish?: string) => ({ choices: [{ index: 0, delta: { content }, finish_reason: finish ?? null }] });
const broken = (events: unknown[]) => new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join(""))); setTimeout(() => c.error(new TypeError("Load failed")), 5); },
}));
const ask = (config: never) => simpleLLMCall(config, [{ role: "system", content: "s" }, { role: "user", content: "u" }], { max_tokens: 50 });
const chat = (config: never, options = {}) => sendLLMRequest(config, null, [{ role: "user", content: "u" }] as never, [], {}, options);

test("OpenAI 相容：拼回整段、結束原因、用量；長度上限照樣看得出來", async () => {
    answer = () => sse([delta("風很"), delta("大。"), delta("", "stop"), { choices: [], usage: { prompt_tokens: 3 } }]);
    assert.deepEqual(await ask(cfg()), { content: "風很大。", finishReason: "stop", wasTruncated: false });
    assert.equal(sent[0].body.stream, true);
    answer = () => sse([delta("寫到"), delta("一半", "length")]);
    const cut = await ask(cfg());
    assert.deepEqual([cut.content, cut.wasTruncated], ["寫到一半", true]);
});

test("Gemini 官方：思考不混進正文、結束原因、安全過濾、網址", async () => {
    const part = (text: string, x = {}, c = {}) => ({ candidates: [{ content: { role: "model", parts: [{ text, ...x }] }, ...c }] });
    answer = () => sse([part("想一下", { thought: true }), part("風很"), part("大。", {}, { finishReason: "STOP" })], false);
    const config = cfg("Google");
    assert.deepEqual(await ask(config), { content: "風很大。", finishReason: "STOP", wasTruncated: false });
    assert.match(sent[0].url, /:streamGenerateContent\?alt=sse&key=k$/);
    let reasoning = "", finish = "";
    assert.equal(await chat(config, { onReasoning: (t: string) => { reasoning = t; }, onFinishReason: (r: string) => { finish = r; } }), "風很大。");
    assert.deepEqual([reasoning, finish], ["想一下", "STOP"]);
    answer = () => sse([part("寫到一半", {}, { finishReason: "MAX_TOKENS" })], false);
    assert.equal((await ask(config)).wasTruncated, true);
    answer = () => sse([{ promptFeedback: { blockReason: "PROHIBITED_CONTENT" } }], false);
    sent = [];
    const blocked = await ask(config);
    assert.equal(blocked.content, null);
    assert.match(blocked.error ?? "", /Gemini/);
    assert.equal(sent.length, 1);
});

test("Claude 官方：正文、結束原因", async () => {
    answer = () => sse([
        { type: "message_start", message: { model: "m", usage: { input_tokens: 5 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "風很" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "大" } },
        { type: "message_delta", delta: { stop_reason: "max_tokens" }, usage: { output_tokens: 2 } },
        { type: "message_stop" }], false);
    const result = await ask({ ...(cfg("Anthropic") as object), baseUrl: "" } as never);
    assert.deepEqual([result.content, result.finishReason, result.wasTruncated, sent[0].body.stream], ["風很大", "max_tokens", true, true]);
});

test("中轉站不理會串流、直接回整份 JSON：讀那一份，不多送", async () => {
    answer = () => Response.json({ choices: [{ message: { content: "一整份" }, finish_reason: "stop" }] });
    assert.equal((await ask(cfg())).content, "一整份");
    assert.equal(await chat(cfg()), "一整份");
    assert.equal(sent.length, 2);
});

test("中轉站拒收串流：這次只送一次並報錯；下一次改用原本的方式，之後都記得", async () => {
    const config = cfg();
    answer = req => req.body.stream ? new Response("stream is not supported", { status: 400 }) : Response.json({ choices: [{ message: { content: "好" }, finish_reason: "stop" }] });
    assert.equal((await ask(config)).content, null);
    assert.equal(sent.length, 1, "沒有自動再送");
    assert.equal((await ask(config)).content, "好");
    assert.equal(await chat(config), "好");
    assert.deepEqual(sent.map(req => Boolean(req.body.stream)), [true, false, false]);
});

test("跟串流無關的錯誤不會關掉串流", async () => {
    const config = cfg();
    for (const status of [400, 401, 429, 500]) {
        answer = () => new Response("bad", { status });
        await ask(config);
    }
    answer = () => sse([delta("好", "stop")]);
    await ask(config); await ask(config);
    assert.equal(sent.at(-1)!.body.stream, true);
});

test("先走串流被拒、呼叫方改用一般請求時，那一次就是一般請求", async () => {
    const config = cfg();
    answer = req => req.body.stream ? new Response("nope", { status: 400 }) : Response.json({ choices: [{ message: { content: "好" }, finish_reason: "stop" }] });
    await assert.rejects(sendLLMStreamRequest(config, null, [{ role: "user", content: "u" }] as never, []));
    assert.equal(await chat(config), "好");
    assert.deepEqual(sent.map(req => Boolean(req.body.stream)), [true, false]);
});

test("寫到一半斷線：說清楚、不當成寫完、不自動重送", async () => {
    answer = () => broken([delta("寫到一半")]);
    assert.deepEqual(await ask(cfg()), { content: null, error: STREAM_BROKEN_MESSAGE });
    await assert.rejects(chat(cfg()), { message: STREAM_BROKEN_MESSAGE });
    answer = () => sse([delta("寫到一半"), { error: { message: "upstream" } }]);
    assert.equal((await ask(cfg())).error, STREAM_BROKEN_MESSAGE);
    answer = () => sse([{ candidates: [{ content: { parts: [{ text: "寫到一半" }] } }] }], false);
    assert.equal((await ask(cfg("Google"))).error, STREAM_BROKEN_MESSAGE);
    assert.equal(sent.length, 4);
});

test("沒有任何收尾記號：先當成沒寫完；連兩次就改回原本的方式", async () => {
    const config = cfg();
    answer = req => req.body.stream ? sse([delta("看起來寫完了。")], false) : Response.json({ choices: [{ message: { content: "好" }, finish_reason: "stop" }] });
    for (let i = 0; i < 2; i++) assert.equal((await ask(config)).wasTruncated, true);
    assert.deepEqual([(await ask(config)).content, sent.length, Boolean(sent[2].body.stream)], ["好", 3, false]);
});

test("取消：照原本的錯誤往外丟，不當成斷線", async () => {
    const stop = new AbortController();
    globalThis.setTimeout(() => stop.abort(), 10);
    answer = () => new Response(new ReadableStream({ start(c) {
        c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(delta("一"))}\n\n`));
        stop.signal.addEventListener("abort", () => c.error(stop.signal.reason));
    } }));
    const result = await simpleLLMCall(cfg(), [{ role: "user", content: "u" }], { signal: stop.signal });
    assert.equal(result.content, null);
    assert.notEqual(result.error, STREAM_BROKEN_MESSAGE);
    assert.equal(sent.length, 1);
});

test("預設拖曳：放在折疊行或組標題上，順序不會丟", () => {
    const all = ["a", "b", "c", "d", "e"].map(identifier => ({ identifier }));
    const [a, b, c, d, e] = all;
    const move = (rows: DragRow<{ identifier: string }>[], from: number, to: number) => {
        const row = rows[from]; if (row.type !== "item") throw new Error();
        const list = [...all], at = list.indexOf(row.prompt as typeof a);
        const target = resolveGroupDrop(rows, from, to, all, at, prompt => prompt === row.prompt);
        if (target < 0) return "";
        list.splice(target, 0, ...list.splice(at, 1));
        return list.map(item => item.identifier).join("");
    };
    const folded: DragRow<{ identifier: string }>[] = [{ type: "item", prompt: a }, { type: "collapsed", prompts: [b, c] }, { type: "item", prompt: d }, { type: "item", prompt: e }];
    assert.equal(move(folded, 0, 1), "bcade", "往下越過折疊行：落在這組後面");
    assert.equal(move(folded, 3, 1), "aebcd", "往上拖到折疊行：落在這組前面");
    const open: DragRow<{ identifier: string }>[] = [{ type: "item", prompt: a }, { type: "collapse-header", count: 2 }, { type: "item", prompt: b }, { type: "item", prompt: c }, { type: "item", prompt: d }, { type: "item", prompt: e }];
    assert.equal(move(open, 4, 1), "adbce", "放在組標題上：落在第一條前面");
});
