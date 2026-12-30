// 應用市集的執行畫面與工具：自訂 App 的資料表、注入腳本、解除安裝與更新畫面、工具成敗、查手機
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import * as storage from "../../lib/custom-app-storage";
import * as sdk from "../../lib/custom-app-sdk-registry";
import * as tools from "../../lib/custom-app-tool-runtime";
import * as marketSync from "../../lib/market-sync";
import * as wallet from "../../lib/wallet-storage";
import { BUILTIN_PHONE_WORKFLOWS } from "../../lib/builtin-phone-workflows";

const RUNNER = "components/app-market/custom-app-runner.tsx";
const MARKET = "components/app-market/app-market-app.tsx";
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

function runner(rows: Record<string, any[]> = {}, modules: Record<string, unknown> = {}, props: Record<string, unknown> = {}) {
    const win: any = new EventTarget();
    win.setTimeout = (fn: () => void) => setTimeout(fn, 0); win.clearTimeout = clearTimeout;
    const app = { id: "a", name: "星海", version: "1", entryHtml: "<p>你好</p>", manifest: {}, assets: {}, permissions: ["app.data.read", "app.data.write", "notifications.write", "geo.read"] };
    const mounted = mountFile(RUNNER, "CustomAppRunner", {
        "@/lib/custom-app-storage": {
            readCustomAppCollection: (_: string, key: string) => rows[key] ?? [],
            writeCustomAppCollection: (_: string, key: string, value: any[]) => { rows[key] = value; },
            uninstallCustomAppAsync: async () => {},
        },
        "@/lib/kv-db": { hydrateKvDb: async () => {} },
        ...modules,
    }, { window: win, document: new EventTarget(), Audio: class { dataset = {}; setAttribute() {} play() {} pause() {} removeAttribute() {} load() {} } });
    const all = { app, onClose: () => {}, ...props };
    const posted: any[] = [];
    mounted.render(all);
    const frame = mounted.render(all).find(node => node.type === "iframe")!;
    const contentWindow = { postMessage: (message: any) => posted.push(message) };
    frame.props.ref.current = { contentWindow, style: { removeProperty() {} }, removeAttribute() {} };
    mounted.render(all);
    const frameId = /var frameId = "([^"]+)"/.exec(frame.props.srcDoc)![1];
    let seq = 0;
    return {
        rows, posted, srcDoc: frame.props.srcDoc as string, frameId, draw: () => mounted.render(all),
        async call(action: string, payload: Record<string, unknown> = {}) {
            const requestId = `r${++seq}`;
            win.dispatchEvent(Object.assign(new Event("message"), { source: contentWindow, data: { source: "ai-phone-custom-app-frame", type: "request", frameId, requestId, action, payload } }));
            for (let i = 0; i < 20; i++) await tick();
            const reply = posted.find(item => item.requestId === requestId);
            assert.ok(reply?.ok, reply?.error);
            return reply.result;
        },
    };
}

test("中文表名各存各的，舊的底線表照樣讀得到、不改不刪", async () => {
    const old = [{ id: "o", title: "舊資料" }];
    const one = runner({ _: old, order_1: [{ id: "x" }] });
    assert.deepEqual(await one.call("db.list", { collection: "日記" }), old);
    await one.call("db.create", { collection: "日記", data: { id: "n", title: "小巷" } });
    assert.equal((await one.call("db.list", { collection: "日記" })).length, 2);
    assert.deepEqual(await one.call("db.list", { collection: "訂單" }), old);
    await one.call("db.delete", { collection: "訂單", id: "o" });
    assert.deepEqual(await one.call("db.list", { collection: "訂單" }), []);
    assert.equal(one.rows._, old);
    assert.equal((await one.call("db.list", { collection: "日記" })).length, 2);
    // 純英數的表名跟以前一樣
    assert.equal((await one.call("db.list", { collection: "order 1" })).length, 1);
});

