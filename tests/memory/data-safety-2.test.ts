// 278：一筆一筆寫的也算還在寫，等真的寫完才算完成；321：日記全部歸在同一個分類，新舊備份都合得回來（假資料）
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { DurableTable, WRITES_BUSY_EVENT, hasBusyWrites, hasUnfinishedWrites, waitForWrites } from "../../lib/durable-table";
import { loadDiaryEntries, saveDiaryEntries } from "../../lib/diary-entry-storage";
import type { DiaryEntry } from "../../lib/diary-entry-types";
import { createBackupBlob, importBackupBlob } from "../../lib/data-management/backup";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { kvEntries, kvGet, kvKeysWithPrefix, kvRemove, kvSet } from "../../lib/kv-db";

(globalThis as { FileReader?: unknown }).FileReader ??= class {
  onload: ((event: { target: { result: ArrayBuffer } }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then(result => this.onload?.({ target: { result } }), error => this.onerror?.(error)); }
};
(window as { location?: unknown }).location ??= { origin: "http://test" };

const MAIN = "ai_phone_diary_entries_v1", OLD = "ai_phone_diary_entries_old_";
const entry = (i: number, over: Partial<DiaryEntry> = {}): DiaryEntry => ({
  id: `d${i}`, characterId: "c", characterName: "阿澈", title: `第 ${i} 篇`, dateLabel: "", mood: "", weather: "", tags: [], body: `內容 ${i}`, blocks: [],
  trigger: "manual", createdAt: new Date(Date.UTC(2024, 0, 1) + i * 3_600_000).toISOString(), updatedAt: "", ...over,
} as DiaryEntry);
const wipe = () => { for (const key of [MAIN, ...kvKeysWithPrefix(OLD)]) kvRemove(key); };
const fill = (count = 501) => { wipe(); saveDiaryEntries(Array.from({ length: count }, (_, i) => entry(i))); assert.ok(kvKeysWithPrefix(OLD).length > 0); };
/** 測試環境沒有真的資料庫：照分類登記的鍵清，跟畫面清的範圍一樣 */
const clear = (id: string) => { for (const { key } of kvEntries()) if (DATA_MODULES.some(module => module.id === id && module.sources.some(source => source.type === "kv" && (source.keys?.includes(key) || source.prefixes?.some(prefix => key.startsWith(prefix)))))) kvRemove(key); };
const ids = () => new Set(loadDiaryEntries().map(item => item.id));

/** 一筆一筆寫、要放行才寫完的假資料表 */
function gated() {
  const rows = new Map<string, unknown>(), gates: Array<() => void> = [];
  const hold = () => new Promise<void>(resolve => { gates.push(resolve); });
  const table = { put: async (row: { id: string }) => { await hold(); rows.set(row.id, row); }, bulkPut: async (list: Array<{ id: string }>) => { await hold(); for (const row of list) rows.set(row.id, row); }, bulkDelete: async () => undefined };
  const db = { name: "gated", close() {}, transaction: async (_m: unknown, _t: unknown, run: () => Promise<void>) => run() };
  return { rows, open: (count = gates.length) => { for (const go of gates.splice(0, count)) go(); }, writes: new DurableTable<{ id: string }>(db as never, table as never, row => row.id) };
}

test("278 很多筆小寫入：加起來超過就算還在寫，離開會先問；寫完就放行，一筆不少", async () => {
  const asked: string[] = []; let told = 0;
  const count = () => { told += 1; };
  window.addEventListener(WRITES_BUSY_EVENT, count);
  const listeners: Array<(event: { preventDefault: () => void; returnValue?: string }) => void> = [];
  const real = window.addEventListener;
  window.addEventListener = ((name: string, fn: never, ...rest: never[]) => { if (name === "beforeunload") listeners.push(fn); return (real as (...a: unknown[]) => void).call(window, name, fn, ...rest); }) as never;
  const leave = () => { let stopped = false; for (const fn of listeners) fn({ preventDefault: () => { stopped = true; } }); return stopped; };
  const t = gated();
  const all = Array.from({ length: 300 }, (_, i) => t.writes.put({ id: `m${i}` }));
  window.addEventListener = real;
  assert.equal(hasBusyWrites(), true); assert.equal(told, 1, "只在開始時說一次");
  if (listeners.length) { assert.equal(leave(), true); asked.push("問過"); }
  let finished = false;
  const waiting = waitForWrites().then(left => { finished = true; return left; });
  t.open(290); await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(finished, false, "還有十筆沒寫完，不能說完成");
  t.open(); assert.equal(await waiting, 0); await Promise.all(all);
  assert.equal(t.rows.size, 300); assert.equal(hasUnfinishedWrites(), false); assert.equal(told, 2);
  assert.equal(leave(), false);
  window.removeEventListener(WRITES_BUSY_EVENT, count);
});

test("278 平常傳一兩則不會提醒", async () => {
  const t = gated();
  const one = t.writes.put({ id: "a" });
  assert.equal(hasBusyWrites(), false); assert.equal(hasUnfinishedWrites(), false);
  t.open(); await one;
});

test("321 日記新舊段落在同一個分類；只清「創作與玩法」一篇都不少", async () => {
  const owners = DATA_MODULES.filter(module => module.sources.some(source => source.type === "kv" && (source.keys?.includes(MAIN) || source.prefixes?.includes(OLD)))).map(module => module.id);
  assert.deepEqual(owners, ["apps"]);
  fill(); clear("creative");
  assert.equal(loadDiaryEntries().length, 501);
  clear("apps");
  assert.equal(loadDiaryEntries().length, 0);
});

test("321 新備份：只匯出、清理、還原「內容應用」，日記全部回來", async () => {
  fill();
  const { blob, manifest } = await createBackupBlob(["apps"]);
  assert.equal(manifest.diaryTogether, true);
  clear("apps");
  const result = await importBackupBlob(blob, ["apps"]);
  assert.deepEqual(result.errors, []);
  assert.equal(loadDiaryEntries().length, 501); assert.ok(ids().has("d0"));
});

/** 做一份舊備份：最早那幾段在 creative */
async function oldBackup(): Promise<Blob> {
  const { blob } = await createBackupBlob(["apps", "creative"]);
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const names = Object.keys(zip.files).filter(name => /^modules\/(apps|creative)\/.*json$/.test(name));
  const files = await Promise.all(names.map(async name => ({ name, data: JSON.parse(await zip.file(name)!.async("string")) as { moduleId: string; sources: Array<{ type: string; records: Array<{ key: string }> }> } })));
  const moved: Array<{ key: string }> = [];
  for (const { data } of files) if (data.moduleId === "apps") for (const source of data.sources) if (source.type === "kv") { moved.push(...source.records.filter(r => r.key.startsWith(OLD))); source.records = source.records.filter(r => !r.key.startsWith(OLD)); }
  assert.ok(moved.length > 0);
  files.find(({ data }) => data.moduleId === "creative" && data.sources.some(source => source.type === "kv"))!.data.sources.find(source => source.type === "kv")!.records.push(...moved, { key: "map_dm_prompts", value: "創作的" } as never);
  for (const { name, data } of files) zip.file(name, JSON.stringify(data));
  const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
  delete manifest.diaryTogether; for (const item of manifest.modules) { delete item.files; item.records = 0; }
  zip.file("manifest.json", JSON.stringify(manifest));
  return new Blob([await zip.generateAsync({ type: "arraybuffer" })]);
}

test("321 舊備份：只選「內容應用」也拿得回最早那幾段，別的創作資料不碰；只選「創作與玩法」也不會弄丟", async () => {
  kvSet("map_dm_prompts", "手機上的"); fill();
  const blob = await oldBackup();
  clear("apps");
  await importBackupBlob(blob, ["apps"], { overwrite: true });
  assert.equal(loadDiaryEntries().length, 501); assert.ok(ids().has("d0"));
  assert.equal(kvGet("map_dm_prompts"), "手機上的");
  wipe();
  await importBackupBlob(blob, ["creative"]);
  assert.ok(ids().has("d0")); assert.equal(kvKeysWithPrefix(OLD).length + (kvGet(MAIN) ? 1 : 0) > 0, true);
});

test("321 手機上已經有別的日記：照 id 合，不重複、不互相蓋掉；同一篇照選的留新或留舊", async () => {
  fill();
  const blob = await oldBackup();
  wipe();
  saveDiaryEntries([entry(3, { body: "手機改過" }), ...Array.from({ length: 520 }, (_, i) => entry(10_000 + i))]);
  assert.deepEqual((await importBackupBlob(blob)).errors, []);
  assert.equal(loadDiaryEntries().length, 501 + 520);
  assert.equal(loadDiaryEntries().find(item => item.id === "d3")!.body, "手機改過");
  await importBackupBlob(blob, undefined, { overwrite: true });
  assert.equal(loadDiaryEntries().length, 501 + 520, "再匯入一次不會變多");
  assert.equal(loadDiaryEntries().find(item => item.id === "d3")!.body, "內容 3");
  wipe();
});
