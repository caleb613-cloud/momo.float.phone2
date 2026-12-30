// 「重複的記憶」：已經存著的同一件事找得出來、她按了才併、併完可以復原到一字不差；對不上的不列；找和併都不打 API
import { newChar, put, setModel, calls } from "./helpers/memory-kit";
import { idbFaults } from "./helpers/fake-idb";
import test from "node:test";
import assert from "node:assert/strict";
import { saveUserIdentities, loadBindingConfig, saveBindingConfig } from "../../lib/settings-storage";
import { deleteMemoryEntry, loadMemoryEntriesByType, patchMemoryEntry } from "../../lib/memory-storage";
import { isSameMemory, planDuplicateMerge } from "../../lib/memory-duplicates";
import { duplicateContext, loadDuplicateGroups, markNotSame, mergeDuplicates, undoDuplicateMerge, unmarkNotSame, type DuplicateMergeResult } from "../../lib/memory-duplicates-runner";
import { loadTextMergeRecords, textMergeBackupKey } from "../../lib/memory-text-dedupe";
import { undoTextMerge } from "../../lib/memory-text-merge-runner";
import { kvGet } from "../../lib/kv-db";
import type { MemoryEntry } from "../../lib/memory-types";

const DAY = 86_400_000;
const soon = new Date(Date.now() + 8 * 3_600_000 + 6 * DAY).toISOString().slice(5, 10).split("-").map(Number).join("/");
const at = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY).toISOString();
const PLAN = `林澄${soon}要來找我，我們說好一起去河堤看煙火`;
const TOLD = [PLAN, `${soon}林澄會來找我一起看煙火，她要帶熱可可`, `我很期待${soon}林澄來找我`, `林澄說${soon}會來找我，看完煙火她想吃關東煮`];

function setup() {
    saveUserIdentities([{ id: "u1", name: "林澄", gender: "女", bio: "" } as never]);
    const bindings = loadBindingConfig();
    saveBindingConfig({ ...bindings, globalDefaults: { ...bindings.globalDefaults, userIdentityId: "u1" } });
    const { id } = newChar({ name: "周遠" });
    setModel(() => { throw new Error("不該打 API"); });
    const add = (name: string, content: string, over: Partial<MemoryEntry> = {}) => put(id, `${id}_${name}`, content, { createdAt: at(4), ...over });
    const all = async () => (await loadMemoryEntriesByType(id, "long_term")).sort((a, b) => a.id < b.id ? -1 : 1);
    const seed = () => Promise.all(TOLD.map((content, i) => add(`p${i}`, content, {
        createdAt: at(4 - i), updatedAt: at(4 - i), category: i === 2 ? "emotion" : "promise", tags: [`標籤${i}`], importance: 0.25 + i / 10, embedding: [1, i, 0.5],
        metadata: { timeSpan: `${at(4 - i)} ~ ${at(4 - i)}`, eventAt: at(4 - i), sourceMessageIds: [`msg${i}`], ...(i ? { room: "hopes", hopeState: "active" } : {}) },
    })));
    return { id, add, all, seed, groups: () => loadDuplicateGroups(id) };
}
const texts = (entries: MemoryEntry[]) => entries.map(entry => entry.content);
const doneOf = (result: DuplicateMergeResult) => { assert.equal(result.status, "ok"); return (result as Extract<DuplicateMergeResult, { status: "ok" }>).done; };
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test("四種說法講同一件事：找得出來，預覽跟併完一樣，復原後四條整條一模一樣；全程不打 API", async () => {
    const x = setup();
    await x.seed();
    await x.add("other", "林澄不喜歡吃香菜");
    const before = plain(await x.all());
    const [group, ...more] = await x.groups();
    assert.equal(more.length, 0);
    assert.deepEqual(texts(group), TOLD);
    const plan = planDuplicateMerge(group, duplicateContext(x.id))!;
    assert.equal(plan.content, `${PLAN}\n補充：她要帶熱可可\n補充：林澄說${soon}會來找我，看完煙火她想吃關東煮`);
    const result = await mergeDuplicates(x.id, group);
    assert.equal(result.status, "ok");
    const after = await x.all();
    assert.deepEqual(texts(after).sort(), [plan.content, "林澄不喜歡吃香菜"].sort());
    const kept = after.find(entry => entry.id === plan.kept.id)!;
    assert.deepEqual((kept.metadata!.sourceMessageIds as string[]).sort(), ["msg0", "msg1", "msg2", "msg3"], "收回訊息時還跟得到");
    assert.equal(loadTextMergeRecords(x.id).length, 3, "合併紀錄裡看得到");
    assert.equal((await x.groups()).length, 0);
    assert.equal(await undoDuplicateMerge(x.id, doneOf(result)), "ok");
    assert.deepEqual(plain(await x.all()), before);
    assert.equal(loadTextMergeRecords(x.id).length, 0);
    assert.equal((await x.groups())[0].length, 4, "復原後照樣列著");
    assert.equal(calls.length, 0);
});

