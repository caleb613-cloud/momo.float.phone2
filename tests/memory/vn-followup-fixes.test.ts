// 漫卷補修：原文改刪後舊總結停用、刪角色一起清漫卷。
import "./helpers/env";
import { mountFile } from "./helpers/mount-file";
import test from "node:test";
import assert from "node:assert/strict";
import * as chapter from "../../lib/vn-chapter";
import * as health from "../../lib/storage-health";
import * as backup from "../../lib/memory-delete-backup";
import * as gone from "../../lib/gone";
import * as builtin from "../../lib/vn-builtin-scenes";
import { kvSet, kvGet, registerKvMigration, kvRemove } from "../../lib/kv-db";
import { AsyncLocalStorage } from "node:async_hooks";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise<void>(done => setImmediate(done)); };

/** 同一支手機：資料庫和 localStorage 大家共用；每個 tab() 是一個分頁 */
function phone() {
    const data: Record<string, Map<string, Any>> = { sessions: new Map(), messages: new Map(), config: new Map() };
    const box = new Map<string, string>();
    const hold: { config?: Promise<void> } = {};
    class Table {
        constructor(readonly name: string) {}
        // 跟 IndexedDB 一樣照主鍵排
        async toArray() {
            const rows = [...data[this.name].entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([, row]) => structuredClone(row));
            if (this.name === "config" && hold.config) await hold.config;
            return rows;
        }
        async bulkPut(rows: Any[]) { for (const row of rows) data[this.name].set(row.id ?? row.key, structuredClone(row)); }
        async put(row: Any) { await this.bulkPut([row]); }
        async bulkDelete(ids: string[]) { for (const id of ids) data[this.name].delete(id); }
        async clear() { data[this.name].clear(); }
        where(field: string) {
            const pick = (match: (value: string) => boolean) => ({ toArray: async () => (await this.toArray()).filter(row => match(row[field])) });
            return { equals: (value: string) => pick(v => v === value), anyOf: (values: string[]) => pick(v => values.includes(v)) };
        }
    }
    // 跟 IndexedDB 一樣：交易照開的順序一個一個做
    let queue: Promise<unknown> = Promise.resolve();
    const inside = new AsyncLocalStorage<boolean>();
    class Dexie {
        constructor(readonly name: string) {}
        version() { return { stores: (list: object) => { for (const name of Object.keys(list)) (this as Any)[name] = new Table(name); } }; }
        transaction(...args: Any[]) {
            if (inside.getStore()) return args.at(-1)();
            const work = queue.then(() => inside.run(true, args.at(-1)));
            queue = work.catch(() => undefined);
            return work;
        }
        close() {}
    }
    const localStorage = {
        getItem: (key: string) => box.get(key) ?? null, key: (i: number) => [...box.keys()][i] ?? null, get length() { return box.size; },
        setItem: (key: string, value: string) => { box.set(key, value); }, removeItem: (key: string) => { box.delete(key); },
    };
    async function tab(wait = true) {
        const window: Any = new EventTarget(); window.localStorage = localStorage;
        const globals = { window, document: undefined, console: { ...console, warn() {} } };
        const durable = mountFile("lib/durable-table.ts", "DurableTable", { "./storage-health": { ...health, reportStorageFailure() {}, reportStorageRecovered() {} } }, globals).out;
        const deleted = mountFile("lib/vn-deleted.ts", "readVnDeleted", { "./durable-table": durable }, globals).out;
        const vn: Any = mountFile("lib/vn-storage.ts", "loadVnSessions", { dexie: { default: Dexie }, "./durable-table": durable, "./vn-deleted": deleted, "./vn-chapter": chapter, "./llm-prompt-assembler": { formatChatTimestamp: () => "昨天" } }, globals).out;
        if (wait) { await vn.hydrateVnStorage(); await tick(); }
        return vn;
    }
    return { tab, data, hold };
}

async function story(vn: Any, who = "甲") {
    const id = vn.createOrGetVnSession(who).id as string;
    vn.startNewChapter(id, "第一章"); await tick();
    return {
        id,
        say: async (rawContent: string, role = "user") => { const m = vn.pushVnMessage({ sessionId: id, role, rawContent, chapterIndex: 0 }); vn.updateChapterStartMessageId(id, 0, m.id); await tick(); return m; },
        ch: () => vn.createOrGetVnSession(who).chapters[0],
        session: () => vn.createOrGetVnSession(who),
    };
}

/** 一章：兩則、歸檔、總結過 */
async function summarized(vn: Any, who = "甲") {
    const v = await story(vn, who);
    const first = await v.say(`${who}答應搬家`), last = await v.say(`${who}說好`, "assistant");
    vn.archiveChapter(v.id, 0);
    vn.updateChapterSummary(v.id, 0, `${who}答應了`);
    await tick();
    return { ...v, first, last };
}

