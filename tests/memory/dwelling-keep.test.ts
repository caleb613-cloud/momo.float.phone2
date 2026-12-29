// 棲所：刪對人、刪乾淨、新的沒存成舊的還在、慢回來的不蓋掉新的、各間各人的東西不混。
import "./helpers/env";
import { mountFile } from "./helpers/mount-file";
import { localFn } from "./helpers/local-fn";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as durable from "../../lib/durable-table";
import * as health from "../../lib/storage-health";
import * as pages from "../../lib/dwelling-item-page";
import * as regen from "../../lib/dwelling-regenerate";

console.warn = () => {};
type Row = Record<string, any>;
/** 夠用的資料庫：同名共用一份，交易失敗整筆退回 */
const disks = new Map<string, Map<string, Map<string, Row>>>();
function openTab(disk: string) {
    let handle: any;
    class FakeDb {
        name = disk; [table: string]: any;
        constructor() { handle = this; }
        close() {}
        version() { return { stores: (spec: Record<string, string>) => {
            const all = disks.get(disk) ?? disks.set(disk, new Map()).get(disk)!;
            for (const [name, keys] of Object.entries(spec)) {
                const rows = all.get(name) ?? all.set(name, new Map()).get(name)!, key = keys.split(",")[0].trim();
                this[name] = {
                    name, rows, get: async (id: string) => structuredClone(rows.get(id)), toArray: async () => structuredClone([...rows.values()]),
                    put: async (row: Row) => { rows.set(row[key], structuredClone(row)); }, bulkPut: async (list: Row[]) => { for (const row of list) rows.set(row[key], structuredClone(row)); },
                    delete: async (id: string) => { rows.delete(id); }, bulkDelete: async (ids: string[]) => { for (const id of ids) rows.delete(id); },
                    where: (field: string) => ({ equals: (value: string) => ({ delete: async () => { for (const [id, row] of rows) if (row[field] === value) rows.delete(id); } }) }),
                };
            }
        } }; }
        async transaction(_mode: string, ...rest: any[]) {
            const work = rest.pop(), before = rest.map(table => [table, new Map(table.rows)] as const);
            try { return await work(); } catch (error) { for (const [table, rows] of before) { table.rows.clear(); for (const [id, row] of rows) table.rows.set(id, row); } throw error; }
        }
    }
    const js = ts.transpileModule(readFileSync("lib/dwelling-storage.ts", "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    const tab: any = {};
    Function("exports", "require", js)(tab, (id: string) => ({ dexie: { __esModule: true, default: FakeDb }, "./durable-table": durable, "./storage-health": health } as any)[id]);
    return { tab, handle };
}
const full = () => Object.assign(Error("已滿"), { name: "QuotaExceededError" });
const wait = () => { let finish!: (value?: any) => void; const pending = new Promise<any>(resolve => { finish = resolve; }); return { finish, pending }; };
const tick = async () => { for (let i = 0; i < 4; i++) await new Promise<void>(resolve => setImmediate(resolve)); };
const item = (id: string) => ({ id, name: `書信${id}`, preview: "一張紙" });
const room = (id = "room", name = "臥室"): any => ({ id, name, description: "有風", furniture: [{ id: "desk", label: "書桌", icon: "", position: "center", items: [item("d1"), item("d2")] }] });
const home = (name = "臥室"): any => ({ rooms: [room("room", name)] });

test("DH18 房間、物品的編號有底線：兩件不同的東西各存各的", async () => {
    const { tab } = openTab("keys");
    await tab.saveItemHtml("a", "hall_east", "letter", "第一件");
    await tab.saveItemHtml("a", "hall", "east_letter", "第二件");
    assert.equal(tab.readItemHtmlCache("a", "hall_east", "letter"), "第一件");
    assert.equal(tab.readItemHtmlCache("a", "hall", "east_letter"), "第二件");
    const layout = { rooms: [{ ...room("hall_east"), furniture: [{ id: "f", label: "桌", items: [item("letter")] }] }, { ...room("hall"), furniture: [{ id: "f", label: "桌", items: [item("east_letter")] }] }] };
    assert.deepEqual(Object.values(tab.loadAllItemHtmlForChar("a", layout)).sort(), ["第一件", "第二件"]);
});

test("以前存的探索內容照樣讀得到，存檔沒改寫；刪房間時一起刪", async () => {
    const { tab, handle } = openTab("old");
    await handle.itemHtml.put({ id: "a_room_d1", characterId: "a", html: "舊的" });
    await handle.layouts.put({ characterId: "a", data: home(), updatedAt: "2026-01-01T00:00:00.000Z" });
    await tab.hydrateDwellingStorage();
    assert.equal(tab.readItemHtmlCache("a", "room", "d1"), "舊的");
    assert.equal(Object.values(tab.loadAllItemHtmlForChar("a", home())).length, 1);
    assert.deepEqual([...handle.itemHtml.rows.keys()], ["a_room_d1"]);
    await tab.clearDwellingData("a");
    assert.equal(handle.itemHtml.rows.size + handle.layouts.rows.size, 0);
});

test("DH19、DH20 角色編號開頭一樣：不會讀到別人的，也不會清到別人的", async () => {
    const { tab, handle } = openTab("prefix");
    // 舊格式也要分得開
    await handle.itemHtml.put({ id: "a_b_room_d1", characterId: "a_b", html: "別人的" });
    await handle.itemHtml.put({ id: "c_d_room_d1", characterId: "c_d", html: "留著" });
    await tab.hydrateDwellingStorage();
    assert.deepEqual(Object.values(tab.loadAllItemHtmlForChar("a", { rooms: [room("b_room")] })), []);
    await tab.clearDwellingData("c");
    assert.equal(tab.readItemHtmlCache("c_d", "room", "d1"), "留著");
});

test("DH74、DH75 慢回來的舊讀取不蓋掉剛存的，也不把剛刪的放回來", async () => {
    const { tab, handle } = openTab("late"), one = wait(), two = wait(), get = handle.layouts.get;
    handle.layouts.get = () => one.pending;
    const loading = tab.loadDwellingLayout("a");
    await tick(); await tab.saveDwellingLayout("a", home("新的"));
    one.finish({ characterId: "a", data: home("舊的"), updatedAt: "2024-01-01T00:00:00.000Z" });
    assert.equal((await loading).layout.rooms[0].name, "新的");
    assert.equal(tab.readDwellingLayoutCache("a").layout.rooms[0].name, "新的");
    handle.layouts.get = get;
    handle.itemHtml.toArray = () => two.pending;
    const start = tab.hydrateDwellingStorage();
    await tick(); await tab.saveItemHtml("a", "room", "d1", "新頁"); await tab.clearDwellingData("b");
    two.finish([{ id: JSON.stringify(["a", "room", "d1"]), characterId: "a", html: "舊頁" }, { id: "b_room_d1", characterId: "b", html: "刪掉的" }]);
    await start;
    assert.equal(tab.readItemHtmlCache("a", "room", "d1"), "新頁");
    assert.equal(tab.readItemHtmlCache("b", "room", "d1"), null);
    // 這條放回 main 要不過：main 用舊的編號
    const three = openTab("late2"), slow = wait();
    three.handle.itemHtml.toArray = () => slow.pending;
    const again = three.tab.hydrateDwellingStorage();
    await tick(); await three.tab.saveItemHtml("a", "room", "d1", "新頁");
    slow.finish([...three.handle.itemHtml.rows.keys()].map(id => ({ id, characterId: "a", html: "舊頁" })));
    await again;
    assert.equal(three.tab.readItemHtmlCache("a", "room", "d1"), "新頁");
});

test("DH77 空間滿時沒寫進去的探索，刪掉房間後不會補寫回來", async () => {
    const { tab, handle } = openTab("retry"), put = handle.itemHtml.put;
    handle.itemHtml.put = async () => { throw full(); };
    await tab.saveItemHtml("a", "room", "d1", "舊的探索");
    handle.itemHtml.put = put;
    assert.ok(durable.pendingWriteCount() > 0);
    await tab.clearDwellingData("a");
    await durable.retryPendingWrites();
    assert.equal(handle.itemHtml.rows.size, 0);
});

test("DH78 讀不到就說讀不到，不當成沒有房間", async () => {
    const { tab, handle } = openTab("broken"), get = handle.layouts.get;
    await handle.layouts.put({ characterId: "a", data: home(), updatedAt: "2026-01-01T00:00:00.000Z" });
    handle.layouts.get = async () => { throw full(); };
    await assert.rejects(tab.loadDwellingLayout("a"), /房間沒讀到/);
    handle.layouts.get = get;
    assert.equal((await tab.loadDwellingLayout("a")).layout.rooms[0].name, "臥室");
    assert.equal(await tab.loadDwellingLayout("沒有房間的人"), null);
});

test("DH79 刪到一半失敗：整個退回，房間和探索內容都還在，而且會丟錯", async () => {
    const { tab, handle } = openTab("halfway"), gone = handle.layouts.delete;
    await tab.saveDwellingLayout("a", home()); await tab.saveItemHtml("a", "room", "d1", "內容");
    handle.layouts.delete = async () => { throw full(); };
    handle.layouts.bulkDelete = async () => { throw full(); };
    await assert.rejects(tab.clearDwellingData("a"));
    assert.equal(handle.itemHtml.rows.size, 1);
    assert.equal(handle.layouts.rows.size, 1);
    assert.equal(tab.readItemHtmlCache("a", "room", "d1"), "內容");
    handle.layouts.delete = gone;
    await tab.clearDwellingData("a");
    assert.equal(handle.itemHtml.rows.size + handle.layouts.rows.size, 0);
});

test("DH62 整間換新的沒存成：舊房間、舊探索一樣都沒少", async () => {
    const { tab, handle } = openTab("replace"), put = handle.layouts.put;
    await tab.saveDwellingLayout("a", home("舊屋")); await tab.saveItemHtml("a", "room", "d1", "內容");
    handle.layouts.put = async () => { throw full(); };
    await assert.rejects(tab.replaceDwellingData("a", home("新屋")));
    assert.equal(handle.layouts.rows.get("a").data.rooms[0].name, "舊屋");
    assert.equal(tab.readDwellingLayoutCache("a").layout.rooms[0].name, "舊屋");
    assert.equal(tab.readItemHtmlCache("a", "room", "d1"), "內容");
    handle.layouts.put = put;
    await tab.replaceDwellingData("a", home("新屋"));
    assert.equal(handle.layouts.rows.get("a").data.rooms[0].name, "新屋");
    assert.equal(handle.itemHtml.rows.size, 0);
});

test("DH24 以前存進去的空物品：讀出來跳過，存檔不動", async () => {
    const { tab, handle } = openTab("nulls"), data = home();
    data.rooms[0].furniture[0].items.unshift(null);
    await handle.layouts.put({ characterId: "a", data, updatedAt: "2026-01-01T00:00:00.000Z" });
    assert.equal((await tab.loadDwellingLayout("a")).layout.rooms[0].furniture[0].items.length, 2);
    assert.equal(handle.layouts.rows.get("a").data.rooms[0].furniture[0].items.length, 3);
});

test("DH05、DH24 更新物品：漏了物品欄、或整列都是空的，那張桌子照舊；夾著空的只跳過那一件；明確給空清單才清空", () => {
    const reply = (items: unknown) => regen.mergeDwellingItems(home(), { rooms: [{ id: "room", furniture: [{ id: "desk", ...(items === undefined ? {} : { items }) }] }] } as never).rooms[0].furniture[0].items;
    assert.deepEqual(reply(undefined).map(row => row.id), ["d1", "d2"]);
    assert.deepEqual(reply([null]).map(row => row.id), ["d1", "d2"]);
    assert.deepEqual(reply([null, item("new")]).map(row => row.id), ["new"]);
    assert.deepEqual(reply([]), []);
});

// ── 畫面 ──
let seq = 0;
const nodesOf = (list: any[], name: string) => list.filter(node => node.props.className === name).map(node => node.props);
async function app(opts: Row = {}) {
    const n = ++seq, chars = opts.chars ?? [{ id: `a${n}`, name: "甲" }];
    const state: Row = { data: home("舊屋"), saved: [], cleared: [], dropped: [], explored: [], called: 0, ...opts };
    const storage = {
        dwellingItemKey: (r: string, i: string) => JSON.stringify([r, i]), loadDwellingImageEnabled: () => Boolean(opts.images), saveDwellingImageEnabled() {},
        collectRoomImageRefs: (layout: any) => layout?.rooms.map((r: any) => r.imageAssetId).filter(Boolean) ?? [],
        loadDwellingLayout: async () => { if (state.load) return state.load(); return state.data ? { layout: state.data } : null; },
        saveDwellingLayout: async (id: string, layout: any) => { state.saved.push(id); if (state.write) await state.write(); state.data = layout; },
        clearDwellingData: async (id: string) => { state.cleared.push(id); if (state.clear) await state.clear(); state.data = null; },
        replaceDwellingData: async (id: string, layout: any) => { if (state.write) await state.write(); state.cleared.push(id); state.data = layout; },
        saveItemHtml: async (...args: any[]) => { state.explored.push(args); }, loadAllItemHtmlForChar: () => ({}),
    };
    const view = mountFile("components/dwelling/dwelling-app.tsx", "DwellingApp", {
        "@/lib/character-storage": { loadCharacters: () => state.chars ?? chars }, "@/lib/character-view": { visibleIdIn: (_: string, id: string) => id === state.hidden ? "" : id },
        "@/components/ui/use-character-view": { useVisibleCharacters: (_: string, list: any[]) => (state.shown ??= new Map()).get(`${state.hidden}${list.length}`) ?? state.shown.set(`${state.hidden}${list.length}`, list.filter(c => c.id !== state.hidden)).get(`${state.hidden}${list.length}`) },
        "@/lib/dwelling-engine": { generateDwellingLayout: async () => { state.called++; return state.go ? state.go() : { layout: home("新屋") }; }, generateItemHtml: async () => state.explore ? state.explore() : { html: "內容" } },
        "@/lib/dwelling-storage": storage, "@/lib/dwelling-regenerate": regen, "@/lib/dwelling-item-page": pages,
        "@/lib/dwelling-image": { getDwellingImageAvailability: () => ({ configured: Boolean(opts.images) }), generateDwellingRoomImage: async () => ({ assetId: "img" }), cancelDwellingRoomImage() {} },
        "@/lib/media-cache-storage": { deleteMediaRef: async (ref: string) => { state.dropped.push(ref); }, loadMediaObjectUrl: async () => state.url ? state.url() : "blob:x" },
        "./room-view": { RoomView: "Room" }, "@/components/ui/story-html-renderer": { StoryHtmlRenderer: "Html" }, "@/lib/desktop-config": { APP_PLAIN_DESCRIPTIONS: {} }, "pinyin-pro": { pinyin: () => "" },
    });
    const props = { visible: true, onClose() {}, onIdle() {} };
    const draw = (): any[] => { view.render(props); view.render(props); return view.render(props); };
    const button = (text: string) => draw().find(node => node.type === "button" && node.props.children === text)?.props;
    const house = () => draw().find(node => node.type === "Room")?.props;
    draw(); await tick(); draw(); await tick();
    return {
        state, draw, chars, house, button, props,
        explore: () => { const p = house(), f = p.room.furniture[0]; return p.onExploreItem(f, f.items[0]); },
        ask: () => nodesOf(draw(), "dw-tab-action dw-tab-action-danger")[0].onClick(),
        rebuild: () => { nodesOf(draw(), "dw-tab-action")[0].onClick(); nodesOf(draw(), "dw-confirm-option")[1].onClick(); },
        message: () => { const list = draw(); return [nodesOf(list, "dw-confirm-title")[0]?.children, nodesOf(list, "dw-confirm-msg dw-error-msg")[0]?.children]; },
    };
}

test("DH51 刪甲的確認框開著時換成乙：不會刪到乙", async () => {
    const x = await app({ chars: [{ id: "p51", name: "甲" }, { id: "q51", name: "乙" }] });
    nodesOf(x.draw(), "dwelling-char-chip")[0].onClick(); await tick();
    x.ask();
    const early = x.button("揮手告別");
    x.state.hidden = "p51"; x.draw(); await tick();
    assert.equal(x.button("揮手告別"), undefined, "換人後確認框收起來");
    early.onClick(); await tick();
    assert.ok(!x.state.cleared.includes("q51"));
    // 沒換人時照常刪
    const y = await app(); y.ask(); y.button("揮手告別").onClick(); await tick();
    assert.deepEqual(y.state.cleared, [y.chars[0].id]); assert.equal(y.house(), undefined);
});

test("DH52、DH53 等探索時刪掉或整間重建：晚回來的不存、不打開；沒刪沒建的照常存", async () => {
    for (const how of ["delete", "rebuild", "none"]) {
        const w = wait(), x = await app({ explore: () => w.pending });
        const p = x.explore();
        if (how === "delete") { x.ask(); x.button("揮手告別").onClick(); } else if (how === "rebuild") x.rebuild();
        await tick(); w.finish({ html: "舊屋的東西" }); await p; await tick();
        assert.equal(x.state.explored.length, how === "none" ? 1 : 0, how);
        assert.equal(x.draw().some(node => node.type === "Html"), how === "none", how);
        if (how === "rebuild") { assert.equal(x.house().loadingItemKeys.size, 0); await x.explore(); assert.equal(x.state.explored.length, 1, "新房子同編號的照樣能探索"); }
    }
});

test("刪除還沒做完時探索回來：刪成就不存，沒刪成照存", async () => {
    for (const ok of [true, false]) {
        const w = wait(), clear = wait(), x = await app({ explore: () => w.pending, clear: () => clear.pending.then(() => { if (!ok) throw Error("斷線"); }) });
        const p = x.explore(); x.ask(); x.button("揮手告別").onClick();
        const f = x.house(); f.onMoveMarker("desk", { x: 0.2, y: 0.4 });
        assert.equal(x.state.saved.length, 0, "正在刪，不存位置");
        w.finish({ html: "內容" }); await tick(); clear.finish(); await p; await tick();
        assert.equal(x.state.explored.length, ok ? 0 : 1);
    }
});

test("DH58 圖片網址慢回來、房間已經刪了：不把舊房間存回去，圖也丟掉", async () => {
    const w = wait(), x = await app({ images: true, url: () => w.pending });
    x.ask(); x.button("揮手告別").onClick(); await tick();
    assert.equal(x.state.data, null);
    w.finish("blob:x"); await tick();
    assert.equal(x.state.data, null); assert.ok(x.state.dropped.includes("img"));
});

test("DH61 預先載入慢回來：不蓋掉剛生成的房間", async () => {
    const w = wait(); let n = 0;
    const x = await app({ load: () => ++n === 1 ? w.pending : null });
    nodesOf(x.draw(), "dwelling-generate-btn")[0].onClick(); await tick();
    assert.equal(x.house().room.name, "新屋");
    w.finish({ layout: home("舊屋") }); await tick();
    assert.equal(x.house().room.name, "新屋");
});

test("DH62 重建沒存成：畫面還是舊房間、圖沒刪，說得出來", async () => {
    const data = home("舊屋"); data.rooms[0].imageAssetId = "old-pic";
    const x = await app({ data, write: async () => { throw Error("已滿"); } });
    x.rebuild(); await tick();
    assert.equal(x.house().room.name, "舊屋"); assert.equal(x.state.data.rooms[0].name, "舊屋");
    assert.deepEqual(x.state.dropped, []);
    assert.deepEqual(x.message(), ["生成失敗", "新的房間沒存成，原本的還在"]);
    const y = await app({ data: structuredClone(data) }); y.rebuild(); await tick();
    assert.equal(y.house().room.name, "新屋"); assert.deepEqual(y.state.dropped, ["old-pic"], "存好新的才刪舊圖");
});

test("DH78、DH79 讀不到、沒刪成：都說一聲；讀不到時沒有「生成房間」，再打開會重讀", async () => {
    let broken = true;
    const x = await app({ load: async () => { if (broken) throw Error("房間沒讀到，再打開一次試試"); return { layout: home() }; } });
    assert.deepEqual(x.message(), ["讀取失敗", "房間沒讀到，再打開一次試試"]);
    assert.equal(nodesOf(x.draw(), "dwelling-generate-btn").length, 0);
    broken = false; x.props.visible = false; x.draw(); x.props.visible = true; x.draw(); await tick();
    assert.equal(x.house().room.name, "臥室"); assert.equal(x.message()[0], undefined);
    const data = home(); data.rooms[0].imageAssetId = "pic";
    const y = await app({ data, clear: async () => { throw Error("斷線"); } });
    y.ask(); y.button("揮手告別").onClick(); await tick();
    assert.deepEqual(y.message(), ["沒有刪掉", "房間還在，再試一次"]);
    assert.ok(y.house()); assert.deepEqual(y.state.dropped, []);
});

test("DH50 收起來的時候角色刪掉了：再打開不停在他的房間；還在的人照舊", async () => {
    const x = await app({ chars: [{ id: "p50", name: "甲" }, { id: "q50", name: "乙" }, { id: "r50", name: "丙" }] });
    const reopen = async () => { x.props.visible = false; x.draw(); await tick(); x.props.visible = true; x.draw(); await tick(); };
    nodesOf(x.draw(), "dwelling-char-chip")[0].onClick(); await tick(); assert.ok(x.house());
    await reopen(); assert.ok(x.house(), "沒刪的照舊停在原本那間");
    x.props.visible = false; x.draw(); x.state.chars = x.chars.slice(1); await reopen();
    assert.equal(x.house(), undefined); assert.equal(nodesOf(x.draw(), "dwelling-char-chip").length, 2);
    x.state.chars = []; await reopen(); assert.equal(x.house(), undefined);
});

test("SH29、SH30 生成到一半回桌面再打開：之前送出的那次好了，重開後的畫面會跟著更新", () => {
    const file = "components/dwelling/dwelling-app.tsx", redraws = new Set<() => void>(), drawn: string[] = [];
    const open = (name: string) => localFn(file, { has: "redraws.add(redraw)", inner: true }, { redraws, forceUpdate: () => drawn.push(name) })();
    const oldRerender = localFn(file, "rerender", { redraws });
    open("第一次")();
    const leave = open("重開後");
    oldRerender();
    assert.deepEqual(drawn, ["重開後"]);
    leave(); oldRerender();
    assert.deepEqual(drawn, ["重開後"]);
});
