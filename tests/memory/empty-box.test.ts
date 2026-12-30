// 盒裡最後一條刪掉：沒寫過經過的空盒一起收、一起復原；寫過經過的留著；已經有的空盒只是不列
import { newChar, put } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { boxesEmptiedBy, withoutEmptyBoxes } from "../../lib/memory-boxes";
import { deleteWithBackup, restoreDeleted } from "../../lib/memory-delete-backup";
import { deleteMemoryEntries, deleteMemoryEntry, loadMemoryEntries, saveMemoryEntry } from "../../lib/memory-storage";
import { removeMemoryImport } from "../../lib/memory-import-runner";

const deps = { remove: deleteMemoryEntry, removeAll: deleteMemoryEntries, save: saveMemoryEntry };
const ids = async (id: string) => (await loadMemoryEntries(id)).map(entry => entry.id).sort();
const box = (id: string, name: string, memberIds: string[], content = "") => put(id, name, content, { metadata: { origin: "box", memberIds, integratedCount: content ? 1 : 0 } });
const gone = async (id: string, removed: string[]) => boxesEmptiedBy(new Set(removed), await loadMemoryEntries(id)).map(entry => entry.id);

test("刪一條、刪多條：最後一條才收盒；寫過經過的、還有別條的不收", async () => {
    const { id } = newChar(), n = (name: string) => `${id}_${name}`;
    for (const name of ["a", "b", "c"]) await put(id, n(name), `事情${name}`, { metadata: { boxId: n("box") } });
    await box(id, n("box"), [n("a"), n("b")]); await box(id, n("told"), [n("c")], "那天的經過");
    assert.deepEqual(await gone(id, [n("a")]), []); assert.deepEqual(await gone(id, [n("a"), n("b")]), [n("box")]); assert.deepEqual(await gone(id, [n("c")]), []);
    const all = await loadMemoryEntries(id), before = await ids(id);
    const targets = all.filter(entry => [n("a"), n("b"), n("box")].includes(entry.id));
    await deleteWithBackup(id, targets, deps); assert.deepEqual(await ids(id), [n("c"), n("told")]);
    await restoreDeleted(id, deps); assert.deepEqual(await ids(id), before);
    assert.deepEqual((await loadMemoryEntries(id)).find(entry => entry.id === n("box"))!.metadata!.memberIds, [n("a"), n("b")]);
});

test("已經有的空盒：列表不顯示、資料不刪，刪別條時也不順便刪它；成員回來就又看得到", async () => {
    const { id } = newChar(), n = (name: string) => `${id}_${name}`;
    await put(id, n("x"), "別的事"); await box(id, n("empty"), [n("missing")]); await box(id, n("told"), [n("missing")], "寫好的經過");
    const all = await loadMemoryEntries(id);
    assert.deepEqual(withoutEmptyBoxes(all).map(entry => entry.id).sort(), [n("told"), n("x")]); assert.equal((await ids(id)).length, 3);
    assert.deepEqual(boxesEmptiedBy(new Set([n("x")]), all), []);
    await put(id, n("missing"), "復原的"); assert.equal(withoutEmptyBoxes(await loadMemoryEntries(id)).length, 4);
});

test("移除搬家：盒裡只有搬來的就一起收，條數只算記憶；還有別條的盒留著", async () => {
    const { id } = newChar(), n = (name: string) => `${id}_${name}`, moved = { origin: "import", importId: "m1" };
    await put(id, n("a"), "搬來一", { metadata: moved }); await put(id, n("b"), "搬來二", { metadata: moved }); await put(id, n("c"), "聊天裡的");
    await box(id, n("only"), [n("a")]); await box(id, n("mixed"), [n("b"), n("c")]);
    assert.deepEqual(await removeMemoryImport(id, "m1"), { removed: 2, kept: 0 });
    assert.deepEqual(await ids(id), [n("c"), n("mixed")].sort());
});
