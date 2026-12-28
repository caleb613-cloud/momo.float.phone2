// 存不進去時關掉 Float：剛生成的那局、那句話，下次打開要還在；舊的不能蓋掉新的
import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { DurableTable, RESCUE_PREFIX, ensureNoPendingWrites, readWithReopen, retryPendingWrites, setStallForTest } from "../../lib/durable-table";

type Row = { key: string; value: unknown };
const box = new Map<string, string>();
let quota = Infinity;
const localStorage = {
  get length() { return box.size; }, key: (i: number) => [...box.keys()][i] ?? null, getItem: (k: string) => box.get(k) ?? null,
  removeItem: (k: string) => void box.delete(k),
  setItem: (k: string, v: string) => { if (v.length > quota) throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); box.set(k, v); },
};
Object.assign((globalThis as { window?: object }).window ??= {}, { localStorage });
const left = () => [...box.keys()].filter(key => key.startsWith(RESCUE_PREFIX));
setStallForTest(20);
beforeEach(() => { box.clear(); quota = Infinity; });

let n = 0;
/** 測試裡沒辦法真的關掉舊的那一頁，用完讓它寫完，不影響下一項 */
const quit = async (page: ReturnType<typeof open>) => { page.state.hang = false; await retryPendingWrites(); };
/** 同一個 rows 開兩次＝關掉再打開 */
function open(rows: Map<string, Row>, name = `DB${n}`) {
  const state = { hang: false };
  const gate = () => state.hang ? new Promise<void>(() => undefined) : Promise.resolve();
  const table = {
    name: "entries",
    async put(row: Row) { await gate(); rows.set(row.key, row); }, async bulkPut(list: Row[]) { await gate(); for (const row of list) rows.set(row.key, row); },
    async bulkDelete(keys: string[]) { await gate(); for (const key of keys) rows.delete(key); }, async clear() { await gate(); rows.clear(); },
    toCollection: () => ({ primaryKeys: async () => [...rows.keys()] }),
  };
  const db = { name, close() {}, transaction: async (_m: string, _t: unknown, run: () => Promise<void>) => run() } as never;
  const writes = new DurableTable<Row>(db, table as never, row => row.key);
  return { state, writes, read: () => readWithReopen(db, async () => Object.fromEntries([...rows].map(([key, row]) => [key, row.value]))) };
}

test("寫入永遠不回來 → 生成一局 → 重開：那局還在，接回來之後暫存拿掉", async () => {
  const rows = new Map<string, Row>([["games", { key: "games", value: "舊的那局" }]]);
  const first = open(rows, `A${++n}`);
  first.state.hang = true;
  await first.writes.put({ key: "games", value: "新的那局＋舊的那局" }).catch(() => undefined);
  assert.equal(rows.get("games")!.value, "舊的那局"); assert.equal(left().length, 1);
  const second = open(rows, `A${n}`);
  assert.equal((await second.read()).games, "新的那局＋舊的那局");
  assert.deepEqual(left(), []);
  await quit(first);
});

test("留過之後又存成功：暫存拿掉，下次打開不會用舊的蓋掉新的；刪掉的也不會跑回來", async () => {
  const rows = new Map<string, Row>();
  const first = open(rows, `B${++n}`);
  first.state.hang = true;
  await first.writes.putMany([{ key: "a", value: "舊" }, { key: "b", value: "B" }]).catch(() => undefined);
  assert.equal(left().length, 2);
  first.state.hang = false;
  await first.writes.put({ key: "a", value: "新" });
  await first.writes.deleteMany(["b"]);
  await retryPendingWrites();
  assert.deepEqual(left(), []);
  assert.deepEqual(await open(rows, `B${n}`).read(), { a: "新" });
});

test("暫存每次都是最新的那份；刪除沒寫進去也記得", async () => {
  const rows = new Map<string, Row>([["x", { key: "x", value: "要刪" }]]);
  const first = open(rows, `C${++n}`);
  first.state.hang = true;
  for (const value of ["一", "二", "三"]) await first.writes.put({ key: "a", value }).catch(() => undefined);
  await first.writes.deleteMany(["x"]).catch(() => undefined);
  assert.deepEqual(await open(rows, `C${n}`).read(), { a: "三" });
  await quit(first);
});

test("太大的、圖檔、localStorage 滿了都不硬塞，也不留舊的那份；平常寫得進去不留東西", async () => {
  const rows = new Map<string, Row>();
  const db = open(rows, `D${++n}`);
  await db.writes.put({ key: "ok", value: "好" }); assert.deepEqual(left(), []);
  db.state.hang = true;
  await db.writes.put({ key: "a", value: "小" }).catch(() => undefined); assert.equal(left().length, 1);
  await db.writes.put({ key: "a", value: "大".repeat(900_000) }).catch(() => undefined); assert.equal(left().length, 0);
  await db.writes.put({ key: "f", value: new Blob(["x"]) }).catch(() => undefined); assert.equal(left().length, 0);
  quota = 3;
  await db.writes.put({ key: "c", value: "放不下" }).catch(() => undefined); assert.equal(left().length, 0);
  db.state.hang = false; quota = Infinity;
  await retryPendingWrites();
  assert.equal(rows.get("a")!.value, "大".repeat(900_000));
  box.set(`${RESCUE_PREFIX}Z:entries:old`, "p1"); await ensureNoPendingWrites();
});

test("存不進去時先不花 API：她按第一次先說明，再按一次照做；背景自動的一律不送；存好就恢復", async () => {
  const listeners: Array<() => void> = [];
  (globalThis as { document?: unknown }).document = { addEventListener: (name: string, run: () => void) => { if (name === "pointerdown") listeners.push(run); } };
  const { savingBlocked } = await import("../../lib/save-gate");
  const tap = () => listeners.forEach(run => run());
  const rows = new Map<string, Row>(), db = open(rows, `E${++n}`);
  assert.equal(savingBlocked(), null);
  db.state.hang = true;
  await db.writes.put({ key: "a", value: "1" }).catch(() => undefined);
  await retryPendingWrites();
  assert.match(savingBlocked()!, /存不進手機/); assert.match(savingBlocked()!, /存不進手機/, "沒有人按：背景的不會因為第二次就放行");
  tap(); assert.match(savingBlocked()!, /再按一次/);
  await new Promise(resolve => setTimeout(resolve, 5));
  tap(); assert.equal(savingBlocked(), null);
  db.state.hang = false; await retryPendingWrites();
  assert.equal(savingBlocked(), null);
  delete (globalThis as { document?: unknown }).document;
});