test("在合併紀錄裡一筆一筆分開，先分哪筆都逐字還原；一字不差的三條也各有一份留底", async () => {
    for (const order of [[0, 1, 2], [2, 1, 0], [1, 2, 0]]) {
        const x = setup();
        await x.seed();
        const before = await x.all();
        await mergeDuplicates(x.id, (await x.groups())[0]);
        const records = loadTextMergeRecords(x.id);
        for (const i of order) assert.equal((await undoTextMerge(x.id, records[i].id)).success, true);
        assert.deepEqual(texts(await x.all()), texts(before), String(order));
    }
    const x = setup();
    for (const name of ["a", "b", "c"]) await x.add(name, "林澄養了一隻叫豆花的貓", { category: "daily" });
    const [group] = await x.groups();
    const result = await mergeDuplicates(x.id, group);
    assert.deepEqual(texts(await x.all()), ["林澄養了一隻叫豆花的貓"]);
    assert.equal(loadTextMergeRecords(x.id).length, 3 - 1);
    await undoDuplicateMerge(x.id, doneOf(result));
    assert.deepEqual(plain(await x.all()), plain([...group].sort((a, b) => a.id < b.id ? -1 : 1)), "沒有其他欄位的舊記憶也整條一樣");
    assert.equal((await mergeDuplicates(x.id, group)).status, "ok", "復原後同一個畫面再按一次還併得起來");
});

test("取消一條：那條不動，之後也不再跟留下的那條列在一起；復原後又列回來", async () => {
    const x = setup();
    await x.seed();
    const [group] = await x.groups();
    const result = await mergeDuplicates(x.id, group.slice(0, 3), group.slice(3));
    assert.equal(result.status, "ok");
    assert.ok(texts(await x.all()).includes(TOLD[3]));
    assert.equal((await x.all()).length, 2);
    assert.equal((await x.groups()).length, 0);
    await undoDuplicateMerge(x.id, doneOf(result));
    assert.equal((await x.groups())[0].length, 4);
});

test("標「不是同一件」：不再列，記憶一條都沒動；反悔就列回來", async () => {
    const x = setup();
    await x.seed();
    const before = plain(await x.all());
    const pairs = await markNotSame(x.id, (await x.groups())[0].map(entry => entry.id));
    assert.equal(pairs.length, 6);
    assert.equal((await x.groups()).length, 0);
    assert.deepEqual(plain(await x.all()), before);
    await unmarkNotSame(x.id, pairs);
    assert.equal((await x.groups()).length, 1);
});

test("留底寫不進去、記憶寫不進去：一條都沒動，也不留下假的紀錄", async () => {
    for (const broken of ["backup", "put", "delete"]) {
        const x = setup();
        await x.seed();
        const before = plain(await x.all()), [group] = await x.groups(), kept = kvGet(textMergeBackupKey(x.id));
        if (broken === "backup") idbFaults.kv = key => { if (key.startsWith("float_memory_text_merge_v1_")) throw new Error("滿了"); };
        else idbFaults.op = kind => { if (kind === broken) throw new Error("滿了"); };
        const result = await mergeDuplicates(x.id, group);
        idbFaults.kv = undefined; idbFaults.op = undefined;
        assert.equal(result.status, "failed", broken);
        assert.deepEqual(plain(await x.all()), before, broken);
        assert.equal(kvGet(textMergeBackupKey(x.id)), kept, broken);
        assert.equal((await mergeDuplicates(x.id, group)).status, "ok", "之後再按還併得起來");
    }
});

test("復原寫不進去：併完的樣子還在，紀錄也在，再按一次照樣還原", async () => {
    const x = setup();
    await x.seed();
    const before = plain(await x.all()), result = await mergeDuplicates(x.id, (await x.groups())[0]);
    const merged = plain(await x.all());
    idbFaults.op = kind => { if (kind === "put") throw new Error("滿了"); };
    await assert.rejects(undoDuplicateMerge(x.id, doneOf(result)));
    idbFaults.op = undefined;
    assert.deepEqual(plain(await x.all()), merged);
    assert.equal(await undoDuplicateMerge(x.id, doneOf(result)), "ok");
    assert.deepEqual(plain(await x.all()), before);
});

test("另一個分頁先改過、刪掉、併過：這邊整組不動；同時按兩下只併一次", async () => {
    const x = setup();
    await x.seed();
    const [group] = await x.groups();
    await patchMemoryEntry(group[1].id, entry => ({ ...entry, content: "她剛改過" }));
    const edited = plain(await x.all());
    assert.equal((await mergeDuplicates(x.id, group)).status, "changed");
    assert.deepEqual(plain(await x.all()), edited);
    assert.equal(loadTextMergeRecords(x.id).length, 0);

    const y = setup();
    await y.seed();
    const [shown] = await y.groups();
    await deleteMemoryEntry(shown[2].id);
    assert.equal((await mergeDuplicates(y.id, shown)).status, "changed");
    assert.equal((await y.all()).length, 3);

    const z = setup();
    await z.seed();
    const before = plain(await z.all()), [same] = await z.groups();
    const twice = await Promise.all([mergeDuplicates(z.id, same), mergeDuplicates(z.id, same)]);
    assert.deepEqual(twice.map(result => result.status).sort(), ["busy", "ok"]);
    assert.equal((await mergeDuplicates(z.id, same)).status, "changed", "舊畫面再按一次");
    assert.equal((await z.all()).length, 1);
    const done = doneOf(twice.find(result => result.status === "ok")!);
    await undoDuplicateMerge(z.id, done);
    assert.equal(await undoDuplicateMerge(z.id, done), "ok", "另一邊也按了復原：不會多出來");
    assert.deepEqual(plain(await z.all()), before);
});

