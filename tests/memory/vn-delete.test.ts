// 漫卷刪一章、刪整篇：章號和內容對得上、兩個分頁不會刪錯、刪到一半關掉不會又冒出來。
import { newChar } from "./helpers/memory-kit";
import { mountFile } from "./helpers/mount-file";
import test from "node:test";
import assert from "node:assert/strict";
import * as chapter from "../../lib/vn-chapter";
import * as health from "../../lib/storage-health";

newChar();
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise<void>(done => setImmediate(done)); };

/** 同一支手機：資料庫、localStorage、鎖大家共用；每個 tab() 是一個分頁，記憶體各自一份 */
function phone() {
    const data: Record<string, Map<string, Any>> = { sessions: new Map(), messages: new Map(), config: new Map() };
    const box = new Map<string, string>(), locks = new Set<string>(), windows = new Set<EventTarget>();
    const fault: { write?: (table: string) => boolean; read?: boolean; /** messages 讀出來之後先等一下再交出去 */ slow?: Promise<void> } = {};
    class Table {
        constructor(readonly name: string) {}
        async toArray() { if (fault.read) throw new Error("讀不到"); return [...data[this.name].values()].map(row => structuredClone(row)); }
        async bulkPut(rows: Any[]) { if (fault.write?.(this.name)) throw new Error("忙碌"); for (const row of rows) data[this.name].set(row.id ?? row.key, structuredClone(row)); }
        async put(row: Any) { await this.bulkPut([row]); }
        async bulkDelete(ids: string[]) { if (fault.write?.(this.name)) throw new Error("忙碌"); for (const id of ids) data[this.name].delete(id); }
        async clear() { data[this.name].clear(); }
        where(field: string) {
            const pick = (match: (value: string) => boolean) => ({ toArray: async () => { const rows = (await this.toArray()).filter(row => match(row[field])); if (field === "sessionId" && fault.slow) await fault.slow; return rows; } });
            return { equals: (value: string) => pick(v => v === value), anyOf: (values: string[]) => pick(v => values.includes(v)) };
        }
    }
    class Dexie {
        constructor(readonly name: string) {}
        version() { return { stores: (list: object) => { for (const name of Object.keys(list)) (this as Any)[name] = Object.assign(new Table(name)); } }; }
        async transaction(...args: Any[]) { return args.at(-1)(); }
        close() {}
    }
    const storageOf = (mine: () => EventTarget): Any => ({
        getItem: (key: string) => box.get(key) ?? null, key: (i: number) => [...box.keys()][i] ?? null, get length() { return box.size; },
        setItem: (key: string, value: string) => { box.set(key, value); for (const other of windows) if (other !== mine()) other.dispatchEvent(Object.assign(new Event("storage"), { key })); },
        removeItem: (key: string) => { box.delete(key); },
    });
    const navigator = { locks: { request: async (name: string, _: unknown, run: (lock: unknown) => Any) => { if (locks.has(name)) return run(null); locks.add(name); try { await run({}); } finally { locks.delete(name); } } } };
    async function tab() {
        const window: Any = new EventTarget(); windows.add(window); window.localStorage = storageOf(() => window);
        const globals = { window, navigator, document: undefined, console: { ...console, warn() {} } };
        const durable = mountFile("lib/durable-table.ts", "DurableTable", { "./storage-health": { ...health, reportStorageFailure() {}, reportStorageRecovered() {} } }, globals).out;
        const deleted = mountFile("lib/vn-deleted.ts", "readVnDeleted", { "./durable-table": durable }, globals).out;
        const runs = mountFile("lib/generation-runs.ts", "beginGenerationRun", {}, globals).out;
        const writing = mountFile("lib/vn-reply-tracker.ts", "beginVnReply", { "./generation-runs": runs }, globals).out;
        const vn: Any = mountFile("lib/vn-storage.ts", "loadVnSessions", { dexie: { default: Dexie }, "./durable-table": durable, "./vn-deleted": deleted, "./vn-chapter": chapter, "./llm-prompt-assembler": { formatChatTimestamp: () => "昨天" } }, globals).out;
        await vn.hydrateVnStorage(); await tick();
        return { vn, writing, runs, durable, close: () => windows.delete(window) };
    }
    return { tab, data, box, fault };
}
const say = async (vn: Any, id: string, index: number, text: string) => { await new Promise(done => setTimeout(done, 2)); const m = vn.pushVnMessage({ sessionId: id, role: "user", rawContent: text, chapterIndex: index }); vn.updateChapterStartMessageId(id, index, m.id); return m; };
/** 三章，前兩章歸檔、有總結；每章兩則 */
async function story(vn: Any, who = "a") {
    const s = vn.createOrGetVnSession(who);
    for (const n of [0, 1, 2]) {
        const ch = vn.startNewChapter(s.id, chapter.autoVnChapterTitle(n));
        for (const part of ["起", "落"]) await say(vn, s.id, ch.index, `${who}${n}${part}`);
        vn.updateChapterBeats(s.id, ch.index, [{ id: `${n}`, title: `節點${n}` }]);
        if (n < 2) { vn.archiveChapter(s.id, ch.index); vn.updateChapterSummary(s.id, ch.index, `第${n}段經過`); }
    }
    await tick(); return s.id as string;
}
const look = (vn: Any, who = "a") => { const s = vn.createOrGetVnSession(who); return s.chapters.map((c: Any) => [c.title, c.beats?.[0]?.title, ...vn.loadVnMessagesForChapter(s.id, c.index).map((m: Any) => m.rawContent)]); };
const third = ["第二章", "節點2", "a2起", "a2落"], first = ["第一章", "節點0", "a0起", "a0落"];
const remove = async (vn: Any, who: string, pick?: number) => { const id = pick === undefined ? undefined : vn.createOrGetVnSession(who).chapters[pick].id; const scope = await vn.readVnDeleteScope(who, id); const done = vn.deleteVnScope(scope); await tick(); return { scope, done }; };

