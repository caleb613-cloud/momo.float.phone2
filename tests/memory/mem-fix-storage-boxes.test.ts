// 記憶存讀、刪除復原、事件盒、合併、搬家、解析：每條修正和「原本正常的照舊」
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import { idbFaults } from "./helpers/fake-idb";
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../../lib/memory-storage";
import * as undo from "../../lib/memory-delete-backup";
import { cleanupDeletedCharacter } from "../../lib/character-delete";
import { coreOrder, saveIfUnchanged } from "../../lib/memory-patch";
import { boxTimeSpan, expandRecalledBoxes, isStaleBox, recallPool } from "../../lib/memory-boxes";
import { integrateBox } from "../../lib/memory-box-runner";
import { loadUnboxRecords, runUnbox } from "../../lib/memory-unbox";
import { restoreLastUnbox, unboxBoxes } from "../../lib/memory-unbox-runner";
import { withMemoryDate } from "../../lib/memory-date-edit";
import { buildTextMergeRecord, loadTextMergeRecords, planTextMergeUndo, saveTextMergeRecords } from "../../lib/memory-text-dedupe";
import { undoTextMerge } from "../../lib/memory-text-merge-runner";
import { chunkImportText, cleanImportText, parseImportItems } from "../../lib/memory-import";
import { removeMemoryImport, startMemoryImport } from "../../lib/memory-import-runner";
import { extractJson, parseCognitionBlocks, parseSummaryItems, rankLongTermMemories, splitLongItems } from "../../lib/memory-scoring";
import { consolidateRooms } from "../../lib/memory-consolidation";
import { parseCalibrationResult } from "../../lib/memory-calibration";
import { markCharacterDeleted } from "../../lib/gone";
import { saveCharacters } from "../../lib/character-storage";
import type { MemoryEntry } from "../../lib/memory-types";

const deps = { remove: db.deleteMemoryEntry, removeAll: db.deleteMemoryEntries, save: db.saveMemoryEntry };
const fresh = () => newChar({}, { vectorRecallEnabled: false }).id;
const texts = async (id: string) => (await db.loadMemoryEntries(id)).map(entry => entry.content);
async function closed(run: () => Promise<unknown>) {
    idbFaults.open = () => true;
    try { await run(); return "ok"; } catch { return "error"; } finally { delete idbFaults.open; }
}
async function noDelete(run: () => Promise<unknown>) {
    idbFaults.op = op => { if (op === "delete") throw new Error("刪除中止"); };
    try { await assert.rejects(run); } finally { delete idbFaults.op; }
}

/** 三條記憶收成一盒、整合過 */
async function boxed(over: Record<string, unknown> = {}) {
    const id = fresh();
    const boxId = `${id}box`;
    const members: MemoryEntry[] = [];
    for (const name of ["甲", "乙", "丙"]) members.push(await put(id, `${id}${name}`, `${name}的事`, { metadata: { boxId } }));
    const ids = members.map(entry => entry.id);
    const box = await put(id, boxId, "甲乙丙的經過", { metadata: { origin: "box", memberIds: ids, integratedIds: ids, integratedMembers: 3, integratedCount: 1, integratedAt: members[0].createdAt, ...over } });
    const pool = async () => recallPool(await db.loadMemoryEntries(id)).map(entry => entry.content).sort();
    return { id, boxId, box, members, pool };
}

test("完整的盒照樣想得起來、分數不變；拆盒再復原也一樣", async () => {
    const { id, boxId, box, members, pool } = await boxed();
    assert.deepEqual(await pool(), [box.content]);
    const rank = async () => rankLongTermMemories(recallPool(await db.loadMemoryEntries(id)), { query: "甲乙丙的經過", limit: 5, tokenBudget: 999, estimateTokens: (s: string) => s.length, now: Date.parse(box.createdAt), rng: () => 1 } as never).map(entry => entry.id);
    const before = await rank();
    assert.deepEqual(before, [boxId]);
    await unboxBoxes(id, [boxId]);
    assert.equal((await db.loadMemoryEntries(id)).some(entry => entry.metadata?.boxId), false);
    assert.equal((await restoreLastUnbox(id)).success, true);
    assert.deepEqual(await rank(), before);
    const all = await db.loadMemoryEntries(id);
    assert.deepEqual(all.find(entry => entry.id === boxId)?.metadata?.integratedIds, members.map(entry => entry.id));
    assert.equal(all.filter(entry => entry.metadata?.boxId === boxId).length, 3);
});

