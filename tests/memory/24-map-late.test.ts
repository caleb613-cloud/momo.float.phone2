// 冒險：刪除紀錄存不進去一次之後，別的分頁刪掉的世界照樣不回來，恢復後也不蓋掉別頁記的。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import * as durable from "../../lib/durable-table";
import * as timeOrder from "../../lib/time-order";

/* eslint-disable @typescript-eslint/no-explicit-any */

test("同 NZ09、10 刪世界時空間不足：還看得到別頁刪的，兩邊刪的都記著", () => {
    const box = new Map<string, string>();
    let full = false;
    const localStorage = { getItem: (key: string) => box.get(key) ?? null, setItem: (key: string, value: string) => { if (full) throw new Error("滿了"); box.set(key, value); } };
    const table: any = { get: async () => undefined, put: async () => { }, bulkPut: async () => { }, bulkDelete: async () => { }, toArray: async () => [], delete: async () => { }, where: () => table, equals: () => table };
    const Dexie = class { worlds = table; saves = table; version() { return { stores() { } }; } table() { return table; } async transaction(...args: any[]) { return args.at(-1)(); } close() { } };
    const tab = (): any => mountFile("lib/map-storage.ts", "saveMapWorld", { dexie: { default: Dexie }, "./durable-table": durable, "./time-order": timeOrder }, { window: { localStorage } }).out;
    const a = tab(), b = tab();
    const world = (id: string) => ({ id, updatedAt: "2026-01-01T00:00:00.000Z" });
    for (const t of [a, b]) for (const id of ["1", "2", "3", "留"]) t.saveMapWorld(world(id));
    const ids = (t: any) => t.loadMapWorlds().map((w: any) => w.id).sort();

    full = true; a.deleteMapWorld("1");
    assert.deepEqual(ids(a), ["2", "3", "留"]);
    full = false; b.deleteMapWorld("2");
    assert.deepEqual(ids(a), ["3", "留"]);
    a.saveMapWorld(world("2"));
    assert.deepEqual(ids(a), ["3", "留"]);
    a.deleteMapWorld("3");
    assert.deepEqual(ids(b), ["留"]);
});
