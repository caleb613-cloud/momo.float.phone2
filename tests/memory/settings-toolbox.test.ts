// 工具箱：編輯、匯入、授權不蓋掉別的工具；查手機和資料檔案不給錯人、不露出收回的內容、資料多時說清楚
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import * as localDataSecrets from "../../lib/local-data-secrets";
import * as storage from "../../lib/tool-storage";
import * as caps from "../../lib/internal-capability-storage";
import * as drafts from "../../lib/toolbox-draft";
import * as chat from "../../lib/chat-storage";
import * as modules from "../../lib/data-management/modules";
import * as clip from "../../lib/clip-text";
import * as abort from "../../lib/abort-utils";
import { BUILTIN_PHONE_WORKFLOWS } from "../../lib/builtin-phone-workflows";
import { buildShoppingShippingTimeline } from "../../lib/shopping-payment-request";

type Node = { type: unknown; props: Record<string, any> };
const later = () => { let done!: (value?: any) => void; const promise = new Promise<any>(resolve => { done = resolve; }); return { done, promise }; };
const typed = (value: string) => ({ target: { value } });
const FILE = "components/settings/toolbox-settings.tsx";
const text = (node: Node): string => [node.props.children].flat(9).map((kid: any) => typeof kid === "string" ? kid : kid?.props ? text(kid) : "").join("");

function page() {
    newChar();
    const rest = { ...storage.createRestTool("天氣"), endpoint: "https://a.invalid" };
    storage.saveRestTools([rest]); storage.saveCompositeTools([]); storage.saveCompositeToolPackages([]); storage.saveRestToolPackages([]);
    storage.saveMcpServers([storage.createMcpServer("伺服器", "https://b.invalid")]); caps.saveInternalCapabilities([]);
    const found = later(), auth = later(); let menu: any;
    const mounted = mountFile(FILE, "ToolboxSettings", {
        "@/lib/tool-storage": storage, "@/lib/internal-capability-storage": caps, "@/lib/toolbox-draft": drafts, "@/lib/chat-storage": chat, "@/lib/custom-app-sdk-registry": { loadCustomAppChatTools: () => [] },
        "@/lib/settings-storage": { resolveUserIdentity: () => ({ name: "小滿" }) }, "@/lib/user-macro": { fillCardNames: (value: string) => value }, "@/components/phone-settings-app": { SettingsContext: { val: { setSubpageRightAction: (_: string, value: any) => { menu = value; } } } },
        "@/lib/tool-executor": { discoverMcpTools: () => found.promise, startMcpOAuth: () => auth.promise },
    }, { window: new EventTarget() });
    const draw = () => mounted.render(); draw(); draw();
    const dialog = (label: string) => draw().find(node => node.props.confirmLabel === label)?.props;
    const press = (label: string) => draw().find(node => node.type === "button" && text(node).trim() === label)!.props.onClick();
    return {
        draw, dialog, press, found, auth, menu: () => menu, done: () => dialog("完成")!.onConfirm(),
        open: (name: string) => draw().find(node => node.type === "button" && node.props.onClick && text(node).startsWith(name))!.props.onClick(),
        fill: (placeholder: string, value: string) => draw().find(node => node.props.placeholder === placeholder)!.props.onChange(typed(value)),
        notice: () => draw().find(node => node.props.confirmLabel === "我知道了")?.props.title as string | undefined,
        read: (content: Promise<string>) => draw().find(node => node.props.type === "file")!.props.onChange({ target: { files: [{ text: () => content }] } }) as Promise<void>,
    };
}
const pack = (body: Record<string, unknown>) => JSON.stringify({ format: "ai-phone-toolbox", version: 1, ...body });

test("另一頁剛加的工具，這一頁切開關不會洗掉；匯入時改過的也還在", async () => {
    const one = page(); storage.saveRestTools([...storage.loadRestTools(), storage.createRestTool("另一頁加的")]);
    const toggle = one.draw().filter(node => typeof node.props.checked === "boolean")[0]; toggle.props.onChange(!toggle.props.checked);
    assert.deepEqual(storage.loadRestTools().filter(item => !item.builtIn).map(item => item.name).sort(), ["另一頁加的", "天氣"].sort());
    const two = page(), file = later(), wait = two.read(file.promise);
    two.open("天氣"); two.fill("這個工具做什麼", "新說明"); two.done();
    file.done(pack({ restPackages: [storage.createRestToolPackage("一包")] })); await wait;
    assert.equal(storage.loadRestTools().find(item => item.name === "天氣")?.description, "新說明"); assert.ok(storage.loadRestToolPackages().some(item => item.name === "一包"));
});

