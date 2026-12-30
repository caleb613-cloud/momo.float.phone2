// 漫卷：確認刪除時別頁又改了內容要再問；舊分頁不重用刪掉的章；刪除紀錄存不進去也不蓋掉別頁的。
import "./helpers/env";
import { mountFile } from "./helpers/mount-file";
import test from "node:test";
import assert from "node:assert/strict";
import * as chapter from "../../lib/vn-chapter";
import * as durable from "../../lib/durable-table";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const settle = async () => { assert.equal(await durable.waitForWrites(), 0); };

/** 記在記憶體裡的 Dexie 替身：同一份 box 就是同一個資料庫 */
function table(rows: Map<string, Any>) {
    const wait = () => new Promise(done => setTimeout(done, 0)), copy = (value: Any) => structuredClone(value);
    const pick = (match: (row: Any) => boolean) => ({ toArray: async () => { await wait(); return [...rows.values()].filter(match).map(copy); } });
    const put = async (row: Any) => { await wait(); rows.set(row.id, copy(row)); };
    return {
        toArray: () => pick(() => true).toArray(), count: async () => rows.size, get: async (id: string) => copy(rows.get(id)), put,
        bulkPut: async (list: Any[]) => { for (const row of list) await put(row); },
        bulkDelete: async (ids: string[]) => { await wait(); for (const id of ids) rows.delete(id); },
        where: (key: string) => ({ equals: (value: Any) => pick(row => row[key] === value), anyOf: (values: Any[]) => pick(row => values.includes(row[key])) }),
    };
}

/** 同一支手機的幾個分頁：資料庫和 localStorage 共用 */
function phone() {
    const box = new Map<string, string>(), stored: Record<string, Map<string, Any>> = {}, state = { full: false };
    const localStorage = {
        getItem: (key: string) => box.get(key) ?? null, key: (i: number) => [...box.keys()][i] ?? null, get length() { return box.size; },
        setItem: (key: string, value: string) => { if (state.full) throw new Error("滿了"); box.set(key, value); }, removeItem: (key: string) => { box.delete(key); },
    };
    const log = (): Any => mountFile("lib/vn-deleted.ts", "readVnDeleted", { "./durable-table": durable }, { window: { localStorage } }).out;
    let turn: Promise<unknown> = Promise.resolve();
    async function tab() {
        const window: Any = new EventTarget(); window.localStorage = localStorage;
        let db: Any;
        class Local {
            constructor(readonly name: string) { db = this; }
            version() { return { stores: (names: object) => { for (const key of Object.keys(names)) (this as Any)[key] ??= table(stored[key] ??= new Map()); } }; }
            async open() { return this; }
            close() {}
            // 一次一筆交易，跟真的一樣排隊
            transaction(_mode: string, _table: unknown, run: () => Promise<unknown>) { const next = turn.then(run); turn = next.catch(() => {}); return next; }
        }
        const deleted = mountFile("lib/vn-deleted.ts", "readVnDeleted", { "./durable-table": durable }, { window }).out;
        const vn: Any = mountFile("lib/vn-storage.ts", "loadVnSessions", { dexie: { default: Local }, "./durable-table": durable, "./vn-deleted": deleted, "./vn-chapter": chapter, "./llm-prompt-assembler": { formatChatTimestamp: () => "昨天" } }, { window }).out;
        for (let i = 0; i < 200 && !vn.isVnHydrated(); i++) await new Promise(done => setTimeout(done, 3));
        assert.ok(vn.isVnHydrated());
        return { vn, db };
    }
    return { tab, log, state };
}

async function opened() {
    const p = phone(), { vn, db } = await p.tab();
    const id = vn.createOrGetVnSession("甲").id as string, first = vn.startNewChapter(id, "第一章");
    const message = vn.pushVnMessage({ sessionId: id, role: "user", rawContent: "我去", chapterIndex: 0 });
    await settle();
    return { p, vn, db, id, first, message, other: (await p.tab()).vn };
}

