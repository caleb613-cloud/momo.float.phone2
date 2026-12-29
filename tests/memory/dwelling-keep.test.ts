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
import { clipText } from "../../lib/clip-text";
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
                    where: (field: string) => ({ equals: (value: string) => ({ primaryKeys: async () => [...rows].filter(([, row]) => row[field] === value).map(([id]) => id), delete: async () => { for (const [id, row] of rows) if (row[field] === value) rows.delete(id); } }) }),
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
        "@/lib/gone": { isCharacterGone: (id: string) => id === state.gone, assertCharacterHere: (id: string) => { if (id === state.gone) throw Error("這個角色已經刪掉了"); } },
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

test("DH01～DH04、HZ01、HZ02 更新物品：編號不撞、不跑錯桌、不跑錯房；看不懂的整列照舊", () => {
    const desk = (id: string, items: any[]) => ({ id, label: "書桌", icon: "", position: "center", items });
    const old = (): any => ({ rooms: [{ id: "r1", name: "臥室", description: "", furniture: [desk("a", [item("a1"), item("a2")]), desk("b", [item("b1")])] }, { id: "r2", name: "臥室", description: "", furniture: [desk("c", [item("c1")])] }] });
    const ids = (rooms: any, explored?: any) => regen.mergeDwellingItems(old(), { rooms } as never, explored).rooms.map(r => r.furniture.map(f => f.items.map(i => i.id)));
    const noId = { name: "新的", preview: "" };
    assert.deepEqual(ids([{ id: "r1", furniture: [desk("a", [item("i"), item("i")])] }])[0], [["i", "a_item_2"], ["b1"]]);
    assert.deepEqual(ids([{ id: "r1", furniture: [desk("a", [noId]), desk("b", [item("a_item_1")])] }])[0], [["a_item_2"], ["a_item_1"]], "補的編號避開同一間的別張桌子");
    assert.deepEqual(ids([{ id: "r1", furniture: [desk("a", [item("b1")])] }])[0], [["a_item_1"], ["b1"]], "沒更新到的那件留原編號");
    assert.deepEqual(ids([{ id: "r1", furniture: [desk("a", [item("new")]), desk("a", [item("again")])] }])[0], [["new"], ["b1"]], "同一張重送，不換掉另一張");
    assert.deepEqual(ids([{ id: "r2", name: "臥室", furniture: [desk("unknown", [item("second")])] }]), [[["a1", "a2"], ["b1"]], [["second"]]], "房號對得上就不去同名的別間");
    for (const junk of [{}, [], { name: " " }]) assert.deepEqual(ids([{ id: "r1", furniture: [desk("a", [junk])] }])[0][0], ["a1", "a2"]);
    // 探索過又被換掉的舊編號，新物品不能拿來用；還在的照留
    const seen = (_: string, id: string) => id === "gone" || id === "a1";
    assert.deepEqual(ids([{ id: "r1", furniture: [desk("a", [item("a1"), item("gone")])] }], seen)[0][0], ["a1", "a_item_2"]);
    const same = old(); assert.equal(regen.mergeDwellingItems(same, { rooms: [{ id: "else" }] } as never), same, "一件都對不上：原本那份");
});

test("HZ06 有一張桌子沒有物品欄、另一張夾著空的：整間還讀得到", async () => {
    const { tab, handle } = openTab("mixed"), data = home();
    data.rooms[0].furniture[0].items.push(null); data.rooms[0].furniture.push({ id: "lamp", label: "燈" }, null); data.rooms.push(null);
    await handle.layouts.put({ characterId: "a", data, updatedAt: "2026-01-01T00:00:00.000Z" });
    const got = (await tab.loadDwellingLayout("a")).layout;
    assert.deepEqual(got.rooms.map((r: any) => r.furniture.map((f: any) => f.items.length)), [[2, 0]]);
});