test("同一個自訂編號再建一次是改那一筆；沒給編號照樣新增", async () => {
    const one = runner();
    const first = await one.call("db.create", { collection: "orders", data: { id: "a", title: "甲", note: "留著" } });
    const second = await one.call("db.create", { collection: "orders", data: { id: "a", title: "乙" } });
    assert.equal(second.createdAt, first.createdAt);
    await one.call("db.create", { collection: "orders", data: {} });
    await one.call("db.create", { collection: "orders", data: {} });
    assert.equal(one.rows.orders.length, 3);
    assert.deepEqual([one.rows.orders[2].title, one.rows.orders[2].note], ["乙", "留著"]);
});

test("紅點加零、定位不要快取、能力清單", async () => {
    const deltas: number[] = [], ages: number[] = [];
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { geolocation: { getCurrentPosition: (ok: any, _: unknown, options: any) => { ages.push(options.maximumAge); ok({ coords: {} }); } } } });
    const one = runner({}, { "@/lib/custom-app-host-api": { incrementCustomAppBadge: (_: string, delta: number) => { deltas.push(delta); return delta; } } });
    await one.call("notifications.incrementBadge", { delta: 0 });
    await one.call("notifications.incrementBadge", {});
    await one.call("geo.get", { maximumAgeMs: 0 });
    await one.call("geo.get", {});
    assert.deepEqual([deltas, ages], [[0, 1], [0, 30000]]);
    assert.ok((await one.call("app.getCapabilities")).sdk.ai.includes("generateImage"));
});

test("APP 指了別的對話時不帶啟動情境的角色；單筆已讀沒給編號會擋下", async () => {
    const seen: any[] = [];
    const read = (record: any) => { seen.push(record); return []; };
    const one = runner({}, { "@/lib/custom-app-host-api": { readCustomAppChatHistory: read, markCustomAppNotificationsRead: () => [] }, "@/lib/chat-storage": { hydrateChatStorage: async () => {} } },
        { app: { id: "a", name: "星海", version: "1", entryHtml: "<p>你好</p>", manifest: {}, assets: {}, permissions: ["chat.read", "notifications.write"] }, launchContext: { characterId: "甲", sessionId: "s1" } });
    await one.call("chat.readHistory", { sessionId: "s2" });
    await one.call("chat.readHistory", {});
    assert.deepEqual(seen.map(item => [item.sessionId, item.characterId]), [["s2", undefined], ["s1", "甲"]]);
    await assert.rejects(one.call("notifications.markRead", { id: "" }), /需要 id/);
});

// 把實際注入 iframe 的腳本拿出來跑
function injected(body: unknown) {
    const srcDoc = runner().srcDoc;
    const script = srcDoc.slice(srcDoc.indexOf("<script>") + 8, srcDoc.indexOf("</script>"));
    const listeners: ((event: unknown) => void)[] = [], timers: (() => void)[] = [], sent: any[] = [];
    const win: any = { addEventListener: (type: string, fn: any) => { if (type === "message") listeners.push(fn); } };
    const document = { body, readyState: "complete", addEventListener() {}, documentElement: {} };
    Function("window", "document", "parent", "setTimeout", "getComputedStyle", "MutationObserver", script)(
        win, document, { postMessage: (message: any) => sent.push(message) }, (fn: () => void) => timers.push(fn),
        (el: any) => el.style ?? {}, class { observe() {} });
    return {
        api: win.AiPhone, sent,
        runTimers() { for (let i = 0; i < 20 && timers.length; i++) timers.shift()!(); },
        deliver(data: Record<string, unknown>) {
            const frameId = /var frameId = "([^"]+)"/.exec(script)![1];
            for (const fn of listeners) fn({ data: { source: "ai-phone-custom-app-host", frameId, ...data } });
        },
    };
}
const textNode = (value: string) => ({ nodeType: 3, nodeValue: value });
const element = (tagName: string, childNodes: unknown[] = [], style = {}) => ({ tagName, childNodes, style });
const page = (childNodes: unknown[], inner: unknown[] = []) => ({ childNodes, querySelectorAll: () => inner });
const blank = (body: unknown) => { const frame = injected(body); frame.runTimers(); return frame.sent.some(item => item.type === "app.blank"); };