test("匯入：同名、同編號的流程各有各的；內建能力的步驟不跟著同名工具改名", async () => {
    const one = page(); storage.saveRestTools([{ ...storage.createRestTool("寫入記憶"), endpoint: "https://a.invalid" }]);
    const flow = (id: string, name: string, steps: any[] = []) => ({ ...storage.createCompositeTool(name), id, steps });
    const rest = { ...storage.createRestTool("寫入記憶"), id: "r", endpoint: "https://c.invalid" };
    await one.read(Promise.resolve(pack({ restTools: [rest], compositeTools: [
        flow("x", "流程", [{ id: "1", toolType: "internal", toolName: "寫入記憶" }, { id: "2", toolType: "rest", toolName: "寫入記憶", toolId: "r" }]), flow("x", "流程"), flow("y", "另一個", [{ id: "1", toolType: "composite", toolName: "流程", toolId: "x" }]),
    ] })));
    const made = storage.loadCompositeTools().filter(item => !item.builtIn);
    assert.equal(new Set(made.map(item => item.id)).size, 3); assert.equal(new Set(made.map(item => item.name)).size, 3);
    const imported = storage.loadRestTools().find(item => item.endpoint === "https://c.invalid")!;
    assert.equal(made[0].steps[0].toolName, "寫入記憶"); assert.equal(made[0].steps[1].toolName, imported.name); assert.equal(made[0].steps[1].toolId, imported.id);
    assert.equal(made[2].steps[0].toolId, made[0].id); assert.equal(made[2].steps[0].toolName, made[0].name);
});

test("改成空網址會擋下；內建流程改名會說不能改；平常的修改照存", () => {
    const rest = page(); rest.open("天氣"); rest.fill("https://api.example.com/...", "  "); rest.done();
    assert.equal(storage.loadRestTools()[0].endpoint, "https://a.invalid"); assert.equal(rest.notice(), "還沒填介面地址");
    const mcp = page(); mcp.open("伺服器"); mcp.fill("https://mcp-server.example.com", ""); mcp.done();
    assert.equal(storage.loadMcpServers()[0].url, "https://b.invalid"); assert.equal(mcp.notice(), "還沒填伺服器 URL");
    const usual = page(); usual.open("伺服器"); usual.fill("https://mcp-server.example.com", "https://c.invalid"); usual.done();
    assert.equal(storage.loadMcpServers()[0].url, "https://c.invalid"); assert.equal(usual.notice(), undefined);
    const builtin = page(), pkg = storage.loadCompositeToolPackages()[0];
    builtin.draw().find(node => node.props["aria-label"] === "編輯組合套件")!.props.onClick();
    builtin.draw().find(node => node.props.value === pkg.name)!.props.onChange(typed("我的名字")); builtin.done();
    assert.equal(builtin.notice(), "內建的不能改");
});

test("MCP：換了網址，舊網址找到的工具不算；新增時授權失敗不留下半筆，成功就留著", async () => {
    const moved = page(); moved.open("伺服器"); const wait = moved.press("發現工具"); moved.fill("https://mcp-server.example.com", "https://new.invalid"); moved.found.done([{ name: "舊工具" }]); await wait; moved.done();
    assert.equal(storage.loadMcpServers()[0].discoveredTools?.length ?? 0, 0);
    const same = page(); same.open("伺服器"); const usual = same.press("發現工具"); same.found.done([{ name: "工具" }]); await usual; same.done();
    assert.equal(storage.loadMcpServers()[0].discoveredTools?.length, 1);
    for (const [result, count] of [[{ success: false, error: "取消" }, 1], [{ success: true }, 2]] as const) {
        const fresh = page(); fresh.press("新增 MCP 工具"); fresh.fill("https://mcp-server.example.com", "https://new.invalid"); fresh.auth.done(result); await fresh.press("OAuth 授權");
        assert.equal(storage.loadMcpServers().length, count);
    }
});

test("固定參數：改名撞到別的不會吃掉它的值，改到不撞就存；連按新增不清掉剛填的", () => {
    let params = { a: "一", b: "二" } as Record<string, string>;
    const box = mountFile(FILE, "FixedParamsEditor"), draw = () => box.render({ params, onChange: (next: Record<string, string>) => { params = next; } });
    const names = () => draw().filter(node => node.props.placeholder === "參數名");
    names()[0].props.onChange(typed("b")); assert.equal(params.b, "二"); assert.ok(draw().some(node => node.props.role === "alert"));
    names()[0].props.onChange(typed("bc")); assert.deepEqual(params, { bc: "一", b: "二" } as Record<string, string>); assert.equal(draw().some(node => node.props.role === "alert"), false);
    const add = () => draw().find(node => node.type === "button" && text(node).includes("新增"))!.props.onClick();
    add(); draw().filter(node => node.props.placeholder === "參數值")[2].props.onChange(typed("先填值")); add();
    assert.equal(params[""], "先填值");
});

