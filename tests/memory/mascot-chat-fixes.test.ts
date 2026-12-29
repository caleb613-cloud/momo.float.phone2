// 小助手對話與引擎：清空後舊回覆作廢、動作只做一次、多分頁存檔、送給模型的歷史（假 API、假資料庫）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { loadBindingConfig, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import * as engine from "../../lib/mascot-engine";
import { loadMascotFeatureKnowledgePrompt } from "../../lib/mascot-feature-knowledge";
import { getMascotNativeLoaderName, getMascotNativeToolName, loadExpandedPackages, saveExpandedPackages } from "../../lib/mascot-tools";
import { turnOffSaveGateForTest } from "../../lib/save-gate";

// 只做這兩個庫用到的：開庫、get、put、交易完成（專案的 fake-idb 沒有「鍵另外給」的寫法）
const dbs = new Map<string, Map<string, { keyPath?: string; rows: Map<string, unknown> }>>();
let queue: Promise<void> = Promise.resolve(); // 交易一筆做完才換下一筆，跟真的讀寫交易一樣
function transaction(stores: NonNullable<ReturnType<typeof dbs.get>>) {
    let pending = 0;
    let finish!: () => void;
    const turn = queue;
    queue = new Promise<void>((resolve) => { finish = resolve; });
    const tx = { oncomplete: undefined as undefined | (() => void) };
    const settle = () => void turn.then(() => setImmediate(() => { if (pending === 0) { pending = -1; tx.oncomplete?.(); finish(); } }));
    const run = (work: () => unknown) => {
        const request = { result: undefined as unknown, onsuccess: undefined as undefined | (() => void) };
        pending += 1;
        void turn.then(() => setImmediate(() => { request.result = work(); request.onsuccess?.(); pending -= 1; settle(); }));
        return request;
    };
    settle();
    return Object.assign(tx, {
        objectStore(name: string) {
            const store = stores.get(name)!;
            return {
                get: (key: string) => run(() => structuredClone(store.rows.get(key))),
                put: (value: Record<string, unknown>, key?: string) => { const copy = structuredClone(value); return run(() => { store.rows.set(key ?? String(value[store.keyPath!]), copy); }); },
            };
        },
    });
}
globalThis.indexedDB = {
    open(name: string) {
        const request = { result: undefined as unknown, onsuccess: undefined as undefined | (() => void), onupgradeneeded: undefined as undefined | (() => void) };
        setImmediate(() => {
            const created = !dbs.has(name);
            const stores = dbs.get(name) ?? new Map();
            dbs.set(name, stores);
            request.result = {
                objectStoreNames: { contains: (n: string) => stores.has(n) },
                createObjectStore: (n: string, options?: { keyPath?: string }) => stores.set(n, { keyPath: options?.keyPath, rows: new Map() }),
                transaction: () => transaction(stores),
                close() {},
            };
            if (created) request.onupgradeneeded?.();
            request.onsuccess?.();
        });
        return request;
    },
} as never;
turnOffSaveGateForTest();

type Store = typeof import("../../lib/mascot-chat-store");
type Sent = { messages: Array<{ role: string; content: unknown; tool_call_id?: string }> };

const notices: string[] = [];
window.addEventListener("global-notice", (e) => notices.push((e as CustomEvent<string>).detail));
let frame = () => {};
globalThis.requestAnimationFrame = ((fn: FrameRequestCallback) => { frame(); setImmediate(() => fn(0)); return 0; }) as never;

const sent: Sent[] = [];
const replies: Array<string | (() => Promise<string>)> = [];
globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    const next = replies.shift() ?? sse({ content: "好" });
    return new Response(typeof next === "function" ? await next() : next);
}) as never;

