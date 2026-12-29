// 資源庫查錯：清除失敗要報錯、批次寫入整批退回、首頁「最近的記憶」的排序與重讀。
import "./helpers/memory-kit";
import { idbFaults } from "./helpers/fake-idb";
import test from "node:test";
import assert from "node:assert/strict";
import * as store from "../../lib/memory-storage";
import * as view from "../../lib/character-view";
import * as time from "../../lib/time-order";
import * as dates from "../../lib/memory-date-edit";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import type { MemoryEntry } from "../../lib/memory-types";
import { mountFile } from "./helpers/mount-file";
import { localFn } from "./helpers/local-fn";

/* eslint-disable @typescript-eslint/no-explicit-any */
// 替身資料庫沒有 abort，放不進去的資料也是晚一步才丟錯：照真的 IndexedDB 補上（put 當場丟、abort 整筆退回）
const open = indexedDB.open.bind(indexedDB);
(indexedDB as any).open = (name: string, version?: number) => {
    const request: any = open(name, version);
    let onsuccess: any;
    Object.defineProperty(request, "onsuccess", {
        set(fn) { onsuccess = fn; },
        get() {
            return onsuccess && (() => {
                const db = request.result, transaction = db.transaction.bind(db);
                db.transaction = (...args: unknown[]) => {
                    const tx = transaction(...args), objectStore = tx.objectStore.bind(tx);
                    tx.abort = () => tx.fail(new DOMException("aborted", "AbortError"));
                    tx.objectStore = (n: string) => {
                        const api = objectStore(n), put = api.put.bind(api);
                        api.put = (row: unknown) => { structuredClone(row); return put(row); };
                        return api;
                    };
                    return tx;
                };
                onsuccess();
            });
        },
    });
    return request;
};

let serial = 0;
const fresh = () => `res${++serial}`;
const row = (characterId: string, content: string, over: Partial<MemoryEntry> = {}) => ({
    id: `${characterId}_${content}`, characterId, type: "long_term", content, sourceApp: "chat", importance: 0.5,
    createdAt: "2025-06-01T12:00:00Z", updatedAt: "2025-06-01T12:00:00Z", ...over,
}) as MemoryEntry;
async function unavailable<T>(run: () => Promise<T>): Promise<T> {
    idbFaults.open = () => true;
    try { return await run(); } finally { idbFaults.open = undefined; }
}
const contents = async (id: string) => (await store.loadMemoryEntries(id)).map(e => e.content);

for (const type of ["core", "long_term"] as const) {
    test(`RS25/26 ${type}：資料庫打不開時清除要丟錯，記憶還在`, async () => {
        const id = fresh();
        await store.saveMemoryEntry(row(id, "港口", { type }));
        await assert.rejects(unavailable(() => store.deleteCharacterMemoriesByType(id, type)));
        await assert.rejects(unavailable(() => store.deleteCharacterMemories(id)));
        assert.deepEqual(await contents(id), ["港口"]);
        await store.deleteCharacterMemoriesByType(id, type);
        assert.deepEqual(await contents(id), []);
    });
    test(`RS27/28 ${type}：數不到要丟錯，不回 0`, async () => {
        const id = fresh();
        await store.saveMemoryEntry(row(id, "港口", { type }));
        await assert.rejects(unavailable(() => store.getMemoryCountByType(id, type)));
        assert.equal(await store.getMemoryCountByType(id, type), 1);
    });
}

test("RS25/26 記憶庫清除失敗：不清畫面，提示清除失敗", async () => {
    let cleared = 0;
    const notices: string[] = [];
    const clear = localFn("components/memory/memory-bank-page.tsx", "handleClearEntries", {
        selectedCharId: "a", deleteCharacterMemoriesByType: async () => { throw new Error("打不開"); },
        setCoreEntries: () => cleared++, setLongTermEntries: () => cleared++, loadCharacterList: () => cleared++,
        showNotice: (msg: string) => notices.push(msg),
    });
    await clear("long_term");
    assert.equal(cleared, 0);
    assert.deepEqual(notices, ["清除失敗，記憶還在，請稍後再試"]);
});

test("RS29 後面那筆存不進去：整批不寫", async () => {
    const id = fresh();
    await assert.rejects(store.saveMemoryBatch([row(id, "甲"), row(id, "乙", { metadata: { bad: () => 0 } as any })]));
    assert.deepEqual(await contents(id), []);
});