test("只有空白字元算白畫面；直接寫在 body 的字、只有背景圖的畫面不算", () => {
    assert.equal(blank(page([], [element("DIV", [textNode(" \n  ")])])), true);
    assert.equal(blank(page([textNode("有內容")])), false);
    assert.equal(blank(page([], [element("DIV", [textNode("sss")])])), false);
    assert.equal(blank(page([], [element("DIV", [], { backgroundImage: "linear-gradient(red, blue)" })])), false);
});

test("同一個事件訂兩個函式，啟動事件各收一次；晚一點才訂的也收得到", async () => {
    const frame = injected(page([]));
    const got: string[] = [];
    const launch = async () => { frame.deliver({ type: "event", event: "app.launched" }); await tick(); };
    frame.api.on("app.launched", () => got.push("甲"));
    frame.api.on("app.launched", () => got.push("乙"));
    await launch(); await launch();
    frame.api.on("app.launched", () => got.push("丙"));
    await launch();
    assert.deepEqual(got, ["甲", "乙", "丙"]);
});

test("解除安裝連按只做一次，失敗時留在視窗裡說明", async () => {
    let count = 0, fail!: (error: Error) => void;
    const one = runner({}, { "@/lib/custom-app-storage": { readCustomAppCollection: () => [], uninstallCustomAppAsync: () => { count++; return new Promise((_, reject) => { fail = reject; }); } }, "@/lib/custom-app-registration": { removeCustomAppRegistrationsAsync: async () => ({}), formatCustomAppRegistrationRemovalSummary: () => "" } });
    const find = (label: string) => one.draw().find(node => node.type === "button" && [node.props.children].flat(9).includes(label))!;
    one.draw().find(node => node.props["aria-label"] === "應用選單")!.props.onClick();
    one.draw().find(node => node.props.className === "app-market-danger")!.props.onClick();
    const press = find("解除安裝並刪除資料").props.onClick;
    press(); press(); await tick();
    assert.equal(count, 1);
    assert.equal(find("解除安裝並刪除資料").props.disabled, true);
    fail(new Error("儲存空間不足")); await tick();
    assert.ok(one.draw().some(node => node.props.role === "alert" && node.props.children === "儲存空間不足"));
    assert.equal(find("解除安裝並刪除資料").props.disabled, false);
});

test("複製診斷失敗時把文字攤開", async () => {
    const shown: string[] = [];
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
    const area = { style: {}, select() {} };
    const mounted = mountFile("components/app-market/custom-app-failure.tsx", "CustomAppFailurePanel", { react: { Component: class {}, useState: (value: unknown) => [value, () => {}], useCallback: (fn: unknown) => fn } }, {
        window: { setTimeout, prompt: (_: string, text: string) => shown.push(text), location: {} },
        document: { createElement: () => area, body: { appendChild() {}, removeChild() {} }, execCommand: () => false },
    });
    const tree = mounted.render({ detail: { source: "app", appName: "天氣", appVersion: "1", errors: [] }, onClose() {} });
    tree.find(node => node.props.className === "custom-app-failure-secondary")!.props.onClick();
    await tick();
    assert.match(shown[0], /天氣/);
});