test("拆盒後刪掉幾條再復原：舊經過不出來，剩下的各自想起；全刪就什麼都沒有", async () => {
    for (const legacy of [false, true]) {
        // 早期的盒沒記整合了哪幾條
        const { id, boxId, members, pool } = await boxed(legacy ? { integratedIds: undefined, integratedMembers: 2 } : {});
        await unboxBoxes(id, [boxId]);
        await db.deleteMemoryEntry(members[0].id);
        await restoreLastUnbox(id);
        assert.deepEqual(await pool(), ["乙的事", "丙的事"].sort());
        await unboxBoxes(id, [boxId]);
        await db.deleteMemoryEntries(members.map(entry => entry.id));
        await restoreLastUnbox(id);
        assert.deepEqual(await pool(), []);
    }
});

test("更新前就復原壞的盒：判斷時擋掉，存著的資料一個字都不改；她親手寫的經過照她的", async () => {
    const { id, members, box, pool } = await boxed();
    const kept = members.slice(1).map(entry => entry.id);
    await db.deleteMemoryEntry(members[0].id);
    await db.saveMemoryEntry({ ...box, metadata: { ...box.metadata, memberIds: kept, integratedIds: kept } });
    const stored = JSON.stringify(await db.loadMemoryEntries(id));
    assert.deepEqual(await pool(), ["乙的事", "丙的事"].sort());
    assert.equal(JSON.stringify(await db.loadMemoryEntries(id)), stored);
    const edited = { ...box, metadata: { ...box.metadata, integratedIds: kept, contentEditedAt: new Date().toISOString() } };
    assert.equal(isStaleBox(edited, new Map(members.map(entry => [entry.id, entry]))), false);
});

test("拆盒寫不進去：盒和記憶都不動、不留假的復原；等備份時刪掉的不復活、改過的照改的", async () => {
    const { id, boxId, members } = await boxed();
    await noDelete(() => unboxBoxes(id, [boxId]));
    const all = await db.loadMemoryEntries(id);
    assert.deepEqual([all.length, all.filter(entry => entry.metadata?.boxId === boxId).length, loadUnboxRecords(id).length], [4, 3, 0]);
    assert.equal(await closed(() => unboxBoxes(id, [boxId])), "error");
    const result = await runUnbox([boxId], {
        load: () => db.loadMemoryEntries(id), save: db.saveMemoryEntry, remove: db.deleteMemoryEntries, batch: db.saveMemoryBatch,
        backup: async () => {
            await db.deleteMemoryEntry(members[0].id);
            await db.saveMemoryEntry({ ...members[1], content: "乙的新說法" });
        },
    });
    assert.deepEqual(result, { boxes: 1, members: 2 });
    assert.deepEqual((await texts(id)).sort(), ["乙的新說法", "丙的事"].sort());
});

test("整合途中改了日期就作廢；沒改的照常寫回", async () => {
    const { id, boxId, members } = await boxed();
    setModel(async () => { await db.saveMemoryEntry(withMemoryDate(members[0], "2024-03-01", "Asia/Taipei", new Date().toISOString())); return "過期的經過"; });
    assert.equal((await integrateBox(id, "阿澈", boxId)).success, false);
    setModel(() => "新的經過");
    assert.equal((await integrateBox(id, "阿澈", boxId)).success, true);
    assert.equal(calls.length, 1);
    assert.ok((await texts(id)).includes("新的經過"));
    assert.match(boxTimeSpan([withMemoryDate(members[0], "2024-03-01", "Asia/Taipei", "")]), /2024-03-01/);
});