test("歸檔總結後原文改了或刪了：舊總結停用但留著，重新總結才再採用", async () => {
    for (const change of [
        (vn: Any, v: Any) => vn.editVnMessage(v.last.id, "不搬了"),
        (vn: Any, v: Any) => vn.deleteVnMessage(v.last.id),
        (vn: Any, v: Any) => vn.deleteVnMessagesFrom(v.id, v.first.id),
    ]) {
        const p = phone(), vn = await p.tab(), v = await summarized(vn);
        assert.equal(vn.loadVnProjectionEntries("甲").length, 1);
        change(vn, v); await tick();
        assert.equal(vn.loadVnProjectionEntries("甲").length, 0);
        assert.equal(v.ch().summaryContent, "甲答應了");
        assert.equal(chapter.vnSummaryOf(v.ch()), undefined);
        // 重開後還是過期
        const again = await p.tab();
        assert.equal(again.loadVnProjectionEntries("甲").length, 0);
        again.updateChapterSummary(v.id, 0, "新的經過"); await tick();
        assert.match(again.loadVnProjectionEntries("甲")[0].content, /新的經過/);
        assert.equal((await p.tab()).loadVnProjectionEntries("甲").length, 1);
    }
});

test("沒改到字、只掛語音：總結照用；另一個分頁不知道有總結時改原文，一樣停用", async () => {
    const p = phone(), vn = await p.tab(), v = await story(vn);
    const line = await v.say("好", "assistant");
    vn.archiveChapter(v.id, 0); await tick();
    const other = await p.tab();
    vn.updateChapterSummary(v.id, 0, "經過"); await tick();
    other.editVnMessage(line.id, "好"); other.updateVnMessageFrameAudio(line.id, 0, { synthesizedFromText: "好", audioDataUrl: "data:a" }); await tick();
    assert.equal((await p.tab()).loadVnProjectionEntries("甲").length, 1);
    other.editVnMessage(line.id, "不好"); await tick();
    assert.equal((await p.tab()).loadVnProjectionEntries("甲").length, 0);
});

function chaptersView(vn: Any) {
    const view = mountFile("components/vn/vn-chapters.tsx", "VnChapters", {
        "@/lib/vn-storage": vn, "@/lib/vn-chapter": chapter,
        "@/lib/character-storage": { loadCharacters: () => [{ id: "甲", name: "甲" }] },
        "@/lib/use-generation-running": { useGenerationRunning: () => false, useGenerationFailure: () => undefined },
        "@/lib/vn-engine": { summarizeVnChapter: () => { throw new Error("不該自己打"); } },
    });
    return () => view.render({ characterId: "甲", onClose() {}, onSelect() {} });
}

test("章節星圖：過期的看得出來、有重新總結的按鈕，畫面不自己打模型", async () => {
    const p = phone(), vn = await p.tab(), v = await summarized(vn);
    const nodes = chaptersView(vn);
    const look = () => { const all = nodes(); return { badge: all.filter(n => n.props.className === "vnc-summary-badge").map(n => n.props.children), buttons: all.map(n => n.props["aria-label"]).filter(label => /總結|記憶/.test(label ?? "")) }; };
    assert.deepEqual(look(), { badge: ["已生成記憶"], buttons: [] });
    vn.editVnMessage(v.last.id, "不搬了"); await tick();
    assert.deepEqual(look(), { badge: ["總結已過期，目前不採用"], buttons: ["重新總結"] });
});

function characterDelete(vn: Any) {
    const blobs: string[] = [];
    const hooks: { fail?: boolean } = {};
    const assets = mountFile("lib/vn-asset-storage.ts", "loadVnScenes", {
        "./kv-db": { kvGet, kvSet, registerKvMigration }, "./vn-builtin-scenes": builtin,
        "./theme-storage": { deleteThemeAsset: async (id: string) => { if (hooks.fail) throw new Error("刪不掉"); blobs.push(id); } },
    }).out as Any;
    const mine = mountFile("lib/vn-character-delete.ts", "purgeVnCharacter", { "./vn-storage": vn, "./vn-asset-storage": assets }, { indexedDB: {}, console: { ...console, error() {} } }).out as Any;
    const app = mountFile("lib/character-delete.ts", "cleanupDeletedCharacter", { "./vn-character-delete": mine, "./memory-delete-backup": backup, "./gone": gone }).out as Any;
    const memories = new Map<string, Any>();
    const deps = {
        load: async () => [...memories.values()], cleanup: async () => undefined,
        remove: async (key: string) => { memories.delete(key); }, removeAll: async (keys: string[]) => { keys.forEach(key => memories.delete(key)); },
        save: async (entry: Any) => { memories.set(entry.id, entry); }, write: async (key: string, value: string) => { kvSet(key, value); },
    };
    const run = (id: string, withMemories: boolean) => app.cleanupDeletedCharacter({ id, name: id }, withMemories, deps);
    return { run, mine, blobs, hooks, memories };
}

