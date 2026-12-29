// 小助手讀世界書：設成「他還不知道」的詞條，任何一次請求都不帶
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { createWorldBook, loadBindingConfig, loadWorldBooks, saveApiConfigs, saveBindingConfig, saveWorldBooks } from "../../lib/settings-storage";
import * as engine from "../../lib/mascot-engine";
import { executeMascotToolCall } from "../../lib/mascot-tools";
import type { MascotMsg } from "../../lib/mascot-engine";

const entry = (uid: string, comment: string, content: string, hiddenFromChar?: boolean) => ({
    uid, comment, content, key: `鍵${comment}`, constant: true, position: 0, disable: false, insertion_order: 100, use_regex: false, role: 0,
    ...(hiddenFromChar ? { hiddenFromChar } : {}),
}) as never;
const books = (...entries: never[]) => { const book = createWorldBook("雨季"); book.entries = entries; saveWorldBooks([book]); };
const context = { page: "desktop", mode: "viewing", label: "桌面", fields: {} } as never;
const run = async (name: string, args: Record<string, unknown>) => executeMascotToolCall({ name, args } as never, { pageContext: context } as never);

const sent: string[] = [];
globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
    sent.push(init.body);
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "好" } }] })}\n\n`);
}) as never;
async function ask(native: boolean, history: MascotMsg[]): Promise<string> {
    saveApiConfigs([{ id: "api1", name: "a", provider: "deepseek", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m", enableNativeTools: native } as never]);
    const binding = loadBindingConfig();
    saveBindingConfig({ ...binding, mascotApiConfigId: "api1", globalDefaults: { ...binding.globalDefaults, apiConfigId: "api1" } });
    sent.length = 0;
    await engine.mascotChatWithTools(context, history, []);
    assert.equal(sent.length, 1);
    return sent[0];
}

test("隱藏的詞條：列不出、讀不到、改不掉、刪不掉，結果裡沒有名稱和內容", async () => {
    books(entry("open", "天氣", "常下雨"), entry("t", "約定", "碼頭星期五", true));
    const out = [
        await run("列出世界書", {}), await run("列出世界書", { name: "雨季" }),
        await run("讀取詞條", { worldbook: "雨季", entryComment: "t" }),
        await run("更新詞條", { worldbook: "雨季", entryUid: "t", field: "content", value: "改掉" }),
        await run("刪除詞條", { worldbook: "雨季", entryUid: "t" }),
    ];
    assert.doesNotMatch(JSON.stringify(out), /碼頭星期五|約定/);
    assert.deepEqual(out.map((r) => r.success), [true, true, false, false, false]);
    assert.match(String(out[1].data), /天氣/);
    assert.match(String(out[2].error), /他還不知道/);
    assert.equal(loadWorldBooks()[0].entries.find((e) => e.uid === "t")?.content, "碼頭星期五");
    // 沒隱藏的照舊
    assert.match(String((await run("讀取詞條", { worldbook: "雨季", entryComment: "天氣" })).data), /常下雨/);
    assert.equal((await run("更新詞條", { worldbook: "雨季", entryUid: "open", field: "content", value: "放晴" })).success, true);
});

test("全部都隱藏時說沒有詞條；同名時讀到沒隱藏的那條", async () => {
    books(entry("t", "約定", "碼頭星期五", true));
    assert.doesNotMatch(JSON.stringify([await run("列出世界書", {}), await run("列出世界書", { name: "雨季" })]), /1 條|約定/);
    books(entry("t", "約定", "碼頭星期五", true), entry("u", "約定", "一起吃飯"));
    assert.match(String((await run("讀取詞條", { worldbook: "雨季", entryComment: "約定" })).data), /一起吃飯/);
});

const old = (native: boolean): MascotMsg[] => {
    const tool = (name: string, alias: string, id: string, text: string) => ({
        role: "tool", text, toolName: native ? alias : name, toolDisplayName: name, toolSuccess: true, ...(native ? { toolCallId: id } : {}), createdAt: "2026-01-01T00:00:00Z",
    });
    return [
        { role: "user", text: "看一下" },
        { role: "mascot", text: "好", ...(native ? { toolCalls: [{ id: "a", name: "mascot_list_worldbooks", args: { name: "雨季" } }, { id: "b", name: "mascot_read_worldbook_entry", args: { worldbook: "雨季" } }] } : {}) },
        tool("列出世界書", "mascot_list_worldbooks", "a", "世界書 雨季 共 2 條詞條：\n· [open] 天氣 — keys: 雨 (前置)\n· [t] 約定 — keys: 回家 [常駐] (前置)"),
        tool("讀取詞條", "mascot_read_worldbook_entry", "b", "uid: t\ncomment: 約定\nkey: 回家\nconstant: true\nposition: 0\ncontent:\n碼頭星期五"),
        { role: "user", text: "下一題" },
    ] as never;
};
for (const native of [true, false]) {
    test(`以前讀過的結果（${native ? "原生" : "文字"}協議）：後來隱藏或刪掉就不再送，存著的不改`, async () => {
        const history = old(native), before = JSON.stringify(history);
        books(entry("open", "天氣", "常下雨"), entry("t", "約定", "碼頭星期五"));
        assert.match(await ask(native, history), /碼頭星期五/);
        books(entry("open", "天氣", "常下雨"), entry("t", "約定", "碼頭星期五", true));
        const hidden = await ask(native, history);
        assert.doesNotMatch(hidden, /碼頭星期五|約定|回家/);
        assert.match(hidden, /天氣/);
        saveWorldBooks([]);
        assert.doesNotMatch(await ask(native, history), /碼頭星期五|約定/);
        assert.equal(JSON.stringify(history), before);
    });
}

const NATIVE: Record<string, string> = { 更新詞條: "mascot_update_worldbook_entry", 建立詞條: "mascot_create_worldbook_entry", 讀取詞條: "mascot_read_worldbook_entry" };
/** 小助手以前自己寫進詞條的那幾次呼叫，和它的結果 */
const wrote = (native: boolean, calls: Array<[string, Record<string, unknown>, string, boolean?]>): MascotMsg[] => [
    { role: "user", text: "幫我寫" },
    {
        role: "mascot",
        text: native ? "好" : `<think>想寫碼頭星期五</think>好\n${calls.map(([name, args]) => `[執行動作:${name}(${JSON.stringify(args)})]`).join("\n")}\n寫好了`,
        ...(native ? { reasoning: "想寫碼頭星期五", toolCalls: calls.map(([name, args], i) => ({ id: `c${i}`, name: NATIVE[name], args })) } : {}),
    },
    ...calls.map(([name, , text, ok = true], i) => ({ role: "tool", text, toolName: native ? NATIVE[name] : name, toolDisplayName: name, toolSuccess: ok, ...(native ? { toolCallId: `c${i}` } : {}) })),
    { role: "user", text: "下一題" },
] as never;

for (const native of [true, false]) {
    const label = native ? "原生" : "文字";
    test(`以前寫進去的（${label}協議）：詞條後來隱藏或刪掉，那次呼叫的內容不再送，配對和存檔不變`, async () => {
        const history = wrote(native, [
            ["更新詞條", { worldbook: "雨季", entryUid: "t", field: "content", value: "碼頭星期五" }, "已更新詞條 t 的 content"],
            ["建立詞條", { worldbook: "雨季", comment: "約定", key: "回家", content: "碼頭星期五" }, "已在《雨季》建立詞條「約定」(uid: t)"],
            ["更新詞條", { worldbook: "雨季", entryUid: "open", field: "content", value: "常下雨" }, "已更新詞條 open 的 content"],
        ]);
        const before = JSON.stringify(history);
        books(entry("open", "天氣", "常下雨"), entry("t", "約定", "碼頭星期五"));
        assert.match(await ask(native, history), /碼頭星期五/);
        for (const hide of [() => books(entry("open", "天氣", "常下雨"), entry("t", "改過的名字", "改過的內容", true)), () => books(entry("open", "天氣", "常下雨"))]) {
            hide();
            const body = await ask(native, history);
            assert.doesNotMatch(body, /碼頭星期五|約定|回家/);
            assert.match(body, /常下雨/);
            assert.match(body, /更新詞條|mascot_update_worldbook_entry/);
            if (native) {
                const messages = JSON.parse(body).messages as Array<{ tool_calls?: Array<{ id: string }>; tool_call_id?: string }>;
                assert.deepEqual(messages.flatMap((m) => m.tool_calls?.map((c) => c.id) ?? []), ["c0", "c1", "c2"]);
                assert.deepEqual(messages.flatMap((m) => m.tool_call_id ?? []), ["c0", "c1", "c2"]);
            } else assert.match(body, /寫好了/);
        }
        assert.equal(JSON.stringify(history), before);
    });

    test(`沒寫成的呼叫（${label}協議）：照樣帶著讓它重試，除非寫的就是隱藏的那條`, async () => {
        const history = wrote(native, [["建立詞條", { worldbook: "雨季", comment: "約定", content: "碼頭星期五" }, "非常駐詞條要有 key，否則永遠不會觸發", false]]);
        books(entry("open", "天氣", "常下雨"));
        assert.match(await ask(native, history), /碼頭星期五/);
        books(entry("open", "天氣", "常下雨"), entry("t", "約定", "碼頭星期五", true));
        assert.doesNotMatch(await ask(native, history), /碼頭星期五|約定/);
    });
}

for (const native of [true, false]) {
    test(`寫過之後，別輪思考裡提到的內容（${native ? "原生" : "文字"}協議）：詞條隱藏後不再送，沒隱藏照舊`, async () => {
        const write = wrote(native, [["更新詞條", { worldbook: "雨季", entryUid: "t", field: "content", value: "碼頭星期五" }, "已更新詞條 t 的 content"]]);
        const later = { role: "mascot", ...(native ? { text: "寫好了", reasoning: "剛寫了碼頭星期五", toolCalls: [{ id: "z", name: "mascot_navigate", args: { page: "chat" } }] } : { text: "<think>剛寫了碼頭星期五</think>寫好了" }) };
        const result = native ? [{ role: "tool", text: "已跳轉", toolName: "mascot_navigate", toolDisplayName: "導航", toolSuccess: true, toolCallId: "z" }] : [];
        const history = [...write.slice(0, -1), later, ...result, ...write.slice(-1)] as MascotMsg[];
        const before = JSON.stringify(history);
        books(entry("t", "約定", "碼頭星期五"));
        assert.match(await ask(native, history), /剛寫了碼頭星期五/);
        books(entry("t", "約定", "碼頭星期五", true));
        const body = await ask(native, history);
        assert.doesNotMatch(body, /碼頭星期五/);
        assert.match(body, /寫好了/);
        assert.equal(JSON.stringify(history), before);
    });
}