test("成員編號重複只展開一次", async () => {
    const { box, members } = await boxed();
    const twice = { ...box, metadata: { ...box.metadata, memberIds: [members[0].id, members[0].id, members[1].id] } };
    assert.deepEqual(expandRecalledBoxes([twice], [twice, ...members], null, 999, s => s.length).map(entry => entry.id), [box.id, members[0].id, members[1].id]);
});

test("分開合併：拆過的盒不放回去、還在的照舊；猜的照樣標猜的；同批只留第一筆", async () => {
    const { id, boxId, members: [a] } = await boxed();
    const record = (over: Record<string, unknown> = {}) => buildTextMergeRecord({ target: a, mergedTarget: a, item: { content: "另一條", importance: 0.5, tags: [], ...over } as never, now: Date.now(), timeSpan: "", sourceApp: "chat" });
    assert.equal(planTextMergeUndo(record(), a, id, 1).restoredTarget?.metadata?.boxId, boxId);
    assert.equal(planTextMergeUndo(record(), { ...a, metadata: {} }, id, 1).restoredTarget?.metadata?.boxId, undefined);
    assert.equal(planTextMergeUndo(record({ howKnown: "guess" }), a, id, 1).revived.metadata?.howKnown, "guess");
    assert.equal("howKnown" in planTextMergeUndo(record(), a, id, 1).revived.metadata!, false);
    const first = record();
    await saveTextMergeRecords(id, [first, record(), record({ content: "第三條" })]);
    assert.deepEqual(loadTextMergeRecords(id).map(item => item.merged.content), ["另一條", "第三條"]);
    assert.equal(loadTextMergeRecords(id)[0].id, first.id);
    assert.deepEqual(await undoTextMerge(id, first.id), { success: true, restoredTarget: true });
    assert.ok((await texts(id)).includes("另一條"));
});

test("刪除失敗要說失敗、不留假的復原；成功的照常可復原", async () => {
    const id = fresh();
    const a = await put(id, `${id}a`, "甲"), b = await put(id, `${id}b`, "乙");
    assert.equal(await closed(() => db.deleteMemoryEntry(a.id)), "error");
    assert.equal(await closed(() => undo.deleteWithBackup(id, [a, b], deps)), "error");
    assert.equal(await closed(() => cleanupDeletedCharacter({ id, name: "阿澈" }, true, { ...deps, load: db.loadMemoryEntries, cleanup: async () => {} })), "error");
    await noDelete(() => undo.deleteWithBackup(id, [a, b], deps));
    assert.deepEqual([await texts(id), undo.loadDeleteRecords(id)], [["甲", "乙"], []]);
    // 逐條刪、刪到一半失敗：只有真的刪掉的可以復原
    await assert.rejects(undo.deleteWithBackup(id, [a, b], { remove: async x => { if (x === b.id) throw new Error("停"); await db.deleteMemoryEntry(x); }, save: db.saveMemoryEntry }));
    assert.deepEqual(undo.loadDeleteRecords(id).map(record => record.entries.map(entry => entry.content)), [["甲"]]);
    assert.equal((await undo.restoreDeleted(id, deps)).restored, 1);
    assert.deepEqual((await texts(id)).sort(), ["甲", "乙"].sort());
});

test("已經有 10 次備份時刪除失敗：最舊那次不會被擠掉", async () => {
    const id = fresh();
    for (let i = 0; i < 10; i++) await undo.deleteWithBackup(id, [await put(id, `${id}${i}`, String(i))], deps);
    const before = undo.loadDeleteRecords(id).map(record => record.id);
    const a = await put(id, `${id}a`, "甲");
    await noDelete(() => undo.deleteWithBackup(id, [a], deps));
    assert.deepEqual(undo.loadDeleteRecords(id).map(record => record.id), before);
});