test("刪中間的章：後面的章往前排，內容、節點、起訖、目前這章都還是自己的；重開也一樣", async () => {
    const p = phone(), { vn } = await p.tab(), sid = await story(vn);
    const { scope, done } = await remove(vn, "a", 1);
    assert.deepEqual([done, scope.position, scope.title, scope.chapters, scope.messages, scope.summarized], [true, 2, "第二章", 1, 2, true]);
    for (const now of [vn, (await p.tab()).vn]) {
        assert.deepEqual(look(now), [first, third]);
        const s = now.createOrGetVnSession("a"), own = (c: Any) => now.loadVnMessagesForChapter(sid, c.index).map((m: Any) => m.id);
        assert.equal(chapter.findVnChapter(s, s.activeChapterIndex)?.id, s.chapters[1].id);
        assert.equal(s.chapters[1].startMessageId, own(s.chapters[1])[0]); assert.equal(s.chapters[0].endMessageId, own(s.chapters[0])[1]);
        assert.equal(s.lastMessagePreview, "a2落");
    }
    assert.equal(p.data.messages.size, 4);
    vn.archiveChapter(sid, vn.createOrGetVnSession("a").activeChapterIndex);
    const next = vn.startNewChapter(sid, chapter.autoVnChapterTitle(2)); await say(vn, sid, next.index, "新的");
    assert.deepEqual(look(vn), [first, third, ["第三章", undefined, "新的"]]);
});

test("刪最後一章：目前這章換成前一章；再開新章是空的，不會接到刪掉的內容", async () => {
    const p = phone(), { vn } = await p.tab(), sid = await story(vn);
    await remove(vn, "a", 2);
    const s = vn.createOrGetVnSession("a"); assert.equal(s.activeChapterIndex, s.chapters[1].index); assert.equal(s.lastMessagePreview, "a1落");
    const next = vn.startNewChapter(sid, "第三章"); assert.deepEqual(vn.loadVnMessagesForChapter(sid, next.index), []);
    await remove(vn, "a", 0); await remove(vn, "a", 0); await remove(vn, "a", 0);
    assert.deepEqual([vn.createOrGetVnSession("a").chapters, vn.createOrGetVnSession("a").activeChapterIndex, p.data.messages.size], [[], -1, 0]);
});