test("RS30 補寫或改舊記憶時丟錯：整批退回，丟出原本的錯", async () => {
    const id = fresh();
    const fail = () => { throw new Error("改法出錯"); };
    await assert.rejects(store.saveMemoryBatch([row(id, "甲")], [], fail), /改法出錯/);
    assert.deepEqual(await contents(id), []);
    await store.saveMemoryEntry(row(id, "舊"));
    await assert.rejects(store.saveMemoryBatch([row(id, "甲")], [{ id: `${id}_舊`, change: fail }]), /改法出錯/);
    await assert.rejects(store.saveMemoryBatch([row(id, "甲")], [{ id: `${id}_舊`, change: c => ({ ...c, content: "改" }) }], fail), /改法出錯/);
    assert.deepEqual(await contents(id), ["舊"]);
    assert.equal(await store.saveMemoryBatch([row(id, "甲")], [], () => [row(id, "丙")]), true);
    assert.equal((await contents(id)).length, 3);
});

// ── 首頁「最近的記憶」 ──

function people(...names: string[]) {
    const list = names.map(name => ({ ...createCharacter({ name, persona: "", avatar: null, tags: [] } as never), id: fresh(), name }));
    saveCharacters(list as never);
    return list;
}

function home(load = store.loadMemoryEntries) {
    const page = new EventTarget() as EventTarget & { visibilityState: string };
    page.visibilityState = "visible";
    const delays: number[] = [], opened: string[] = [], notices: string[] = [];
    let reads = 0;
    const screen = mountFile("components/phone-resources-app.tsx", "RecentMemories", {
        "@/lib/character-storage": { loadCharacters },
        "@/lib/character-view": view,
        "@/lib/time-order": time,
        "@/lib/memory-date-edit": dates,
        "@/lib/memory-storage": { loadMemoryEntries: (...args: Parameters<typeof load>) => { reads++; return load(...args); } },
    }, {
        document: page,
        setTimeout: (fn: () => void, ms: number) => { delays.push(ms); return setTimeout(fn, Math.min(ms, 5)); },
        clearTimeout,
    });
    const render = () => screen.render({ onOpen: (id: string) => opened.push(id), onNotice: (msg: string) => notices.push(msg) });
    const all = (type: string) => render().filter(el => el.type === type).map(el => el.props);
    render();
    return {
        page, delays, opened, notices, leave: screen.leave, reads: () => reads,
        rows: () => all("button"),
        texts: () => all("span").map(p => p.children),
        days: () => all("time").map(p => p.children),
        names: () => all("strong").map(p => p.children),
        notes: () => all("p").map(p => p.children),
        nameStyle: () => all("strong")[0].style,
        wait: () => new Promise(resolve => setTimeout(resolve, 40)),
    };
}

test("RS01–04 跨時區照實際時刻排，最新的不會被擠出前五", async () => {
    const [a, b] = people("甲", "乙");
    await store.saveMemoryBatch([
        ...Array.from({ length: 5 }, (_, i) => row(a.id, `早${i}`, { createdAt: "2024-03-01T00:00:00+08:00" })),
        row(b.id, "晚", { createdAt: "2024-02-29T21:00:00Z" }),
    ]);
    const screen = home();
    await screen.wait();
    assert.equal(screen.texts().length, 5);
    assert.equal(screen.texts()[0], "晚");
    screen.leave();
});

test("RS07/08 切回前景會重讀，連續切回來會延後、不連讀", async () => {
    const [a] = people("小滿");
    await store.saveMemoryEntry(row(a.id, "港口"));
    const screen = home();
    await screen.wait();
    await store.deleteMemoryEntry(`${a.id}_港口`);
    screen.page.dispatchEvent(new Event("visibilitychange"));
    dispatchEvent(new Event("focus"));
    await screen.wait();
    assert.equal(screen.rows().length, 0);
    assert.equal(screen.reads(), 2);
    dispatchEvent(new Event("focus"));
    assert.equal(screen.delays[0], 100);
    assert.ok(screen.delays[1] > 2000 && screen.delays[1] <= 3000, String(screen.delays));
    screen.leave();
});

test("RS09/10 按下去時角色已經刪掉：不進去，拿掉那張卡", async () => {
    const [a, b] = people("小滿", "小海");
    await store.saveMemoryEntry(row(a.id, "港口"));
    const screen = home();
    await screen.wait();
    const [button] = screen.rows();
    // 別處刪掉、畫面沒收到通知
    const add = globalThis.dispatchEvent;
    globalThis.dispatchEvent = () => true;
    saveCharacters([b] as never);
    globalThis.dispatchEvent = add;
    button.onClick();
    assert.deepEqual(screen.opened, []);
    assert.deepEqual(screen.notices, ["這位角色已經不在了"]);
    assert.equal(screen.rows().length, 0);
    screen.leave();
});

test("RS11–14 隱藏馬上不列、由後面的補上；改名馬上換、不重讀", async () => {
    const [a, b] = people("甲", "乙");
    await store.saveMemoryBatch([row(a.id, "甲的事"), row(b.id, "乙的事")]);
    const screen = home();
    await screen.wait();
    const before = screen.reads();
    saveCharacters([{ ...a, name: "小海" }, b] as never);
    await screen.wait();
    assert.ok(screen.names().includes("小海"));
    assert.equal(screen.reads(), before);
    view.setHiddenIn("resources", a.id, true);
    assert.deepEqual(screen.texts(), ["乙的事"]);
    await screen.wait();
    assert.deepEqual(screen.texts(), ["乙的事"]);
    view.showAllEverywhere();
    await screen.wait();
    assert.equal(screen.rows().length, 2);
    screen.leave();
});