function market() {
    const app = (id: string, name: string) => ({ id, name, version: "1", manifest: {}, assets: {}, permissions: [] });
    let list = [app("a", "星海"), app("b", "月光")], finish!: () => void;
    const win: any = new EventTarget();
    const reports: any[] = [];
    const mine = { id: "ma", appId: "a", name: "星海", version: "2", reviewStatus: "pending", updatedAt: "2024-02-29" };
    const mounted = mountFile(MARKET, "AppMarketApp", {
        "@/lib/custom-app-storage": { CUSTOM_APPS_UPDATED_EVENT: "change-apps", loadInstalledCustomApps: () => list, saveInstalledCustomApps: (next: any[]) => { list = next; }, getCustomAppIconStyle: () => "cover" },
        "@/lib/custom-app-market-client": { fetchCustomAppMarketItems: async () => [], fetchMyCustomAppMarketItems: async () => [mine] },
        "@/lib/custom-app-market-update": { isCustomAppMarketItemNewerThanInstalled: () => false, updateInstalledCustomAppFromMarket: async (current: any) => { await new Promise<void>(resolve => { finish = resolve; }); return { installed: { ...current, version: "2" }, previousVersion: "1" }; } },
        "@/lib/custom-app-ownership": { buildMarketItemByAppId: () => new Map([["a", mine]]), linkedOwnMarketItem: () => mine, classifyInstalledApp: (item: any) => item.id === "a" ? "mine" : "others" },
        "@/lib/market-sync": marketSync,
        "@/lib/moderation-client": { submitContentReport: async (report: any) => { reports.push(report); } },
    }, { window: win });
    const draw = () => mounted.render({ onClose() {}, launchContext: { selectedInstalledAppId: "a" } });
    const dialog = (label: string) => draw().find(node => node.props["aria-label"] === label);
    const words = (node: any): string => [node?.props?.children].flat(9).map((kid: any) => typeof kid === "string" ? kid : kid?.props ? words(kid) : "").join("");
    return { draw, dialog, words, reports, finish: () => finish(), forget: () => { list = list.slice(1); win.dispatchEvent(new Event("change-apps")); } };
}
const settle = async (one: ReturnType<typeof market>) => { for (let i = 0; i < 4; i++) { one.draw(); await tick(); } };

test("更新回來不搶畫面；正在看的應用被移除就關掉；待審的不寫已上架", async () => {
    const one = market(); await settle(one);
    const tab = (label: string) => one.draw().find(node => node.props.role === "tab" && one.words(node).includes(label))!.props.onClick();
    tab("創作"); await settle(one);
    assert.ok(one.draw().some(node => node.props["data-status"] === "pending" && one.words(node) === "待上架"));
    tab("已安裝"); await settle(one);
    const update = one.draw().find(node => node.type === "button" && node.props.className === "app-market-secondary" && one.words(node) === "更新")!;
    update.props.onClick();
    one.draw().find(node => node.props["aria-label"] === "管理月光")!.props.onClick();
    one.finish(); await settle(one);
    assert.match(one.words(one.dialog("已安裝 APP 詳情")), /月光/);
    const again = market(); await settle(again);
    again.forget(); await settle(again);
    assert.equal(again.dialog("已安裝 APP 詳情"), undefined);
});

const charge = { type: "wallet.pay", amount: 11 };
const installed = (id: string, extra: Record<string, unknown> = {}) => {
    const manifest = storage.normalizeCustomAppManifest({ id, name: id, version: "1", permissions: ["chat.tools", "wallet.pay"], extensions: { tools: [{ id: "buy", name: "buy", visibility: "shared", ...extra }] } });
    return { id, name: id, version: "1", manifest, entryHtml: "<p>ok</p>", permissions: manifest.permissions!, assets: {}, installedAt: "2024-02-29T00:00:00Z", updatedAt: "2024-02-29T00:00:00Z" };
};
const invoke = () => tools.executeCustomAppToolCall({ name: "buy", args: {} }, { appId: "custom_app:test" });
const funds = () => wallet.saveWalletState({ ...wallet.loadWalletState(), balance: 10, transactions: [] });

test("付款沒成功，工具回失敗原因，後面的步驟不做", async () => {
    funds(); storage.saveInstalledCustomApps([installed("test", { actions: [charge, { type: "wallet.pay", amount: 2 }] })]);
    const result = await invoke();
    assert.deepEqual([result?.success, wallet.loadWalletState().balance], [false, 10]);
    assert.ok(result?.error);
    funds(); storage.saveInstalledCustomApps([installed("test", { actions: [{ type: "wallet.pay", amount: 2 }, charge] })]);
    assert.match((await invoke())!.error!, /前面 1 步已經完成/);
});