test("真的有跨分頁的鎖時：另一個分頁正在整理就先不併", async () => {
    const x = setup();
    await x.seed();
    const [group] = await x.groups();
    const old = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks: { request: async (_n: string, _o: unknown, run: (lock: null) => unknown) => run(null) } } });
    try { assert.equal((await mergeDuplicates(x.id, group)).status, "busy"); } finally { if (old) Object.defineProperty(globalThis, "navigator", old); else delete (globalThis as { navigator?: unknown }).navigator; }
    assert.equal((await x.all()).length, 4);
});

test("日期、人、金額、否定、取消、誰對誰、換了東西、隔幾天又一次：向量再像也不列", () => {
    const x = setup(), context = duplicateContext(x.id);
    const entry = (id: string, content: string, over: Partial<MemoryEntry> = {}) => ({ id, characterId: x.id, sourceApp: "chat", type: "long_term", content, importance: 0.5, createdAt: at(2), updatedAt: at(2), embedding: [1, 1], ...over }) as MemoryEntry;
    const pairs: Array<[string, string]> = [
        ["3/8林澄來找我看煙火", "3/9林澄來找我看煙火"], ["林澄和小晴去看煙火", "林澄和許和去看煙火"], ["晚餐林澄付了300元", "晚餐林澄付了500元"],
        ["林澄會來看煙火", "林澄不會來看煙火"], ["林澄要來看煙火", "林澄取消來看煙火"], ["林澄喜歡下雨天", "林澄討厭下雨天"], ["林澄送我一條圍巾", "我送林澄一條圍巾"],
        ["林澄想吃河堤旁邊那家拉麵", "林澄想吃河堤旁邊那家壽司"], ["林澄帶紅色的傘來找我", "林澄帶藍色的傘來找我"], ["林澄借我一本推理小說", "林澄還我一本推理小說"], ["我陪林澄去河堤散步", "我陪林澄去書店散步"],
    ];
    for (const [a, b] of pairs) assert.equal(isSameMemory(entry("a", a), entry("b", b), context), false, `${a}／${b}`);
    const same = "林澄陪我走回家，路上笑得很開心";
    assert.equal(isSameMemory(entry("a", same), entry("b", same), context), true);
    assert.equal(isSameMemory(entry("a", same, { createdAt: at(9) }), entry("b", same), context), false, "隔一週又一次");
    for (const metadata of [{ boxId: "box" }, { origin: "box" }, { fiction: true }, { past: { at: "" } }, { digestedInto: "d" }, { origin: "digest" }, { corrections: [{ at: "", text: "" }] }, { room: "hopes", hopeState: "fulfilled" }])
        assert.equal(isSameMemory(entry("a", same), entry("b", same, { metadata }), context), false, JSON.stringify(metadata));
});

test("她寫的只當留下的那條，字不動：要補字的不列；兩條都是她寫的不列。貼著便利貼的留著", async () => {
    const x = setup();
    await x.add("auto", "林澄養了一隻叫豆花的貓", { category: "daily", createdAt: at(4) });
    await x.add("hers", "林澄養了一隻叫豆花的貓。", { category: "daily", createdAt: at(3), metadata: { origin: "user_manual" } });
    const [group] = await x.groups();
    const plan = planDuplicateMerge(group, duplicateContext(x.id))!;
    assert.deepEqual([plan.kept.id, plan.content], [`${x.id}_hers`, "林澄養了一隻叫豆花的貓。"]);

    const y = setup();
    await y.add("hers", PLAN, { category: "promise", metadata: { origin: "user_edited", editedByUser: true } });
    await y.add("auto", TOLD[1], { category: "promise" });
    assert.equal((await y.groups()).length, 0);

    const z = setup();
    for (const name of ["a", "b"]) await z.add(name, "林澄養了一隻叫豆花的貓", { category: "daily", metadata: { origin: "user_manual" } });
    assert.equal((await z.groups()).length, 0);

    const p = setup();
    await p.add("early", PLAN, { category: "promise", createdAt: at(4) });
    await p.add("pinned", TOLD[1], { category: "promise", createdAt: at(2), metadata: { pinnedUntil: at(-5) } });
    assert.equal(planDuplicateMerge((await p.groups())[0], duplicateContext(p.id))!.kept.id, `${p.id}_pinned`);
});

test("讀不到記憶要丟錯，不能說沒有重複", async () => {
    const x = setup();
    await x.seed();
    idbFaults.open = () => true;
    try { await assert.rejects(x.groups()); } finally { idbFaults.open = undefined; }
});
