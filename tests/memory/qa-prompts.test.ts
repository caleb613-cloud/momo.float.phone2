// 工坊：真正送出去的內容、關鍵字，和改過名的工具（舊對話裡寫的是舊名）
import "./helpers/env";
import "./helpers/fake-idb";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { installFakeNetwork, textOf } from "./helpers/her-setup";

type Body = { messages: { role: string; content: unknown }[]; tools?: { function: { name: string; description: string } }[] };
const bodies: Body[] = [];
const replies: string[] = [];

async function setup(native = false) {
    installFakeNetwork([] as never);
    bodies.length = 0;
    replies.length = 0;
    globalThis.fetch = (async (_u: unknown, init: { body: string }) => {
        const body = JSON.parse(init.body);
        bodies.push(body);
        const content = replies.shift() ?? "好的。";
        return body.stream
            ? new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } })
            : new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] }), { headers: { "content-type": "application/json" } });
    }) as never;
    const s = await import("../../lib/settings-storage");
    s.saveApiConfigs([{ id: "api1", name: "a", provider: "Custom", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m", enableNativeTools: native } as never]);
    const b = s.loadBindingConfig();
    s.saveBindingConfig({ ...b, qaApiConfigId: "api1", globalDefaults: { ...b.globalDefaults, apiConfigId: "api1" } });
    return import("../../lib/qa-agent-engine");
}
const sent = (b: Body) => b.messages.map(m => `【${m.role}】\n${textOf(m as never)}`).join("\n\n");
const dump = (name: string) => { if (process.env.DUMP_QA) fs.writeFileSync(`${process.env.DUMP_QA}/qa-${name}.txt`, sent(bodies.at(-1)!)); };

test("台灣說法、中間有空格，都附得到製作說明；沒問到就不附", async () => {
    const { pickQaTopicDocs } = await import("../../lib/qa-knowledge");
    const labels = (t: string) => pickQaTopicDocs(t).map(x => x.label);
    for (const t of ["幫我寫一個自訂 App", "想做一個 app", "自定義 APP 怎麼寫", "寫個自訂應用"]) assert.deepEqual(labels(t), ["自訂 APP 製作說明"], t);
    for (const t of ["做一個迷你遊戲", "寫一個 遊戲", "做個遊戲"]) assert.deepEqual(labels(t), ["小遊戲製作說明"], t);
    assert.deepEqual(labels("我的聊天沒有回覆"), []);
});

test("工坊對話：要求台灣繁體、台灣用語、工具叫「發布」；附了說明就寫不用再讀", async () => {
    const e = await setup();
    await e.callQaAgent([], { context: [{ role: "user", content: "幫我寫一個迷你遊戲" }] as never });
    dump("game");
    const game = sent(bodies.at(-1)!);
    assert.ok(game.includes("一律用台灣繁體中文回答"));
    assert.ok(game.includes("上面已經附上「小遊戲製作說明」，不用再用「創作指南」讀同一份說明。"));
    assert.ok(game.includes("【發布】") && game.includes("[執行動作:發布(") && game.includes("【記錄回報】"));
    await e.callQaAgent([], { context: [{ role: "user", content: "聊天沒有回覆怎麼查" }] as never });
    dump("plain");
    const plain = sent(bodies.at(-1)!);
    assert.ok(!plain.includes("上面已經附上"));
    assert.doesNotMatch(plain, /釋出|反饋|轉賬|自定義|全屏|指令碼|undefined/);
    assert.equal(bodies.length, 2);
});

test("壓縮對話與原生工具版也是台灣繁體", async () => {
    const e = await setup(true);
    await e.compactQaContext([{ role: "user", content: "哈囉" }] as never);
    assert.ok(sent(bodies[0]).includes("台灣繁體中文備忘錄"));
    await e.callQaAgent([], { context: [{ role: "user", content: "聊天沒有回覆怎麼查" }] as never });
    const tools = JSON.stringify(bodies[1].tools);
    assert.ok(tools.includes("publish_item") && !tools.includes("釋出") && !tools.includes("記錄反饋"));
});

test("舊對話裡的舊工具名照樣能用，畫面顯示新名字", async () => {
    const { runQaToolCall, findQaTool } = await import("../../lib/qa-agent-tools");
    for (const name of ["釋出", "發布"]) {
        const r = await runQaToolCall({ name, args: { type: "repo", clear: true } });
        assert.deepEqual([r.name, r.success, r.resultForModel], ["發布", true, "✓ 提交暫存區已清空。"]);
    }
    assert.equal(findQaTool("記錄反饋")?.nativeName, "record_feedback");
    assert.equal(findQaTool("沒有這個"), undefined);

    const e = await setup();
    replies.push('[執行動作:釋出({"type":"repo","clear":true})]');
    await e.callQaAgent([], { context: [
        { role: "user", content: "清掉暫存" },
        { role: "assistant", content: '[執行動作:釋出({"type":"repo","clear":true})]' },
        { role: "tool", name: "釋出", content: "✓ 提交暫存區已清空。" },
        { role: "user", content: "再清一次" },
    ] as never });
    assert.equal(bodies.length, 2);
    assert.ok(String(bodies[1].messages.at(-1)!.content).includes("【發布】\n✓ 提交暫存區已清空。"));
});