test("刪整篇：會話、章節、訊息、語音、排版都清掉，別的角色和設定不動；再開是全新的", async () => {
    const p = phone(), { vn } = await p.tab(), sid = await story(vn); await story(vn, "b");
    vn.saveVnLayoutPrefs(sid, { dialogueY: 9 }); vn.updateVnMessageFrameAudio(vn.loadVnMessages(sid)[0].id, 0, { audioDataUrl: "data:x" }); vn.saveVnConfig("theme", "noir"); await tick();
    const { scope } = await remove(vn, "a"); assert.deepEqual([scope.chapters, scope.messages], [3, 6]);
    const again = (await p.tab()).vn;
    assert.deepEqual([...p.data.sessions.values()].map(s => s.characterId), ["b"]); assert.ok([...p.data.messages.values()].every(m => m.rawContent.startsWith("b"))); assert.equal(p.data.config.get("theme").value, "noir");
    assert.equal(look(again, "b").length, 3);
    const fresh = again.createOrGetVnSession("a"); assert.notEqual(fresh.id, sid); assert.deepEqual([fresh.chapters, fresh.layoutPrefs], [[], undefined]);
});

test("近況：刪掉的歸檔章不再帶；沒刪的照帶", async () => {
    const { vn } = await phone().tab(); await story(vn);
    const recent = () => vn.loadVnProjectionEntries("a").map((e: Any) => e.content.replace(/.*）/, ""));
    assert.deepEqual(recent(), ["第0段經過", "第1段經過"]);
    await remove(vn, "a", 0); assert.deepEqual(recent(), ["第1段經過"]);
    await remove(vn, "a"); assert.deepEqual(recent(), []);
});

test("視窗開著時內容變了（這裡或別的分頁加了一章）：不刪，重新讀到的才是新的數字", async () => {
    const p = phone(), one = await p.tab(), sid = await story(one.vn), two = await p.tab();
    const shown = await one.vn.readVnDeleteScope("a");
    two.vn.archiveChapter(sid, two.vn.createOrGetVnSession("a").activeChapterIndex); await say(two.vn, sid, two.vn.startNewChapter(sid, "第四章").index, "剛寫的"); await tick();
    const now = await one.vn.readVnDeleteScope("a"); assert.notEqual(now.stamp, shown.stamp); assert.deepEqual([now.chapters, now.messages], [4, 7]);
    assert.equal(one.vn.deleteVnScope(shown), false); await tick(); assert.equal(p.data.messages.size, 7);
    assert.equal(one.vn.deleteVnScope(now), true); await tick(); assert.equal(p.data.messages.size, 0);
});

test("別的分頁還開著舊的：晚到的回應、改字、排版、換場景都不會讓刪掉的又出現", async () => {
    for (const whole of [false, true]) {
        const p = phone(), one = await p.tab(), sid = await story(one.vn), two = await p.tab();
        let redraws = 0; two.vn.subscribeVnStorage(() => { redraws++; });
        const old = two.vn.createOrGetVnSession("a").chapters[1], line = two.vn.loadVnMessagesForChapter(sid, old.index), all = two.vn.loadVnMessages(sid);
        await remove(one.vn, "a", whole ? undefined : 1); assert.ok(redraws > 0); assert.equal(two.vn.isVnChapterGone(sid, old.index), true);
        await say(two.vn, sid, old.index, "晚到的"); two.vn.editVnMessage(line[0].id, "改過"); two.vn.restoreVnMessages(all); two.vn.saveVnLayoutPrefs(sid, { dialogueY: 3 }); two.vn.updateChapterSummary(sid, old.index, "晚到的總結"); await tick();
        const later = (await p.tab()).vn; assert.deepEqual(look(later), whole ? [] : [first, third]);
        assert.equal(p.data.messages.size, whole ? 0 : 4);
    }
});

test("兩邊同時刪不同的章：兩章都不見，剩下的對得上", async () => {
    const p = phone(), one = await p.tab(); await story(one.vn); const two = await p.tab();
    await remove(one.vn, "a", 0); assert.equal(two.vn.createOrGetVnSession("a").chapters.length, 2);
    await remove(two.vn, "a", 0);
    for (const vn of [one.vn, two.vn, (await p.tab()).vn]) assert.deepEqual(look(vn), [["第一章", ...third.slice(1)]]);
});