test("NZ01～04、07 確認刪除時別頁改了字、語音、總結、節點：這次不刪，照新的再問；沒變就照刪", async () => {
    const edits: Array<[string, (s: Awaited<ReturnType<typeof opened>>) => void]> = [
        ["改字", s => s.other.editVnMessage(s.message.id, "我不要去")],
        ["語音", s => s.other.updateVnMessageFrameAudio(s.message.id, 0, { synthesizedFromText: "我去", audioDataUrl: "data:audio/wav;base64,YQ==", updatedAt: "2026-01-01T00:00:00.000Z" })],
        ["總結", s => { s.other.archiveChapter(s.id, 0); s.other.updateChapterSummary(s.id, 0, "去了海邊"); }],
        ["節點", s => s.other.updateChapterBeats(s.id, 0, [{ id: "n", title: "新轉折" }])],
    ];
    for (const [what, edit] of edits) for (const whole of [false, true]) {
        const s = await opened(), pick = whole ? undefined : s.first.id;
        const shown = await s.vn.readVnDeleteScope("甲", pick);
        edit(s); await settle();
        const now = await s.vn.readVnDeleteScope("甲", pick);
        assert.notEqual(now.stamp, shown.stamp, what);
        assert.equal(s.vn.deleteVnScope(shown), false, what);
        // 再讀一次沒有別的變動：按第二次就刪
        assert.equal((await s.vn.readVnDeleteScope("甲", pick)).stamp, now.stamp, what);
        assert.equal(s.vn.deleteVnScope(now), true, what);
        await settle();
        assert.equal(await s.db.messages.count(), 0, what);
    }
});

test("NZ05、06 別頁開了第二章又刪掉，這頁沒看過：開新章不用那個編號，寫的字重開還在", async () => {
    const { p, vn, other, id } = await opened();
    const second = vn.startNewChapter(id, "第二章"); await settle();
    assert.equal(vn.deleteVnScope(await vn.readVnDeleteScope("甲", second.id)), true); await settle();
    const added = other.startNewChapter(id, "第二章");
    assert.equal(added.index, second.index + 1);
    other.pushVnMessage({ sessionId: id, role: "user", rawContent: "我回來了", chapterIndex: added.index }); await settle();
    const again = (await p.tab()).vn;
    assert.deepEqual(again.loadVnMessagesForChapter(id, added.index).map((m: Any) => m.rawContent), ["我回來了"]);
    assert.deepEqual(again.createOrGetVnSession("甲").chapters.map((c: Any) => c.index), [0, added.index]);
});

test("NZ08 讀刪除範圍的期間這頁又寫了、改了、刪了：以這頁的為準，之後再改也存得對", async () => {
    const { vn, db, id, message } = await opened();
    const gone = vn.pushVnMessage({ sessionId: id, role: "user", rawContent: "刪我", chapterIndex: 0 }); await settle();
    let began!: () => void, finish!: () => void;
    const started = new Promise<void>(done => { began = done; }), held = new Promise<void>(done => { finish = done; });
    const where = db.messages.where.bind(db.messages);
    db.messages.where = (key: string) => {
        const clause = where(key), anyOf = clause.anyOf.bind(clause);
        clause.anyOf = (ids: string[]) => { const rows = anyOf(ids), all = rows.toArray.bind(rows); rows.toArray = async () => { const got = await all(); began(); await held; return got; }; return rows; };
        return clause;
    };
    const reading = vn.readVnDeleteScope("甲");
    await started;
    vn.pushVnMessage({ sessionId: id, role: "user", rawContent: "後補", chapterIndex: 0 });
    vn.editVnMessage(message.id, "改過");
    vn.deleteVnMessage(gone.id);
    await settle();
    finish();
    const scope = await reading;
    db.messages.where = where;
    assert.deepEqual(vn.loadVnMessages(id).map((m: Any) => m.rawContent), ["改過", "後補"]);
    assert.equal(scope.messages, 2);
    vn.editVnMessage(message.id, "我去"); await settle();
    assert.equal((await db.messages.get(message.id)).rawContent, "我去");
});

test("NZ09、10 存不進刪除紀錄一次之後，還看得到別頁刪的，恢復後也不蓋掉", () => {
    const p = phone(), a = p.log(), b = p.log();
    p.state.full = true; a.markVnDeleted(["1"], []);
    assert.deepEqual(a.readVnDeleted().sessions, ["1"]);
    assert.equal(a.readVnDeleted(), a.readVnDeleted());
    p.state.full = false; b.markVnDeleted(["2"], []);
    assert.deepEqual([...a.readVnDeleted().sessions].sort(), ["1", "2"]);
    a.markVnDeleted(["3"], []);
    assert.deepEqual([...b.readVnDeleted().sessions].sort(), ["1", "2", "3"]);
});