test("能力沒開時詳情顯示關閉；稍後主動聯絡只給私聊", () => {
    const one = page(); one.open("稍後主動聯絡"); assert.ok(one.draw().some(node => node.props.value === "off" && node.props.onChange));
    caps.saveInternalCapabilities(caps.loadInternalCapabilities().map(item => item.id === caps.TIMED_WAKE_CAPABILITY_ID ? { ...item, enabled: true, mode: "auto" } : item));
    const names = (app: string) => storage.getEnabledTools(app).map(item => item.name);
    assert.ok(names("chat").includes("稍後主動聯絡")); assert.equal(names("group_chat").includes("稍後主動聯絡"), false);
});

// ── 查手機 ──
async function lookup(index: number, input: Record<string, unknown>, data: { messages?: any[]; closed?: boolean; kv?: Record<string, unknown>; [step: string]: any }): Promise<string> {
    const { messages = [], closed = false, kv = {}, ...rows } = data;
    const answer = (result: unknown, fail = false) => { const request: any = { result }; queueMicrotask(() => fail ? request.onerror() : request.onsuccess()); return request; };
    const db = { close() {}, objectStoreNames: ["messages", "entries"], transaction: () => ({ objectStore: () => ({ indexNames: ["sessionId"], get: (key: string) => answer({ value: JSON.stringify(kv[key] ?? {}) }), index: () => ({ getAll: (id: string) => answer(messages.filter(item => item.sessionId === id)) }) }) }) };
    const steps = Object.fromEntries(Object.entries(rows).map(([name, records]) => [name, { json: { records } }]));
    const Script = Object.getPrototypeOf(async () => undefined).constructor;
    return new Script("indexedDB", "IDBKeyRange", "window", "steps", "input", BUILTIN_PHONE_WORKFLOWS[index].steps.at(-1)!.script)({ open: () => answer(db, closed) }, { only: (value: unknown) => value }, {}, steps, input);
}
const HISTORY = 2, PEOPLE = 5, ORDERS = 4, CALENDAR = 3;
const alone = { id: "s1", contactId: "c1", alias: "小晴", updatedAt: "2026-01-01" }, club = { id: "s2", isGroup: true, groupName: "小晴的讀書會", updatedAt: "2026-02-01" };
const said = [{ id: "m1", sessionId: "s1", role: "assistant", content: "私聊的話", order: 1, createdAt: "2026-01-01T00:00:00Z" }, { id: "m2", sessionId: "s2", role: "user", content: "群裡的話", order: 1, createdAt: "2026-01-01T00:00:00Z" }];
const phone = { sessions: [alone, club], contacts: [{ id: "k", characterId: "c1", nickname: "店長" }], characters: [], messages: said };

test("查聊天記錄：名字完全一樣的優先；編號不對不拿去比名字；同名的先問清楚；暱稱也找得到", async () => {
    assert.match(await lookup(HISTORY, { target: "小晴" }, phone), /私聊的話/);
    assert.doesNotMatch(await lookup(HISTORY, { sessionId: "小晴" }, phone), /私聊的話/);
    const twins = await lookup(HISTORY, { target: "小晴" }, { ...phone, sessions: [alone, { ...alone, id: "s3", contactId: "c3" }] });
    assert.doesNotMatch(twins, /私聊的話/); assert.match(twins, /sid=s1[\s\S]*sid=s3/);
    assert.match(await lookup(HISTORY, { target: "店長" }, phone), /私聊的話/);
    assert.match(await lookup(HISTORY, { target: "讀書會" }, phone), /群裡的話/);
    assert.match(await lookup(HISTORY, { sessionId: "s2" }, phone), /群裡的話/);
    assert.match(await lookup(HISTORY, { target: "s1" }, phone), /私聊的話/);
});