test("刪到一半關掉、資料庫寫不進去：重開後接著刪完，不會剩一半", async () => {
    for (const stuck of [["messages"], ["sessions"], ["sessions", "messages"]]) for (const pick of [1, undefined]) {
        const p = phone(), { vn, close } = await p.tab(); await story(vn);
        p.fault.write = name => stuck.includes(name); await remove(vn, "a", pick); close();
        p.fault.write = undefined; const later = (await p.tab()).vn; await tick();
        assert.deepEqual(look(later), pick === undefined ? [] : [first, third]); assert.equal(p.data.messages.size, pick === undefined ? 0 : 4);
    }
});

test("還原備份：以前刪過的，還原回來就在，不會又被刪", async () => {
    const p = phone(), one = await p.tab(); await story(one.vn);
    const backup = structuredClone(p.data);
    await remove(one.vn, "a"); await one.durable.ensureNoPendingWrites();
    assert.deepEqual([...p.box.keys()], []);
    for (const name of Object.keys(backup)) p.data[name] = backup[name];
    assert.equal(look((await p.tab()).vn).length, 3);
});

test("讀不到存檔就不給刪", async () => {
    const p = phone(), { vn } = await p.tab(); await story(vn); p.fault.read = true;
    await assert.rejects(vn.readVnDeleteScope("a")); assert.equal(p.data.messages.size, 6);
});

test("正在寫、正在整理總結：這個分頁和別的分頁都看得到；寫完就好", async () => {
    const p = phone(), one = await p.tab(), two = await p.tab();
    assert.equal(await two.writing.isVnWriting(["s"]), false);
    one.writing.beginVnReply("s:2"); const release = await one.writing.holdVnWriting("s");
    assert.deepEqual([await one.writing.isVnWriting(["s"]), await two.writing.isVnWriting(["s"]), await two.writing.isVnWriting(["別篇"])], [true, true, false]);
    one.writing.endVnReply("s:2"); release(); await tick(); assert.deepEqual([await one.writing.isVnWriting(["s"]), await two.writing.isVnWriting(["s"])], [false, false]);
    let done!: () => void; const work = one.runs.runGenerationOnce("vn-summary:s", () => new Promise<void>(end => { done = end; })); await tick();
    assert.equal(await two.writing.isVnWriting(["s"]), true); done(); await work; await tick(); assert.equal(await two.writing.isVnWriting(["s"]), false);
});

test("視窗：寫清楚是誰、哪一章、幾則；內容變了要再按一次；正在寫不能刪", async () => {
    const p = phone(), one = await p.tab(), sid = await story(one.vn); let closed = 0;
    const open = (chapterId?: string) => {
        const view = mountFile("components/vn/vn-delete-dialog.tsx", "VnDeleteDialog", { "@/components/ui/modal": { ConfirmDialog: "dialog" }, "@/lib/vn-storage": one.vn, "@/lib/vn-reply-tracker": one.writing });
        const draw = () => (view.render({ characterId: "a", characterName: "周遠", chapterId, onClose: () => { closed++; } }) as Any[]);
        return { box: () => draw().find(x => x.type === "dialog")?.props, text: () => draw().filter(x => x.type === "p").map(x => x.props.children).join(""), wait: async () => { draw(); await tick(20); } };
    };
    const single = open(one.vn.createOrGetVnSession("a").chapters[1].id); await single.wait();
    assert.match(single.text(), /周遠的漫卷，第 2 章共 2 則，刪掉後無法復原/); assert.match(single.text(), /要到記憶裡刪/);
    const whole = open(); await whole.wait(); assert.match(whole.text(), /周遠的漫卷，共 3 章共 6 則.*無法復原/);
    await say(one.vn, sid, 2, "又一則"); whole.box().onConfirm(); await whole.wait();
    assert.equal(p.data.messages.size, 7); assert.match(whole.text(), /3 章共 7 則/); assert.match(whole.text(), /再按一次/);
    one.writing.beginVnReply(`${sid}:2`); whole.box().onConfirm(); await whole.wait(); assert.match(whole.box().message, /寫完才能刪/); assert.equal(p.data.messages.size, 7); one.writing.endVnReply(`${sid}:2`);
    single.box().onConfirm(); single.box().onConfirm(); await single.wait(); assert.deepEqual([closed, p.data.messages.size], [1, 5]);
});