function sse(delta: Record<string, unknown>) {
    return `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;
}
const nav = (id: string) => ({ id, name: getMascotNativeToolName("導航"), args: JSON.stringify({ page: "chat" }) });
const loader = (id: string) => ({ id, name: getMascotNativeLoaderName("worldbook_pack"), args: "{}" });
const calls = (list: Array<{ id: string; name: string; args: string }>, content = "") => sse({
    content,
    tool_calls: list.map((c, index) => ({ index, id: c.id, type: "function", function: { name: c.name, arguments: c.args } })),
});
const ORDER = '[執行動作:導航({"page":"chat"})]';
const PICTURE = "data:image/gif;base64,YQ==";
const context = { page: "desktop", mode: "viewing", label: "桌面", fields: {} } as never;

function useApi(native: boolean) {
    saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m", enableNativeTools: native, enableImageRecognition: true } as never]);
    const binding = loadBindingConfig();
    saveBindingConfig({ ...binding, mascotApiConfigId: "api1", globalDefaults: { ...binding.globalDefaults, apiConfigId: "api1" } });
}
const drain = () => new Promise((resolve) => setTimeout(resolve, 30));
/** 開一個新分頁：模組狀態全新，資料庫共用 */
async function tab(): Promise<Store> {
    await drain();
    delete require.cache[require.resolve("../../lib/mascot-chat-store")];
    const store = require("../../lib/mascot-chat-store") as Store;
    await store.hydrateMascotChat();
    await drain();
    return store;
}
async function fresh(native = true) {
    await drain();
    dbs.clear();
    useApi(native);
    sent.length = replies.length = notices.length = 0;
    frame = () => {};
    return tab();
}
const snap = (s: Store) => s.getMascotChatSnapshot();
const results = (s: Store) => snap(s).messages.filter((m) => m.role === "tool");
const all = (s: Store) => JSON.stringify(snap(s).sessions);

test("清空對話後，還在跑的舊回覆不寫回、不執行、不再呼叫模型", async () => {
    const s = await fresh();
    let release!: (value: string) => void;
    replies.push(() => new Promise<string>((resolve) => { release = resolve; }));
    const pending = s.sendMascotMessage({ text: "舊約定", context });
    await drain();
    s.resetMascotConversation();
    assert.equal(snap(s).isThinking, false);
    assert.equal(snap(s).sessions[0].title, "新對話");
    release(calls([nav("a")], "舊回覆"));
    await pending;
    await drain();
    assert.doesNotMatch(all(s), /舊約定|舊回覆/);
    assert.equal(results(s).length, 0);
    assert.equal(sent.length, 1);
});

test("清空時自己取的名字留著", async () => {
    const s = await fresh();
    await s.sendMascotMessage({ text: "早安", context });
    s.renameMascotSession(snap(s).activeSessionId!, "保留");
    s.resetMascotConversation();
    assert.equal(snap(s).sessions[0].title, "保留");
});

test("同一個動作原生呼叫又寫在文字裡，只做一次", async () => {
    const s = await fresh();
    replies.push(calls([nav("a")], ORDER));
    await s.sendMascotMessage({ text: "開聊天", context });
    assert.equal(results(s).length, 1);
});

test("思考區提到的動作不執行，動作參數裡的思考標籤保留", async () => {
    const s = await fresh(false);
    replies.push(sse({ content: `<think>不要執行${ORDER}</think>好的` }));
    await s.sendMascotMessage({ text: "先別動", context });
    assert.equal(results(s).length, 0);
    replies.push(sse({ content: '[執行動作:導航({"page":"<think>留著</think>"})]' }));
    const response = await engine.mascotChatWithTools(context, [{ role: "user", text: "寫預設" }], []);
    assert.equal(response.toolCalls[0]?.args.page, "<think>留著</think>");
});

test("同一輪展開又導航、同套件展開兩次：每個呼叫各有自己的結果", async () => {
    const s = await fresh();
    replies.push(calls([loader("p"), nav("a"), loader("q")]));
    await s.sendMascotMessage({ text: "開", context });
    assert.deepEqual(sent[1].messages.filter((m) => m.role === "tool").map((m) => m.tool_call_id), ["p", "a", "q"]);
});

test("畫面更新的空檔按停止：不執行，留一筆已停止", async () => {
    const s = await fresh();
    replies.push(calls([nav("a")]));
    frame = () => { if (results(s).some((m) => m.displayText?.startsWith("正在呼叫"))) s.stopMascotGeneration(); };
    await s.sendMascotMessage({ text: "開聊天", context });
    assert.deepEqual(results(s).map((m) => [m.text, m.toolCallId]), [["已停止，沒有執行", "a"]]);
    assert.equal(sent.length, 1);
    assert.equal(notices.at(-1), "操作已中止");
});

test("做滿八輪、唯一動作失敗，通知都不說完成", async () => {
    const s = await fresh();
    for (let i = 0; i < 8; i++) replies.push(calls([nav(String(i))]));
    await s.sendMascotMessage({ text: "一直做", context });
    assert.match(notices.at(-1)!, /8 輪上限.*成功 8 個/);
    assert.equal(sent.length, 8);
    replies.push(calls([{ id: "x", name: getMascotNativeToolName("讀取詞條"), args: JSON.stringify({ worldbook: "沒有這本", entryComment: "無" }) }], "我來處理"), sse({ content: "好" }));
    await s.sendMascotMessage({ text: "壞的", context });
    assert.equal(results(s).at(-1)?.toolSuccess, false);
    assert.equal(notices.at(-1), "AI助手的操作沒有成功，點開看看");
});

test("清除工具紀錄連文字裡的動作指令一起拿掉", async () => {
    const s = await fresh();
    const cleared = s.clearMascotToolHistoryMessages([{ role: "mascot", text: `好${ORDER}`, displayText: "好" }, { role: "mascot", text: ORDER, displayText: "（呼叫工具中...）" }]);
    assert.deepEqual(cleared.messages.map((m) => m.text), ["好"]);
    assert.equal(cleared.deletedMessages, 1);
});

test("歷史裁切不留沒有呼叫的結果", async () => {
    const s = await fresh();
    const bot = { role: "mascot" as const, text: "", toolCalls: [{ id: "a", name: getMascotNativeToolName("導航"), args: {} }] };
    const result = { role: "tool" as const, text: "完成", toolCallId: "a", toolName: getMascotNativeToolName("導航") };
    await engine.mascotChatWithTools(context, [bot, result, ...Array(39).fill({ role: "user", text: "問" })], []);
    assert.equal(sent[0].messages[1].role, "user");
    s.setMascotMessages([{ ...bot }, ...Array.from({ length: 50 }, () => result)]);
    assert.equal(snap(s).messages[0].role, "mascot");
});

test("原生協議：沒有編號的舊結果改成一般內容，圖片排在整批結果後面", async () => {
    await fresh();
    const call = (id: string) => ({ id, name: getMascotNativeToolName("導航"), args: {} });
    await engine.mascotChatWithTools(context, [
        { role: "user", text: "問" },
        { role: "mascot", text: ORDER },
        { role: "tool", text: "已導航", toolName: "導航" },
        { role: "mascot", text: "", toolCalls: [call("a"), call("b")] },
        { role: "tool", text: "一", toolCallId: "a", toolName: "n", images: [PICTURE] },
        { role: "tool", text: "二", toolCallId: "b", toolName: "n" },
    ], []);
    assert.deepEqual(sent[0].messages.slice(1).map((m) => m.role), ["user", "assistant", "user", "assistant", "tool", "tool", "user"]);
    assert.match(String(sent[0].messages[3].content), /已導航/);
});

test("文字協議：圖片留在自己那一句", async () => {
    await fresh(false);
    await engine.mascotChatWithTools(context, [{ role: "user", text: "以下是系統處理結果：我的截圖", images: [PICTURE] }, { role: "user", text: "再問" }], []);
    assert.match(JSON.stringify(sent[0].messages[1]), /YQ==/);
    assert.doesNotMatch(JSON.stringify(sent[0].messages[2]), /YQ==/);
});

test("回覆是一整份 JSON、或一個事件分成兩行，都讀得到", async () => {
    await fresh(false);
    for (const raw of [JSON.stringify({ choices: [{ message: { content: "回覆" } }] }), 'data: {"choices":[{"delta":\ndata: {"content":"回覆"}}]}\n\n']) {
        replies.push(raw);
        assert.deepEqual((await engine.mascotChatWithTools(context, [{ role: "user", text: "問" }], [])).reply, ["回覆"]);
    }
});

test("兩個分頁：各自的對話都留著，刪掉的不會回來", async () => {
    const a = await fresh();
    await a.sendMascotMessage({ text: "已刪字句", context });
    const old = snap(a).activeSessionId!;
    a.createMascotSession();
    const b = await tab();
    assert.ok(a.deleteMascotSession(old));
    a.createMascotSession(); // 甲在另一串寫；同一串兩邊都改時以後寫的為準
    await a.sendMascotMessage({ text: "甲頁新增", context });
    await drain();
    await b.sendMascotMessage({ text: "乙頁新增", context });
    const after = await tab();
    assert.match(all(after), /甲頁新增/);
    assert.match(all(after), /乙頁新增/);
    assert.doesNotMatch(all(after), /已刪字句/);
});

test("開庫當場丟錯：畫面照常可用，之後存檔把舊對話併回來", async () => {
    const a = await fresh();
    await a.sendMascotMessage({ text: "原本的對話", context });
    await drain();
    const open = indexedDB.open;
    indexedDB.open = () => { throw new Error("不可用"); };
    delete require.cache[require.resolve("../../lib/mascot-chat-store")];
    const b = require("../../lib/mascot-chat-store") as Store;
    await b.hydrateMascotChat();
    indexedDB.open = open;
    assert.ok(snap(b).hydrated);
    await b.sendMascotMessage({ text: "後來的", context });
    await drain();
    assert.match(all(b), /原本的對話/);
    assert.match(all(b), /後來的/);
});

test("同一句連送兩次只算一次", async () => {
    const s = await fresh();
    await Promise.all([s.sendMascotMessage({ text: "同一句", context }), s.sendMascotMessage({ text: "同一句", context })]);
    assert.equal(snap(s).messages.filter((m) => m.role === "user").length, 1);
    assert.equal(sent.length, 1);
});

test("展開過的工具集跟著各自的對話", async () => {
    const s = await fresh();
    const first = snap(s).activeSessionId!;
    saveExpandedPackages(["worldbook_pack"]);
    const second = s.createMascotSession()!;
    saveExpandedPackages(["character_pack"]);
    s.switchMascotSession(first);
    assert.deepEqual(loadExpandedPackages(), ["worldbook_pack"]);
    s.switchMascotSession(second);
    assert.deepEqual(loadExpandedPackages(), ["character_pack"]);
});

test("本機那份功能知識和內建不一樣就換掉（版本號沒改也一樣）", async () => {
    await fresh();
    const built = await loadMascotFeatureKnowledgePrompt();
    const db = await new Promise<IDBDatabase>((resolve) => { const r = indexedDB.open("AiPhoneMascotKnowledgeDB", 1); r.onsuccess = () => resolve(r.result); });
    const read = () => new Promise<{ entries: unknown[] }>((resolve) => { const r = db.transaction("knowledge", "readonly").objectStore("knowledge").get("owner-custom-features"); r.onsuccess = () => resolve(r.result); });
    const stored = await read();
    await new Promise<void>((resolve) => { const tx = db.transaction("knowledge", "readwrite"); tx.objectStore("knowledge").put({ ...stored, entries: [] }); tx.oncomplete = () => resolve(); });
    assert.equal(await loadMascotFeatureKnowledgePrompt(), built);
    assert.equal((await read()).entries.length, stored.entries.length);
});

test("要展開不存在的工具集：講明沒有，再要一次就停，不把同一份原樣重送", async () => {
    const s = await fresh();
    for (let i = 0; i < 8; i += 1) replies.push(sse({ content: '["不存在" 獲取指令:不存在]' }));
    await s.sendMascotMessage({ text: "幫我看看", context });
    replies.length = 0;
    assert.equal(sent.length, 2);
    assert.match(JSON.stringify(sent[1].messages), /沒有「不存在」這個工具集/);
});

const askMissing = (...names: string[]) => sse({ content: names.map((name) => `["${name}" 獲取指令:${name}]`).join("\n") });
const roleNotes = (messages: unknown) => ["不存在甲", "不存在乙"].filter((name) => JSON.stringify(messages).includes(`沒有「${name}」這個工具集`));

test("一次要兩個不存在的工具集：兩個都講沒有，讓它回答一次", async () => {
    const s = await fresh();
    replies.push(askMissing("不存在甲", "不存在乙"), sse({ content: "這兩個我都沒有，換個說法試試。" }));
    await s.sendMascotMessage({ text: "幫我看看", context });
    replies.length = 0;
    assert.equal(sent.length, 2);
    assert.deepEqual(roleNotes(sent[1].messages), ["不存在甲", "不存在乙"]);
    assert.match(all(s), /換個說法試試/);
});

test("每輪都要兩個不存在的工具集：第二輪就停", async () => {
    const s = await fresh();
    for (let i = 0; i < 8; i += 1) replies.push(askMissing("不存在甲", "不存在乙"));
    await s.sendMascotMessage({ text: "幫我看看", context });
    replies.length = 0;
    assert.equal(sent.length, 2);
});