test("查聊天記錄：打不開說讀取失敗；系統和工具的不署成他；照聊天頁的順序", async () => {
    await assert.rejects(lookup(HISTORY, { target: "小晴" }, { ...phone, closed: true }), /讀取失敗/);
    const rows = [{ id: "a", sessionId: "s1", role: "system", content: "指令", order: 1 }, { id: "b", sessionId: "s1", role: "tool", mediaType: "tool_result", content: "結果", order: 2 }, { id: "c", sessionId: "s1", role: "assistant", content: "回覆", order: 3 }];
    const all = await lookup(HISTORY, { target: "小晴", includeSystem: true }, { ...phone, messages: rows });
    assert.match(all, /系統: 指令/); assert.match(all, /工具: \[tool_result\] 結果/); assert.match(all, /小晴: 回覆/);
    const mixed = [{ id: "old", sessionId: "s1", role: "user", content: "早的", createdAt: "2026-01-01T00:00:00Z" }, { id: "new", sessionId: "s1", role: "user", content: "晚的", order: 2, createdAt: "2026-01-02T00:00:00Z" }];
    assert.match(await lookup(HISTORY, { target: "小晴", limit: 1 }, { ...phone, messages: mixed }), /晚的/);
});

test("查人物、訂單、日程：標籤找得到，簡介不切半個字，還沒到的不說到貨，沒有的日期直接說", async () => {
    const people = { characters: [{ id: "c1", name: "小禾", tags: ["咖啡"], personality: `${"甲".repeat(219)}🌙乙` }] };
    const found = await lookup(PEOPLE, { query: "咖啡" }, people); assert.match(found, /小禾/); assert.doesNotMatch(found, /[\ud800-\udbff](?![\udc00-\udfff])/);
    const settings = { deliveryMinMinutes: 60, deliveryMaxMinutes: 60 } as any;
    const order = (at: number) => ({ kv: { ai_phone_shopping_state_v1: { orders: [{ id: "o", statusLabel: "已下單", shippingTimeline: buildShoppingShippingTimeline("o", new Date(at), settings) }] } } });
    const fresh = await lookup(ORDERS, {}, order(Date.now())); assert.match(fresh, /物流=.*已下單/); assert.doesNotMatch(fresh, /已到貨/);
    const arrived = order(Date.now() - 86_400_000); assert.match(await lookup(ORDERS, {}, arrived), /物流=.*\d+:\d+.*已到貨/);
    assert.match(await lookup(CALENDAR, { date: "2025-02-29" }, {}), /沒有這個日期/); assert.match(await lookup(CALENDAR, { date: "2024-02-29" }, {}), /weekStart=2024-02-26/);
});

// ── 資料檔案 ──
function library(rows: any[], closed = false) {
    const answer = (result: unknown) => { const request: any = { result }; queueMicrotask(() => request.onsuccess()); return request; };
    const store = { get: (key: unknown) => answer(rows.find(row => row.id === key)), openCursor() { let i = 0; const request: any = {}; const step = () => queueMicrotask(() => { const row = rows[i++]; request.result = row ? { primaryKey: row.id, value: row, continue: step } : null; request.onsuccess(); }); step(); return request; } };
    const empty = { openCursor: () => answer(null), getAll: () => answer([{ key: "ai_phone_characters_v1", value: "[]" }]) };
    const db = { close() {}, objectStoreNames: ["messages", "sessions", "contacts", "entries"], transaction: () => ({ objectStore: (name: string) => name === "contacts" || name === "entries" ? empty : store }) };
    return mountFile("lib/local-data-fs.ts", "readLocalDataFile", { "./local-data-secrets": localDataSecrets, "./data-management/modules": modules, "./idb-open": { openExistingIndexedDb: async () => ({ db: closed ? null : db, missing: false }) } }, { window: {}, indexedDB: {} }).out as any;
}
const MESSAGES = "/chat/indexeddb/AiPhoneChatDB/messages";

test("收回的訊息：讀、搜、看欄位、查單筆都只剩「收回了」", async () => {
    const row = { id: "m", sessionId: "s", role: "user", content: "秘密地址", mediaData: { label: "秘密照片" }, isRetracted: true, createdAt: "2026-01-01" }, fs = library([row, { id: "n", content: "平常的話" }]);
    assert.equal((await fs.searchLocalDataRecords({ path: MESSAGES, query: "秘密", fields: ["id"] })).results.length, 0);
    const all = JSON.stringify([await fs.readLocalDataFile({ path: MESSAGES }), await fs.readLocalDataFile({ path: MESSAGES, fields: ["content", "mediaData"] }), await fs.inspectLocalDataFields({ path: MESSAGES }), await fs.readLocalDataRecord({ path: MESSAGES, key: "m" })]);
    assert.doesNotMatch(all, /秘密/); assert.match(all, /已收回/); assert.match(all, /平常的話/);
});