test("刪除視窗開著時，別的分頁改了內文、總結或節拍：舊的確認不刪，要看過新的再按", async () => {
    for (const change of ["內文", "總結", "節拍"]) for (const whole of [false, true]) {
        const p = phone(), a = (await p.tab()).vn, sid = await story(a), b = (await p.tab()).vn;
        const id = whole ? undefined : a.createOrGetVnSession("a").chapters[2].id, seen = await a.readVnDeleteScope("a", id);
        if (change === "內文") b.editVnMessage(b.loadVnMessagesForChapter(sid, 2)[0].id, "改口了");
        if (change === "總結") { b.archiveChapter(sid, 2); b.updateChapterSummary(sid, 2, "剛整理好"); }
        if (change === "節拍") b.updateChapterBeats(sid, 2, [{ id: "n", title: "新轉折" }]);
        await tick();
        const now = await a.readVnDeleteScope("a", id);
        assert.equal(a.deleteVnScope(seen), false, change);
        assert.equal(a.deleteVnScope(now), true, change);
    }
});

test("舊分頁沒看過後來開了又刪的章：再開新章不重用編號，寫的字重開還在", async () => {
    const p = phone(), a = (await p.tab()).vn, sid = await story(a), b = (await p.tab()).vn;
    a.archiveChapter(sid, 2); const extra = a.startNewChapter(sid, "第四章"); await tick();
    await remove(a, "a", 3);
    const made = b.startNewChapter(sid, "第四章"); assert.ok(made.index > extra.index);
    await say(b, sid, made.index, "我回來了"); await tick();
    assert.deepEqual((await p.tab()).vn.loadVnMessagesForChapter(sid, made.index).map((m: Any) => m.rawContent), ["我回來了"]);
});

test("讀刪除範圍讀得慢：這段時間新寫的、改過的、刪掉的，都不會被剛讀到的舊資料蓋掉", async () => {
    const p = phone(), { vn } = await p.tab(), sid = await story(vn), [head, tail] = vn.loadVnMessagesForChapter(sid, 2);
    let go = () => {}; p.fault.slow = new Promise(done => { go = done; });
    const reading = vn.readVnDeleteScope("a"); await tick();
    await say(vn, sid, 2, "後補"); vn.editVnMessage(head.id, "改過"); vn.deleteVnMessage(tail.id); await tick();
    go(); p.fault.slow = undefined;
    assert.equal((await reading).messages, 6);
    assert.deepEqual(vn.loadVnMessagesForChapter(sid, 2).map((m: Any) => m.rawContent), ["改過", "後補"]);
    vn.editVnMessage(head.id, "再改"); await tick();
    assert.deepEqual((await p.tab()).vn.loadVnMessagesForChapter(sid, 2).map((m: Any) => m.rawContent), ["再改", "後補"]);
});

test("空間滿了記不下刪除：別的分頁後來刪的照樣看得到；有空間後兩邊刪的都留著", () => {
    const box = new Map<string, string>(); let full = true;
    const localStorage = { getItem: (key: string) => box.get(key) ?? null, setItem: (key: string, value: string) => { if (full) throw new Error("滿了"); box.set(key, value); } };
    const page = () => mountFile("lib/vn-deleted.ts", "readVnDeleted", { "./durable-table": { RESCUE_PREFIX: "r:" } }, { window: { localStorage } }).out as Any;
    const a = page(), b = page();
    a.markVnDeleted(["甲"], []); full = false; b.markVnDeleted(["乙"], [{ id: "c", sessionId: "丁", index: 1 }]);
    assert.deepEqual(a.readVnDeleted().sessions.sort(), ["乙", "甲"].sort());
    assert.equal(a.readVnDeleted(), a.readVnDeleted(), "沒變就是同一個物件");
    a.markVnDeleted(["丙"], []);
    assert.deepEqual([b.readVnDeleted().sessions.sort(), b.readVnDeleted().chapters.length], [["甲", "乙", "丙"].sort(), 1]);
});