test("DH46 停在第二間時整間重建只剩一間：回到第一間", async () => {
    const data = home("舊屋"); data.rooms.push(room("r2", "書房"));
    const x = await app({ data }); nodesOf(x.draw(), "dwelling-room-tab")[1].onClick(); assert.equal(x.house().room.name, "書房");
    x.rebuild(); await tick(); assert.equal(x.house()?.room.name, "新屋");
});

test("DH48 收起來時生成失敗：再打開還看得到原因，按知道了才消失", async () => {
    const w = wait(), x = await app({ go: () => w.pending });
    x.rebuild(); x.props.visible = false; x.draw(); w.finish({ layout: null, error: "斷線" }); await tick();
    x.props.visible = true; x.draw(); await tick(); assert.deepEqual(x.message(), ["生成失敗", "斷線"]);
    x.button("知道了").onClick(); assert.equal(x.message()[0], undefined);
});

test("DH54、DH55、HZ04 晚回來的探索：不搶走正在看的、不蓋掉沒看過的錯誤、換掉的物品不打開", async () => {
    const pick = (x: any, i: number) => { const p = x.house(), f = p.room.furniture[0]; return p.onExploreItem(f, f.items[i]); };
    const shown = (x: any) => x.draw().find((n: any) => n.type === "Html")?.props.content;
    for (const second of [{ html: "第二件" }, { error: "另一筆斷線" }]) {
        const w = wait(); let n = 0; const x = await app({ explore: () => ++n === 1 ? w.pending : second });
        const p = pick(x, 0); await pick(x, 1); w.finish({ html: "第一件" }); await p;
        assert.equal(x.state.explored.length, second.html ? 2 : 1, "第一件照存");
        if (second.html) assert.match(shown(x), /第二件/); else assert.deepEqual(x.message(), ["探索失敗", "另一筆斷線"]);
    }
    const w = wait(), next = home("舊屋"); next.rooms[0].furniture[0].items = [item("cup")];
    const y = await app({ explore: () => w.pending, go: () => ({ layout: next }) }), p = pick(y, 0);
    nodesOf(y.draw(), "dw-tab-action")[0].onClick(); nodesOf(y.draw(), "dw-confirm-option")[0].onClick(); await tick();
    w.finish({ html: "舊信" }); await p; assert.equal(shown(y), undefined); assert.equal(y.state.explored.length, 0);
});

test("DH56 生圖時移了標註：圖放回現在這一間，位置也留著", async () => {
    const w = wait(), x = await app({ images: true, url: () => w.pending });
    x.house().onMoveMarker("desk", { x: 0.2, y: 0.4 }); w.finish("blob:x"); await tick();
    assert.equal(x.house().room.imageAssetId, "img"); assert.deepEqual(x.house().room.furniture[0].marker, { x: 0.2, y: 0.4 }); assert.deepEqual(x.state.dropped, []);
});