test("復原：同時按兩次只算一次；期間新刪的備份還在；中途失敗重試不蓋掉改過的", async () => {
    const id = fresh();
    const a = await put(id, `${id}a`, "甲"), b = await put(id, `${id}b`, "乙"), c = await put(id, `${id}c`, "丙");
    await undo.deleteWithBackup(id, [a, b], deps);
    await assert.rejects(undo.restoreDeleted(id, { ...deps, save: async entry => entry.id !== b.id && deps.save(entry) }));
    await db.saveMemoryEntry({ ...a, content: "甲的新說法" });
    const first = undo.lastDeleteRecord(id)!.id;
    const both = await Promise.all([undo.restoreDeleted(id, { ...deps, save: async entry => { await undo.deleteWithBackup(id, [c], deps); return deps.save(entry); } }, first), undo.restoreDeleted(id, deps, first)]);
    assert.deepEqual(both.map(result => result.restored), [1, 0]);
    assert.deepEqual((await texts(id)).sort(), ["甲的新說法", "乙"].sort());
    assert.deepEqual(undo.loadDeleteRecords(id).flatMap(record => record.entries.map(entry => entry.content)), ["丙"]);
});

test("一批裡同一條改兩次都留；回 null 不動；刪掉就停；只給補寫的也會存", async () => {
    const id = fresh();
    const a = await put(id, `${id}a`, "甲"), b = await put(id, `${id}b`, "乙");
    await db.saveMemoryBatch([], [
        { id: a.id, change: entry => ({ ...entry, tags: ["新"] }) }, { id: a.id, change: () => null }, { id: a.id, change: entry => ({ ...entry, importance: 1 }) },
        { id: b.id, change: () => "delete" }, { id: b.id, change: entry => entry }, { id: "gone", change: entry => entry },
    ], () => [{ ...a, id: `${id}c`, content: "丙" }]);
    const all = await db.loadMemoryEntries(id);
    assert.deepEqual(all.map(entry => [entry.content, entry.importance, entry.tags]), [["甲", 1, ["新"]], ["丙", 0.25, undefined]]);
    await db.saveMemoryBatch([], [], () => [{ ...a, id: `${id}d`, content: "丁" }]);
    assert.ok((await texts(id)).includes("丁"));
});

test("混了時區寫法照實際時刻排；改過建立時間的不被舊資料蓋回去", async () => {
    const id = fresh(), early = "2025-01-01T00:00:00+08:00", late = "2024-12-31T17:00:00.000Z";
    const a = await put(id, `${id}a`, "早", { createdAt: early });
    await put(id, `${id}b`, "晚", { createdAt: late });
    assert.deepEqual(await texts(id), ["早", "晚"]);
    assert.equal(coreOrder({ ...a, metadata: { contentEditedAt: late } }), late);
    assert.equal(coreOrder({ ...a, createdAt: late, metadata: { contentEditedAt: early } }), late);
    assert.equal(await saveIfUnchanged({ ...a, importance: 1 }, a), true);
    const now = (await db.loadMemoryEntries(id))[0];
    await db.saveMemoryEntry({ ...now, createdAt: late });
    assert.equal(await saveIfUnchanged({ ...now, importance: 0 }, now), false);
});

const answer = JSON.stringify([{ content: "我去南投拍星空", importance: 3 }]);
test("搬家：讀不到舊記憶就停；同時按兩次只跑一次；角色刪了就不存也不再送", async () => {
    const id = fresh();
    setModel(() => answer);
    assert.equal(await closed(() => startMemoryImport(id, "阿澈", "紀錄")), "error");
    const results = await Promise.all([startMemoryImport(id, "阿澈", "紀錄"), startMemoryImport(id, "阿澈", "紀錄")]);
    assert.deepEqual(results.map(result => result.success), [true, false]);
    assert.deepEqual([await texts(id), calls.length], [["我去南投拍星空"], 1]);
    assert.equal((await startMemoryImport(id, "阿澈", "紀錄")).success, true, "跑完可以再搬一次");
    const gone = fresh();
    setModel(() => { markCharacterDeleted(gone); saveCharacters([]); return answer; });
    const result = await startMemoryImport(gone, "阿澈", `${"甲".repeat(4000)}\n\n第二批`);
    assert.deepEqual([result.success, calls.length, await texts(gone)], [false, 1, []]);
});