test("搜尋：只要編號就不附全文；下一頁接得上，第 201 筆也找得到；打不開會說", async () => {
    const rows = Array.from({ length: 202 }, (_, i) => ({ id: `r${i}`, content: "同樣的話" })), fs = library(rows);
    const first = await fs.searchLocalDataRecords({ path: MESSAGES, query: "同樣", limit: 1, fields: ["id"] });
    assert.doesNotMatch(JSON.stringify(first.results), /同樣/); assert.equal(first.nextOffset, 1);
    const far = await fs.searchLocalDataRecords({ path: MESSAGES, query: "", limit: 1, offset: 201 }); assert.equal(far.results[0].value.id, "r201"); assert.equal(far.nextOffset, null);
    await assert.rejects(library([], true).searchLocalDataRecords({ path: MESSAGES, query: "x" }), /無法開啟/);
    assert.deepEqual((await library([], true).searchLocalDataRecords({ path: "/chat", query: "x" })).unreadable?.includes("AiPhoneChatDB"), true);
});

test("讀檔：剛好讀完沒有下一頁；文字編號 12 找得到；目錄照數量給", async () => {
    const fs = library([{ id: "12" }, { id: "b" }]);
    assert.equal((await fs.readLocalDataFile({ path: MESSAGES, limit: 2 })).nextOffset, null); assert.equal((await fs.readLocalDataFile({ path: MESSAGES, limit: 1 })).nextOffset, 1);
    assert.equal((await fs.readLocalDataRecord({ path: MESSAGES, key: "12" })).value.id, "12");
    const root = await fs.listLocalDataDirectory({}), page2 = await fs.listLocalDataDirectory({ offset: 1, limit: 1 });
    assert.deepEqual(page2.entries, [root.entries[1]]); assert.equal(page2.nextOffset, 2);
});

test("資料太多：直接讀的少給幾筆並寫明從哪接著讀，組合工具照樣拿得到全部", async () => {
    newChar(); caps.saveInternalCapabilities([]);
    const rows = Array.from({ length: 100 }, (_, i) => ({ id: `s${i}`, lastMessagePreview: "文".repeat(90) }));
    const executor = mountFile("lib/tool-executor.ts", "executeToolCalls", { "./character-storage": { loadCharacters: () => [{ id: "c", name: "周遠" }] }, "./local-data-fs": library(rows), "./abort-utils": abort, "./internal-capability-storage": caps, "./tool-storage": storage, "./clip-text": clip,
        "./reality-bridge/storage": { loadBridgeDataItems: () => [], loadBridgeShortcutActions: () => [] }, "./settings-storage": { resolveUserIdentity: () => ({ name: "你" }) }, "./media-cache-storage": { extractBase64Blocks: () => [] } }).out;
    const run = async (name: string, args: Record<string, unknown>) => (await executor.executeToolCalls([{ name, args }], { sessionId: "s", characterId: "c", appId: "chat", sourceEngine: "chat" }))[0];
    const direct = await run("讀取資料檔案", { path: "/chat/indexeddb/AiPhoneChatDB/sessions", limit: 100 });
    const got = JSON.parse(direct.data); assert.ok(got.records.length > 5 && got.records.length < 100); assert.equal(got.nextOffset, got.records.length); assert.match(got.truncated, /接著讀/);
    const listed = await run(storage.expandToolNameMacros(BUILTIN_PHONE_WORKFLOWS[1].name, { userName: "你" }), { limit: 1 });
    assert.equal(listed.success, true); assert.match(listed.data, /1\/100/);
});

test("SET140、141 「執行前確認」只有寫入記憶有；以前選過的照自動，存檔不改寫", () => {
    page(); const id = caps.TIMED_WAKE_CAPABILITY_ID, media = caps.loadInternalCapabilities().find(item => item.name === "傳送檔案")!.id;
    caps.saveInternalCapabilities(caps.loadInternalCapabilities().map(item => [id, media, caps.MEMORY_WRITE_CAPABILITY_ID].includes(item.id) ? { ...item, enabled: true, mode: "confirm" as const } : item));
    assert.deepEqual([id, media, caps.MEMORY_WRITE_CAPABILITY_ID].map(key => caps.getInternalCapability(key)!.mode), ["auto", "auto", "confirm"]);
    assert.equal(caps.getInternalCapability(id)!.enabled, true);
    const choices = (name: string) => { const next = page(); next.open(name); return next.draw().filter(node => node.type === "option" && ["off", "confirm", "auto"].includes(node.props.value)).map(node => node.props.value); };
    assert.deepEqual(choices("稍後主動聯絡"), ["off", "auto"]); assert.deepEqual(choices("傳送檔案"), ["off", "auto"]);
});