test("DH57、DH69、DH71、DH72 房間畫面：重畫失敗說一聲、藏得起舊圖、同編號只展開一件、沒編號的家具也打得開", () => {
    const stage = (more: Row) => {
        const view = mountFile("components/dwelling/room-view.tsx", "RoomView", { "@/lib/dwelling-engine": { resolveFurnitureMarker: () => ({ x: 0.5, y: 0.5 }) }, "@/lib/dwelling-image": { DWELLING_IMAGE_CANCELED_ERROR: "已停止生成" }, "@/lib/dwelling-storage": { dwellingItemKey: (r: string, i: string) => r + i } }, { setTimeout: () => 0, clearTimeout() {} });
        const props: Row = { room: room(), itemHtmlCache: {}, loadingItemKeys: new Set(), imageStatus: "ambient", imageEnabled: true, imageConfigured: true, imageError: null, ...more };
        return { props, draw: () => { view.render(props); view.render(props); return view.render(props); } };
    };
    const old = { ...room(), imageAssetId: "old" }, tip = (s: any) => nodesOf(s.draw(), "dw2-tip")[0]?.children;
    const s = stage({ room: old, imageStatus: "ready", imageUrl: "blob:old", imageConfigured: false });
    assert.equal(tip(s), undefined); s.props.imageError = "斷線"; assert.equal(tip(s), "沒有畫成新的圖，原本的還在"); assert.equal(nodesOf(s.draw(), "dw2-img").length, 1);
    const toggle = (v: any) => v.draw().find((n: any) => n.props.className === "dw2-op" && n.props.children === "✦").props.onClick();
    toggle(s); assert.ok(s.draw().some((n: any) => n.props.children === "確認"));
    const none = stage({ imageConfigured: false }); toggle(none); assert.match(tip(none), /先到設定/);
    const twin = room(); twin.furniture[0].id = ""; twin.furniture[0].items[1].id = "d1";
    const t = stage({ room: twin }); nodesOf(t.draw(), "dw2-pt")[0].onClick(); nodesOf(t.draw(), "dw2-srow")[0].onClick();
    assert.equal(nodesOf(t.draw(), "dw2-cta").length, 1);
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

// ── 標「低」的（2026-12-29） ──
test("DH39、DH40 探索的頁面：只寫了結尾外框的照收；粗體前面那幾個字也留著；前面的客套話照舊拿掉", () => {
    const fence = "```", page = "<article><p>桌上有信</p></article>";
    assert.equal(pages.readableItemPage(`${page}\n${fence}`), `${fence}html\n${page}\n${fence}`);
    assert.match(pages.readableItemPage("最初寫著<b>快回家</b>")!, /最初寫著<b>快回家/); assert.doesNotMatch(pages.readableItemPage(`好的：${page}`)!, /好的/);
    assert.equal(pages.readableItemPage(fence), null); assert.equal(pages.readableItemPage(`${fence}html\n<article>沒寫完`), null);
});

test("DH49 送出時還開著、寫好時已經切走：要通知外面可以收起來；一直開著就不通知", async () => {
    for (const [away, made] of [[true, { layout: home("新屋") }], [false, { layout: home("新屋") }], [true, { layout: null, error: "斷線" }]] as const) {
        const w = wait(), x = await app({ go: () => w.pending }); let idle = 0; (x.props as Row).onIdle = () => { idle++; };
        x.rebuild(); await tick(); if (away) { x.props.visible = false; x.draw(); } w.finish(made); await tick(); await tick(); assert.equal(idle, away ? 1 : 0);
    }
});

test("DH66 長按拖完、手機沒有補點擊：下一次點另一件照樣打得開", () => {
    const held: (() => void)[] = [], timers = { setTimeout: (fn: () => void) => held.push(fn), clearTimeout() {} }, two = room(); two.furniture.push({ ...two.furniture[0], id: "bed", label: "床" });
    const view = mountFile("components/dwelling/room-view.tsx", "RoomView", { "@/lib/dwelling-engine": { resolveFurnitureMarker: () => ({ x: 0.5, y: 0.5 }) }, "@/lib/dwelling-storage": { dwellingItemKey: (r: string, i: string) => r + i } }, { ...timers, window: timers });
    const draw = () => { const p = { room: two, itemHtmlCache: {}, loadingItemKeys: new Set(), imageStatus: "ambient", onMoveMarker() {} }; view.render(p); return view.render(p); }, pt = (i: number) => nodesOf(draw(), "dw2-pt")[i], at = { clientX: 1, clientY: 1, pointerId: 1, currentTarget: { setPointerCapture() {} } };
    pt(0).onPointerDown(at); held.at(-1)!(); pt(0).onPointerUp(at); pt(0).onClick(at); assert.equal(nodesOf(draw(), "dw2-srow").length, 0, "拖完補的那次點擊不算");
    pt(0).onPointerDown(at); held.at(-1)!(); pt(0).onPointerUp(at);
    pt(1).onPointerDown(at); pt(1).onPointerUp(at); pt(1).onClick(at); assert.ok(nodesOf(draw(), "dw2-srow").length > 0);
});

test("DH28 房間英文名剛好截在表情中間：整顆不要", () => {
    const rooms = [{ ...room(), en: "a".repeat(23) + "🐦" }]; localFn("lib/dwelling-engine.ts", "sanitizeLayoutExtras", { clipText, clampMarker: (m: unknown) => m })(rooms); assert.equal(rooms[0].en, "A".repeat(23));
});

// ── 刪角色一起清棲所 ──
function deleting(name: string, over: Row = {}) {
    const { tab, handle } = openTab(name), dropped: string[] = [], log: string[] = [];
    const own = mountFile("lib/dwelling-character-delete.ts", "purgeDwellingCharacter", { "./dwelling-storage": tab, "./media-cache-storage": { deleteMediaRef: async (ref: string) => { if (over.stuck) throw full(); dropped.push(ref); } } }).out as any;
    const app = mountFile("lib/character-delete.ts", "cleanupDeletedCharacter", {
        "./dwelling-character-delete": own, "./cocreate-memory": { purgeCoCreateCharacter: () => log.push("共創") }, "./vn-character-delete": { purgeVnCharacter: async () => log.push("漫卷") }, "./game-character-delete": { purgeGameCharacter: () => { log.push("遊戲"); if (over.gameFails) throw Error("滿了"); } },
        "./memory-delete-backup": { deleteWithBackup: async () => ({ id: "r", entries: [] }), restoreDeleted: async () => { log.push("記憶放回"); } }, "./gone": { markCharacterDeleting() {}, unmarkCharacterDeleting: () => log.push("角色還在"), markCharacterDeleted: () => log.push("刪完") },
    }).out as any;
    const run = (id: string, ticked: boolean) => app.cleanupDeletedCharacter({ id, name: "周遠" }, ticked, { load: async () => [], cleanup: async () => undefined });
    const disk = () => JSON.stringify([[...handle.layouts.rows.values()], [...handle.itemHtml.rows.values()]]), of = (id: string) => JSON.stringify([handle.layouts.rows.get(id), [...handle.itemHtml.rows.values()].filter((row: Row) => row.characterId === id)]);
    const fill = async () => { for (const id of ["a", "a_b"]) { const house = home(); house.rooms[0].imageAssetId = `圖${id}`; house.rooms.push({ ...room("hall"), imageAssetId: "共用圖" }); await tab.saveDwellingLayout(id, house); await tab.saveItemHtml(id, "room", "d1", `${id}的信`); await tab.saveItemHtml(id, "hall", "d2", "杯子"); } await tick(); };
    return { tab, handle, own, run, disk, of, dropped, log, fill };
}

test("刪角色：沒勾，棲所一個字都不動", async () => {
    const x = deleting("del-keep"); await x.fill(); const before = x.disk();
    await x.run("a", false); assert.equal(x.disk(), before); assert.deepEqual(x.dropped, []); assert.ok(!x.log.includes("共創"));
    assert.equal(Object.keys(x.tab.loadAllItemHtmlForChar("a", (await x.tab.loadDwellingLayout("a")).layout)).length, 2);
});

test("刪角色：有勾，他的房間、探索內容、只屬於他的圖都清掉；編號開頭一樣的別人整份沒變，別人也在用的圖留著", async () => {
    const x = deleting("del-all"); await x.fill(); const other = x.of("a_b");
    await x.handle.itemHtml.put({ id: "a_room_d2", characterId: "a", html: "以前存的" });
    await x.run("a", true); assert.equal(x.of("a_b"), other); assert.equal(x.of("a"), JSON.stringify([undefined, []])); assert.deepEqual(x.dropped, ["圖a"]);
    assert.equal(await x.tab.loadDwellingLayout("a"), null); assert.equal(x.tab.readItemHtmlCache("a", "room", "d1"), null); assert.equal(x.tab.readItemHtmlCache("a_b", "room", "d1"), "a_b的信"); assert.equal(x.log.at(-1), "刪完");
});

test("刪角色：清棲所那步失敗就整份退回、角色還在；前面別的步驟失敗，棲所還沒動；圖刪不掉不算失敗", async () => {
    const x = deleting("del-fail"); await x.fill(); const before = x.disk(), gone = x.handle.layouts.delete;
    x.handle.layouts.delete = async () => { throw full(); };
    await assert.rejects(x.run("a", true), /角色還在.*棲所的房間還在/); assert.equal(x.disk(), before); assert.deepEqual(x.dropped, []); assert.equal(x.tab.readItemHtmlCache("a", "room", "d1"), "a的信"); assert.ok(x.log.includes("記憶放回"));
    x.handle.layouts.delete = gone; await x.run("a", true); assert.equal(x.of("a"), JSON.stringify([undefined, []]), "再刪一次就清好");
    const early = deleting("del-early", { gameFails: true }); await early.fill(); const whole = early.disk(); await assert.rejects(early.run("a", true)); assert.equal(early.disk(), whole);
    const stuck = deleting("del-stuck", { stuck: true }); await stuck.fill(); await stuck.run("a", true); assert.equal(stuck.log.at(-1), "刪完");
});

test("刪角色的確認視窗：寫明棲所有幾項；沒有就不寫；讀不到也講會刪", async () => {
    const x = deleting("del-words"); await x.fill();
    assert.deepEqual(await x.own.describeDwellingDelete("a"), ["棲所 2 間房間（含 2 張房間圖）、2 件探索過的內容"]); assert.deepEqual(await x.own.describeDwellingDelete("沒有的人"), []);
    await x.tab.saveDwellingLayout("只有房間", home()); assert.deepEqual(await x.own.describeDwellingDelete("只有房間"), ["棲所 1 間房間"]);
    const text = async (id: string) => { const view = mountFile("components/character/delete-memories-option.tsx", "DeleteMemoriesOption", { "@/lib/dwelling-character-delete": x.own, "@/lib/memory-storage": { getMemoryCount: async () => 0 }, "@/lib/character-phone-data": { hasCharacterPhoneData: async () => false }, "@/lib/vn-character-delete": { describeVnDelete: () => [] }, "@/lib/game-character-delete": { describeGameDelete: () => [] }, "@/lib/cocreate-memory": { describeCoCreateDelete: () => [] } }); const draw = () => view.render({ characterId: id, checked: false, onChange() {} }); draw(); await tick(); await tick(); return JSON.stringify(draw().map(n => n.props.children)); };
    assert.match(await text("a"), /勾了也會刪掉","棲所 2 間房間（含 2 張房間圖）、2 件探索過的內容","，刪了救不回來/); assert.equal(await text("沒有的人"), "[]");
    const get = x.handle.itemHtml.where; x.handle.itemHtml.where = () => { throw full(); }; assert.deepEqual(await x.own.describeDwellingDelete("a"), ["棲所的房間和探索過的內容"]); x.handle.itemHtml.where = get;
});

test("刪角色時房間、房間圖、探索還在等：晚回來的不再替他存一份，圖丟掉", async () => {
    const build = wait(), a = await app({ go: () => build.pending }); a.rebuild(); await tick(); a.state.gone = a.chars[0].id;
    const kept = a.house().room.name; build.finish({ layout: home("新屋") }); await tick(); await tick(); assert.equal(a.house().room.name, kept); assert.deepEqual(a.state.cleared, []);
    const pic = wait(), b = await app({ images: true, url: () => pic.pending }); b.state.gone = b.chars[0].id; pic.finish("blob:x"); await tick(); await tick(); assert.deepEqual(b.state.dropped, ["img"]);
    const page = wait(), d = await app({ explore: () => page.pending }), asking = d.explore(); d.state.gone = d.chars[0].id; page.finish({ html: "晚到的內容" }); await asking; await tick(); assert.ok(!JSON.stringify(d.house().itemHtmlCache).includes("晚到的內容"));
});
