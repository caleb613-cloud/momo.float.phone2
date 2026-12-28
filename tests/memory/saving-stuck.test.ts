// 寫入卡住：不能一直顯示「還在存」，要自己重開補寫，舊的不能蓋掉新的
import "./helpers/env";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { DurableTable, hasBusyWrites, pendingWriteCount, retryPendingWrites, setStallForTest, stuckWrites, waitForWrites } from "../../lib/durable-table";

type Row = { id: string; text: string };
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** 假的資料庫：hang 開著時寫入不回來；放行時照原本的順序寫進去 */
function fakeDb() {
  const rows = new Map<string, Row>();
  const state = { hang: false, opened: 0, held: [] as Array<() => void>, writes: 0 };
  const gate = () => state.hang ? new Promise<void>(resolve => state.held.push(resolve)) : Promise.resolve();
  const table = {
    async put(row: Row) { await gate(); state.writes += 1; rows.set(row.id, row); },
    async bulkPut(items: Row[]) { await gate(); for (const row of items) { state.writes += 1; rows.set(row.id, row); } },
    async bulkDelete(keys: string[]) { await gate(); for (const key of keys) rows.delete(key); },
    async clear() { await gate(); rows.clear(); },
    toCollection: () => ({ primaryKeys: async () => { await gate(); return [...rows.keys()]; } }),
  };
  const db = { name: "FakeDB", close() { state.opened += 1; }, transaction: async (_m: string, _t: unknown, run: () => Promise<void>) => run() };
  const release = async () => { state.hang = false; while (state.held.length) { state.held.splice(0).forEach(go => go()); await sleep(1); } };
  return { rows, state, release, writes: new DurableTable<Row>(db as never, table as never, row => row.id) };
}
const texts = (rows: Map<string, Row>) => Object.fromEntries([...rows].map(([key, row]) => [key, row.text]));
const many = (n: number, text: string) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, text }));
let restore = setStallForTest(20);
afterEach(() => { restore(); restore = setStallForTest(20); });

test("寫入永遠不回來：不再算在寫的筆數，重開連線補寫，存好就沒有提醒", async () => {
  const { rows, state, writes } = fakeDb();
  state.hang = true;
  const first = writes.putMany(many(30, "一")).catch(err => err);
  assert.equal(hasBusyWrites(), true);
  assert.equal(((await first) as Error).name, "TimeoutError");
  assert.equal(hasBusyWrites(), false); assert.equal(pendingWriteCount(), 30);
  state.hang = false;
  await retryPendingWrites();
  assert.equal(state.opened, 1); assert.equal(rows.size, 30);
  assert.equal(pendingWriteCount(), 0); assert.equal(stuckWrites(), null); assert.equal(await waitForWrites(50), 0);
});

test("補寫也還是卡：這時才留提醒；連線好了補進去，提醒拿掉", async () => {
  const { rows, state, writes } = fakeDb();
  state.hang = true;
  await writes.put({ id: "a", text: "一" }).catch(() => undefined);
  assert.equal(stuckWrites(), null, "第一次先安靜補");
  await retryPendingWrites();
  assert.equal(stuckWrites(), "unavailable");
  state.hang = false;
  await retryPendingWrites();
  assert.equal(stuckWrites(), null); assert.deepEqual(texts(rows), { a: "一" });
});

test("卡住期間又改了同一筆：舊的那次晚到，最後留下的還是新的；筆數不會多扣", async () => {
  const { rows, state, release, writes } = fakeDb();
  state.hang = true;
  await writes.putMany([{ id: "a", text: "舊" }, { id: "b", text: "B" }]).catch(() => undefined);
  state.hang = false;
  await writes.put({ id: "a", text: "新" });
  await retryPendingWrites();
  assert.deepEqual(texts(rows), { a: "新", b: "B" });
  await release();
  await retryPendingWrites();
  assert.deepEqual(texts(rows), { a: "新", b: "B" });
  const big = writes.putMany(many(20, "x")); assert.equal(hasBusyWrites(), true); await big; assert.equal(hasBusyWrites(), false);
  assert.equal(pendingWriteCount(), 0);
});

test("整批替換卡住：補寫時一次換完；晚到的舊替換清空之後，新寫的和刪掉的都照新的", async () => {
  const { rows, state, release, writes } = fakeDb();
  await writes.putMany([{ id: "old", text: "要拿掉" }, { id: "a", text: "0" }]);
  state.hang = true;
  await writes.replaceAll([{ id: "a", text: "1" }, { id: "b", text: "1" }]).catch(() => undefined);
  state.hang = false;
  await writes.put({ id: "c", text: "後來加的" });
  await writes.deleteMany(["b"]);
  await retryPendingWrites();
  assert.deepEqual(texts(rows), { a: "1", c: "後來加的" });
  await release();
  await retryPendingWrites();
  assert.deepEqual(texts(rows), { a: "1", c: "後來加的" });
  assert.equal(pendingWriteCount(), 0);
});

test("切到背景時不算卡住；回來之後才開始算", async () => {
  const { rows, state, release, writes } = fakeDb();
  const page = { hidden: true, addEventListener: () => undefined };
  const before = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = page;
  try {
    state.hang = true;
    let ended = false;
    const work = writes.put({ id: "a", text: "一" }).finally(() => { ended = true; });
    await sleep(90);
    assert.equal(ended, false);
    page.hidden = false;
    await release(); await work;
    assert.deepEqual(texts(rows), { a: "一" }); assert.equal(pendingWriteCount(), 0);
  } finally { (globalThis as { document?: unknown }).document = before; }
});

test("雲端訊息：確定寫進手機以後才跟雲端說收到，重拉同一則不放兩次", async () => {
  const { readFileSync } = await import("node:fs");
  const code = readFileSync("lib/push-outbox-client.ts", "utf8");
  assert.ok(code.indexOf("await waitForWrites(") > 0 && code.indexOf("await waitForWrites(") < code.indexOf("const ackInit"));
  assert.match(code, /if \(mergedIds\.has\(entry\.id\)\) \{ consumedIds\.push\(entry\.id\); continue; \}/);
});