function seedAssets() {
    const scene = (id: string, characterId: string, assetId = id) => ({ id, characterId, assetId, name: id });
    kvSet("ai_phone_vn_scenes_v1", JSON.stringify([scene("甲景", "甲"), scene("乙景", "乙"), scene("共用", ""), scene("甲內建", "甲", "builtin:vn/x"), scene("甲撞", "甲", "共用")]));
    kvSet("ai_phone_vn_sprites_v1", JSON.stringify([{ id: "甲像", characterId: "甲", key: "甲/笑", assetId: "甲像" }, { id: "乙像", characterId: "乙", key: "甲/笑", assetId: "乙像" }]));
}
const assetIds = () => [...JSON.parse(kvGet("ai_phone_vn_scenes_v1")!), ...JSON.parse(kvGet("ai_phone_vn_sprites_v1")!)].map((a: Any) => a.id);

test("刪角色：沒勾全部留著；勾了只清他的章節、原文、總結和素材，別人和共用的不動", async () => {
    kvRemove("ai_phone_vn_scenes_v1");
    const p = phone(), vn = await p.tab(), a = await summarized(vn, "甲"), b = await summarized(vn, "乙");
    seedAssets();
    const del = characterDelete(vn);
    assert.match(del.mine.describeVnDelete("甲").join(), /漫卷 1 章（含 1 份總結）、專屬場景 3 個、立繪 1 個/);
    await del.run("甲", false);
    assert.equal(p.data.sessions.size, 2); assert.equal(assetIds().length, 7); assert.deepEqual(del.blobs, []);
    await del.run("甲", true);
    assert.deepEqual([...p.data.sessions.keys()], [b.id]);
    assert.ok([...p.data.messages.values()].every(m => m.sessionId === b.id) && p.data.messages.size === 2);
    assert.deepEqual(assetIds(), ["乙景", "共用", "乙像"]);
    assert.deepEqual(del.blobs.sort(), ["甲像", "甲景"]);
    const again = await p.tab();
    assert.deepEqual([again.loadVnMessages(a.id).length, again.loadVnProjectionEntries("甲").length, again.loadVnProjectionEntries("乙").length], [0, 0, 1]);
    assert.deepEqual(del.mine.describeVnDelete("甲"), []);
});

test("漫卷刪到一半失敗：照實丟錯、記憶放回去，再刪一次刪得完", async () => {
    const p = phone(), vn = await p.tab();
    await summarized(vn, "甲"); seedAssets();
    const del = characterDelete(vn);
    del.memories.set("m1", { id: "m1", characterId: "甲", content: "一" });
    del.hooks.fail = true;
    await assert.rejects(del.run("甲", true), (error: Error) => error.name === "CharacterDeleteError" && /漫卷可能沒刪乾淨/.test(error.message));
    assert.equal(del.memories.size, 1);
    assert.ok(assetIds().includes("甲景"), "圖沒刪掉的素材清單留著");
    del.hooks.fail = false;
    await del.run("甲", true);
    assert.equal(del.memories.size, 0); assert.ok(!assetIds().includes("甲景"));
});

test("刪角色的勾選：沒有記憶但有漫卷也看得到，寫清楚會刪什麼", async () => {
    const view = mountFile("components/character/delete-memories-option.tsx", "DeleteMemoriesOption", {
        "@/lib/dwelling-character-delete": { describeDwellingDelete: async () => [] }, "@/lib/memory-storage": { getMemoryCount: async () => 0 },
        "@/lib/game-character-delete": { describeGameDelete: () => [] },
        "@/lib/cocreate-memory": { describeCoCreateDelete: () => [] }, "@/lib/vn-character-delete": { describeVnDelete: (id: string) => id === "甲" ? ["漫卷 2 章"] : [] },
    });
    const text = (id: string) => JSON.stringify(view.render({ characterId: id, checked: false, onChange() {} }).map(n => n.props.children).filter(c => typeof c !== "object" || Array.isArray(c)));
    assert.match(text("甲"), /漫卷 2 章/);
    assert.equal(view.render({ characterId: "乙", checked: false, onChange() {} }).length, 0);
});
