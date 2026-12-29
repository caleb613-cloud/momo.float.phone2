// 工坊：上限填幾輪就做幾輪工具，最後一輪要求的動作也做完；不多打模型
import "./helpers/env";
import "./helpers/fake-idb";
import test from "node:test";
import assert from "node:assert/strict";
import { callQaAgent, type QaContextEntry } from "../../lib/qa-agent-engine";
import { loadBindingConfig, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import { setQaMaxRounds } from "../../lib/qa-prefs";

const TEXT = { delta: { content: "[執行動作:清單({})]" }, finish_reason: "stop" };
const NATIVE = { delta: { tool_calls: [{ index: 0, id: "t", type: "function", function: { name: "list_items", arguments: "{}" } }] }, finish_reason: "tool_calls" };

async function run(native: boolean, max: number, replies: object[], context: QaContextEntry[] = [{ role: "user", content: "查一下" }]) {
    saveApiConfigs([{ id: "api1", name: "a", provider: "Custom", baseUrl: "http://llm.invalid/v1", apiKey: "k", defaultModel: "m", enableNativeTools: native } as never]);
    const b = loadBindingConfig();
    saveBindingConfig({ ...b, qaApiConfigId: "api1", globalDefaults: { ...b.globalDefaults, apiConfigId: "api1" } });
    setQaMaxRounds(max);
    const sent: { messages: { role: string; content: string }[] }[] = [];
    globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
        sent.push(JSON.parse(init.body));
        const reply = replies.shift() ?? { delta: { content: "結束" }, finish_reason: "stop" };
        return new Response(`data: ${JSON.stringify({ choices: [reply] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    }) as never;
    let text = "";
    const tools: string[] = [];
    const saved = [...context];
    await callQaAgent([], { context, onContext: e => { saved.push(e); }, callbacks: { onDelta: t => { text += t; }, onToolStart: n => { tools.push(n); } } });
    return { sent, text, tools, saved };
}

for (const [label, native, reply] of [["文字", false, TEXT], ["原生", true, NATIVE]] as const) {
    for (const max of [1, 2]) test(`${label}：上限 ${max} 輪就做 ${max} 輪，請求也是 ${max} 次`, async () => {
        const r = await run(native, max, Array(max + 1).fill(reply));
        assert.equal(r.tools.length, max);
        assert.equal(r.sent.length, max);
        assert.match(r.text, /次數用完了.*繼續/);
        assert.doesNotMatch(r.text, /沒執行/);
    });
    test(`${label}：回覆「繼續」時帶著上一輪做完的結果，先後順序不亂`, async () => {
        const first = await run(native, 1, [reply]);
        assert.deepEqual(first.saved.map(e => e.role), ["user", "assistant", "tool", "assistant"]);
        const next = await run(native, 1, [], [...first.saved, { role: "user", content: "繼續" }]);
        assert.deepEqual(next.sent[0].messages.slice(1).map(m => m.role), ["user", "assistant", native ? "tool" : "user", "assistant", "user"]);
        assert.match(next.text, /結束/);
    });
}

test("只說要接著寫、沒有動作：提示跟在同一則後面，不多一則", async () => {
    const r = await run(false, 1, [{ delta: { content: "先寫一半<!--CONTINUE-->" }, finish_reason: "stop" }]);
    assert.deepEqual(r.saved.map(e => e.role), ["user", "assistant"]);
    assert.match(r.text, /次數用完了/);
    assert.equal(r.sent.length, 1);
});

test("最後一輪的動作做到一半按停止：照停止處理，不說次數用完", async () => {
    const stop = new AbortController();
    let text = "";
    await run(false, 1, []); // 先把設定鋪好
    globalThis.fetch = (async () => new Response(`data: ${JSON.stringify({ choices: [TEXT] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } })) as never;
    await assert.rejects(callQaAgent([], { context: [{ role: "user", content: "查一下" }], signal: stop.signal, callbacks: { onDelta: t => { text += t; }, onToolDone: () => { stop.abort(); } } }), { name: "AbortError" });
    assert.equal(text.trim(), "");
});