test("RS15/16、RS23/24 讀到一半才隱藏或改了記憶：晚到的舊結果不留在畫面上", async () => {
    const [a, b] = people("甲", "乙");
    await store.saveMemoryBatch([row(a.id, "甲的事"), row(b.id, "港口")]);
    const held: Array<() => void> = [];
    let hold = true;
    const screen = home(async (...args) => {
        const data = await store.loadMemoryEntries(...args);
        if (hold) await new Promise<void>(resolve => held.push(resolve));
        return data;
    });
    await screen.wait();
    held.shift()!();
    await screen.wait();
    view.setHiddenIn("resources", a.id, true);
    await store.saveMemoryEntry(row(b.id, "港口", { content: "約定已取消" }));
    dispatchEvent(new Event("focus"));
    await screen.wait();
    hold = false;
    held.shift()!();
    await screen.wait();
    assert.deepEqual(screen.texts(), ["約定已取消"]);
    view.showAllEverywhere();
    screen.leave();
});

test("RS17–20 長名字可斷行；一位讀不到，其他照常列並提示", async () => {
    const [a, b] = people("W".repeat(80), "乙");
    await store.saveMemoryBatch([row(a.id, "甲的事"), row(b.id, "乙的事")]);
    const screen = home((id, options) => id === b.id ? Promise.reject(new Error("offline")) : store.loadMemoryEntries(id, options));
    await screen.wait();
    assert.deepEqual(screen.texts(), ["甲的事"]);
    assert.deepEqual(screen.notes(), ["有些記憶暫時讀不到，請稍後再試。"]);
    assert.deepEqual(screen.nameStyle(), { overflowWrap: "anywhere" });
    screen.leave();
    const failed = home(() => Promise.reject(new Error("offline")));
    await failed.wait();
    assert.deepEqual(failed.notes(), ["暫時讀不到記憶，請稍後再試。"]);
    failed.leave();
});

test("RS05/06 首頁日期寫事件日，跟記憶庫同一個寫法", async () => {
    const [a] = people("小滿");
    await store.saveMemoryBatch([
        row(a.id, "改過日期", { createdAt: "2025-06-01T12:00:00Z", metadata: { timeSpan: "2025-07-15 ~ 2025-07-15" } as never }),
        row(a.id, "跨兩天", { createdAt: "2025-05-01T12:00:00Z", metadata: { timeSpan: "2025-04-02 ~ 2025-04-03" } as never }),
        row(a.id, "沒記事件日", { createdAt: "2025-03-09T12:00:00Z" }),
    ]);
    const screen = home();
    await screen.wait();
    assert.deepEqual(screen.days(), ["7/15", "4/2–4/3", "3/9"]);
    const saved = await store.loadMemoryEntries(a.id);
    for (const entry of saved) assert.ok(screen.days().includes(dates.memoryShortDateRange(entry)));
    screen.leave();
});

test("RS21/22 返回角色清單後，設定不再指定前一個角色", () => {
    const [a] = people("甲");
    const Bank = () => null, Shell = () => null;
    const screen = mountFile("components/phone-resources-app.tsx", "PhoneResourcesApp", {
        "./memory/memory-bank-page": { MemoryBankPage: Bank },
        "./ui/page-shell": { PageShell: Shell },
        "@/lib/character-storage": { loadCharacters },
    });
    const render = () => screen.render({ initialPage: "memory", onClose: () => {} });
    const shell = () => render().find(el => el.type === Shell)!.props;
    const bank = () => render().find(el => el.type === Bank)!.props;
    const more = () => {
        const find = (node: any): any => Array.isArray(node) ? node.map(find).find(Boolean)
            : node?.props ? (node.props["aria-label"] === "更多" ? node : find(node.props.children)) : undefined;
        find(shell().rightAction).props.onClick();
    };
    bank().onSelectChar(a.id);
    assert.equal(bank().selectedCharId, a.id);
    assert.equal(shell().title, "甲");
    // 進設定再返回：還是同一位
    more();
    assert.equal(bank().selectedCharId, a.id);
    shell().onBack();
    assert.deepEqual([bank().view, bank().selectedCharId], ["detail", a.id]);
    shell().onBack();
    assert.deepEqual([bank().view, bank().selectedCharId, shell().title], ["list", "", "記憶庫"]);
    more();
    assert.deepEqual([bank().view, bank().selectedCharId], ["settings", ""]);
    screen.leave();
});