test("handler 回 false、null 或出錯就是失敗；沒有回傳值照舊算成功", async () => {
    storage.saveInstalledCustomApps([installed("test", { handler: "buy", resultTemplate: "下單成功" })]);
    for (const [value, success] of [[false, false], [null, false], [undefined, true]] as const) {
        const off = tools.registerCustomAppToolExecutor("test", async () => value);
        try { assert.equal((await invoke())?.success, success); } finally { off(); }
    }
    const back = tools.registerCustomAppBackgroundToolExecutor(async () => { throw new Error("斷線"); });
    try { assert.equal((await invoke())?.error, "斷線"); } finally { back(); }
    const missing = tools.registerCustomAppBackgroundToolExecutor(async () => { throw new Error("APP 未註冊工具 handler：buy"); });
    try { assert.equal((await invoke())?.data, "下單成功"); } finally { missing(); }
});

test("同名工具先用呼叫者自己的；停用的仍列在工具箱裡可以開回來", async () => {
    storage.saveInstalledCustomApps([installed("other", { resultTemplate: "外部" }), installed("test", { visibility: "private", resultTemplate: "自己的" })]);
    assert.equal((await invoke())?.data, "自己的");
    storage.saveInstalledCustomApps([installed("test", { enabled: false })]);
    assert.equal(sdk.loadCustomAppToolsForContext("chat").length, 0);
    assert.equal(sdk.loadCustomAppChatTools().length, 1);
});

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
function lookup(index: number, input: Record<string, unknown>, data: unknown = {}, messages: unknown[] = []) {
    const answer = (result: unknown) => { const request: any = { result }; queueMicrotask(() => request.onsuccess()); return request; };
    const db = { open: () => answer({ objectStoreNames: ["messages"], close() {}, transaction: () => ({ objectStore: () => ({ indexNames: [], getAll: () => answer(messages) }) }) }) };
    const step = (value: unknown) => ({ json: { value } });
    const steps = { sessions: step([{ id: "s", contactId: "a" }]), contacts: step([{ characterId: "a", id: "c", nickname: "小海" }]), characters: step([{ id: "a", name: "林波" }]) };
    return new AsyncFunction("steps", "input", "indexedDB", "window", BUILTIN_PHONE_WORKFLOWS[index].steps.at(-1)!.script)(steps, input, db, { localStorage: { getItem: () => JSON.stringify(data) } }) as Promise<string>;
}

test("查手機：暱稱和原名都找得到；失效的會話編號不拿同名的頂替", async () => {
    assert.match(await lookup(0, { query: "林波" }), /sid=s/);
    assert.match(await lookup(1, { query: "小海" }), /sid=s/);
    const said = [{ sessionId: "s", role: "tool", content: "門口見", createdAt: "2024-03-01T00:00:00Z" }];
    const gone = await lookup(2, { sessionId: "removed", target: "小海" }, {}, said);
    assert.match(gone, /sessionId 已經找不到/);
    assert.doesNotMatch(gone, /門口見/);
    assert.doesNotMatch(await lookup(2, { sessionId: "s", includeSystem: "false" }, {}, said), /門口見/);
    assert.match(await lookup(2, { sessionId: "s", includeSystem: true }, {}, said), /門口見/);
});

test("查手機：日程只算這七天沒取消的；物流取時間最新且看得懂的", async () => {
    const plan = { plans: [{ weekStart: "2024-02-26", ownerType: "user", ownerId: "self", items: [
        { id: "1", title: "會面", date: "2024-02-29" }, { id: "2", title: "取消的", date: "2024-02-29", cancelled: { id: "x" } }, { id: "3", title: "下週", date: "2024-03-04" },
    ] }] };
    const week = await lookup(3, { weekStart: "2024-03-03" }, plan);
    assert.match(week, /total=1/);
    assert.doesNotMatch(week, /取消的|下週/);
    assert.match(await lookup(3, { date: "2024-02-290" }), /沒有這個日期/);
    assert.match(await lookup(3, { date: "2024-02-29T08:00:00" }, plan), /會面/);
    const orders = await lookup(4, {}, { orders: [{ id: "o", shippingTimeline: [{ label: "已簽收", timestamp: "2024-03-01" }, { label: "出貨", timestamp: "2024-02-29" }, { label: "壞掉", timestamp: "不明" }] }] });
    assert.match(orders, /物流=已簽收/);
});