test("搬家部分失敗：交回沒成功的那幾批；全部成功就沒有", async () => {
    const id = fresh();
    setModel(prompt => prompt.includes("第二批") ? "壞掉" : answer);
    const partial = await startMemoryImport(id, "阿澈", `${"甲".repeat(4000)}\n\n第二批`);
    assert.deepEqual([partial.success, partial.added, partial.failedText], [true, 1, "第二批"]);
    setModel(() => "[]");
    assert.equal((await startMemoryImport(id, "阿澈", "紀錄")).failedText, undefined);
});

test("移除搬家：刪不掉時盒也不動；成功時一起拿掉", async () => {
    const id = fresh();
    const a = await put(id, `${id}a`, "搬來的", { metadata: { origin: "import", importId: "b1" } });
    const b = await put(id, `${id}b`, "原本的");
    await put(id, `${id}box`, "", { metadata: { origin: "box", memberIds: [a.id, b.id] } });
    const members = async () => (await db.loadMemoryEntries(id)).find(entry => entry.metadata?.origin === "box")?.metadata?.memberIds;
    await noDelete(() => removeMemoryImport(id, "b1"));
    assert.deepEqual([await members(), (await texts(id)).length], [[a.id, b.id], 3]);
    assert.deepEqual(await removeMemoryImport(id, "b1"), { removed: 1, kept: 0 });
    assert.deepEqual([await members(), (await texts(id)).length], [[b.id], 2]);
});

test("搬家文字：表情不拆、其他零寬字照清；日期各歸各的、不存在的日期不收", () => {
    assert.equal(cleanImportText("a\u200Bb\u200Dc 👩‍👩‍👧‍👧 ❤️‍🔥 👩🏽‍🚀\uFEFF"), "abc 👩‍👩‍👧‍👧 ❤️‍🔥 👩🏽‍🚀");
    for (const tail of ["😀", "👩‍👩‍👧‍👧", "👍🏽"]) {
        const parts = chunkImportText("甲".repeat(3999) + tail + "乙");
        assert.equal(parts.length, 2);
        assert.ok(parts[1].startsWith(tail));
    }
    assert.deepEqual(chunkImportText("字".repeat(8001)).map(part => part.length), [4000, 4000, 1]);
    const items = parseImportItems('[{"text":"早","date":"2024-02-29"},{"content":"晚","date":"2025-02-29"},{"content":"後","date":"2025-02-01"}]')!;
    assert.deepEqual(items.map(item => item.date), ["2024-02-29", undefined, "2025-02-01"]);
});

test("解析：尾逗號只修結構、不動正文；標籤只收文字；讀不懂的認知維持原樣、明確清空照清", () => {
    assert.deepEqual(extractJson('```json\n[{"a":"說\\"[蘋果,]\\" 和 {x, }","b":[1,2, ],}, ]\n```', "["), [{ a: '說"[蘋果,]" 和 {x, }', b: [1, 2] }]);
    const [item] = parseSummaryItems('[{"content":"蘭花","tags":[null,{},"小夏",2024," 小夏 "],"entities":[null,"阿凱"]}]')!;
    assert.deepEqual([item.tags, item.entities], [["小夏", "2024"], ["阿凱"]]);
    assert.deepEqual(parseCognitionBlocks('{"promises":[{"wrong":1}],"likes":[],"a":[""],"b":[{"wrong":1},{"text":"怕冷"}]}', ["promises", "likes", "a", "b"]), { likes: [], a: [], b: ["怕冷"] });
    const parts = splitLongItems([{ content: "a".repeat(2999) + "😀b", tags: [], importance: 0.5 }]).map(part => part.content);
    assert.deepEqual(parts.map(part => part.length), [2999, 3]);
    assert.deepEqual(["{}", "[]", '{"content":"新的"}', '"新的"', "新的"].map(parseCalibrationResult), [null, null, "新的", "新的", "新的"]);
});

test("搬房間只算真的寫進去的", async () => {
    const id = fresh();
    const a = await put(id, `${id}a`, "甲", { importance: 1 }), b = await put(id, `${id}b`, "乙", { importance: 1 });
    await db.deleteMemoryEntry(a.id);
    assert.deepEqual(await consolidateRooms(id, [a, b]), { moved: 1, dormant: 0, anchored: 0 });
});
