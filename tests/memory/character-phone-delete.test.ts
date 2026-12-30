// 刪角色勾「一起刪除記憶」：查手機內容只刪那一位的，刪到一半失敗照原樣放回去、說清楚停在哪。脆解除連結後不再給他看舊貼文。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as peek from "../../lib/peek-phone";
import * as threads from "../../lib/threads-client";
import * as gone from "../../lib/gone";
import * as phoneTypes from "../../lib/checkphone-config";
import { characterDeletedNotice, characterDeleteFailure, cleanupDeletedCharacter, type CharacterDeleteDeps } from "../../lib/character-delete";
import { loadCrossAppItems } from "../../lib/cross-app-timeline";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import * as kv from "../../lib/kv-db";
import * as order from "../../lib/time-order";
import * as promptTime from "../../lib/prompt-time";
import { mountFile } from "./helpers/mount-file";

const { kvGet, kvRemove, kvSet } = kv;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = { id?: string; characterId: string };
const AT = "2026-01-02T03:04:05.000Z";

/** 一份查手機儲存庫，資料庫換成記憶體；fail 指定哪張表刪不掉、putFail 放不回去 */
function phone() {
    const disk = { manifests: new Map<string, Row>(), snapshots: new Map<string, Row>() };
    const faults: { del?: string; put?: boolean; read?: boolean } = {};
    const rows = (name: "manifests" | "snapshots") => ({
        name, get: async (key: string) => { if (faults.read) throw new Error("讀不到"); return disk[name].get(key); }, toArray: async () => [...disk[name].values()],
        where: (field: "characterId") => ({ equals: (value: string) => ({ toArray: async () => { if (faults.read) throw new Error("讀不到"); return [...disk[name].values()].filter(row => row[field] === value); } }) }),
    });
    class Dexie { manifests = rows("manifests"); snapshots = rows("snapshots"); version() { return { stores() { } }; } }
    class DurableTable {
        constructor(_: unknown, private table: { name: "manifests" | "snapshots" }, private key: (row: Row) => string) { }
        put(row: Row) { return this.putMany([row]); }
        async putMany(list: Row[]) { if (faults.put) throw new Error("放不回去"); for (const row of list) disk[this.table.name].set(this.key(row), row); }
        async deleteMany(keys: string[]) { if (faults.del === this.table.name) throw new Error("刪不掉"); for (const key of keys) disk[this.table.name].delete(key); }
    }
    const mods = { dexie: { default: Dexie }, "./durable-table": { DurableTable, readWithReopen: (_: unknown, read: () => unknown) => read() }, "./gone": gone, "./kv-db": kv, "./time-order": order, "./prompt-time": promptTime, "./checkphone-config": phoneTypes };
    const store: any = mountFile("lib/checkphone-storage.ts", "eraseCheckPhoneData", mods, { window: globalThis }).out;
    const data: any = mountFile("lib/character-phone-data.ts", "eraseCharacterPhoneData", { "./checkphone-storage": store, "./peek-phone": peek }, { window: globalThis }).out;
    return { store, data, disk, faults };
}
const fill = async (store: any, id: string) => {
    for (const appId of ["notes", "chat"]) await store.savePhoneSnapshot({ id: `${id}:${appId}`, characterId: id, appId, generatedAt: AT, updatedAt: AT, summary: "", payload: `${id}的${appId}` });
    await store.savePhoneManifest({ characterId: id, updatedAt: AT });
    store.recordCheckPhonePeek(id, "notes", new Date(AT));
    store.saveCheckPhoneUnreadAppIds(id, ["chat"]);
    kvSet(`checkphone:xiaohongshu:readThreads:${id}:${AT}`, '["t1"]');
    peek.setPeekPrefs(id, { enabled: true, sources: ["music"] });
    peek.finishPeek(id, [{ app: "music", saw: "歌", says: "好聽" }], "收尾", false);
};
const look = ({ store, disk }: ReturnType<typeof phone>, id: string) => JSON.stringify([
    [...disk.snapshots.values()].filter(row => row.characterId === id), disk.manifests.get(id) ?? null,
    store.readPhoneSnapshotCache(id, "notes"), store.readPhoneManifestCache(id), store.loadCheckPhoneProjectionEntries(id), store.loadCheckPhoneUnreadAppIds(id),
    kvGet(`checkphone:xiaohongshu:readThreads:${id}:${AT}`), peek.getPeekPrefs(id), peek.loadPeekHistory(id),
]);
const NOTHING = JSON.stringify([[], null, null, null, [], [], null, { enabled: false, sources: [] }, []]);

/** 三位：編號開頭相同的也不能被動到 */
async function three() {
    const kit = phone(), base = `c${Math.random().toString(36).slice(2, 8)}`, ids = [base, `${base}2`, `${base}:x`];
    const make = (id: string) => ({ ...createCharacter({ name: id, persona: "", personality: "", tags: [], avatar: null } as never), id });
    saveCharacters(ids.map(make));
    for (const id of ids) await fill(kit.store, id);
    const before = ids.map(id => look(kit, id));
    for (const text of before) assert.notEqual(text, NOTHING);
    const deps = (over: Partial<CharacterDeleteDeps> = {}): CharacterDeleteDeps => ({ load: async () => [], remove: async () => { }, save: async () => true, cleanup: async () => { }, erasePhone: kit.data.eraseCharacterPhoneData, ...over });
    return { ...kit, kit, ids, before, deps, drop: (over?: Partial<CharacterDeleteDeps>, withMemories = true) => cleanupDeletedCharacter({ id: ids[0], name: "甲" }, withMemories, deps(over)), now: () => ids.map(id => look(kit, id)) };
}

test("勾了：查手機內容、查看紀錄、遞手機紀錄和授權都刪掉，別的角色一個字都沒變", async () => {
    const r = await three();
    assert.equal(await r.data.hasCharacterPhoneData(r.ids[0]), true);
    const result = await r.drop();
    assert.deepEqual(result, { memories: 0, phone: true });
    assert.deepEqual(r.now(), [NOTHING, r.before[1], r.before[2]]);
    assert.equal(await r.data.hasCharacterPhoneData(r.ids[0]), false);
    assert.equal(await r.data.hasCharacterPhoneData(r.ids[1]), true);
});

test("沒勾：查手機照舊留著", async () => {
    const r = await three();
    assert.deepEqual(await r.drop({}, false), { memories: 0, phone: false });
    assert.deepEqual(r.now(), r.before);
});

test("刪掉之後，還在路上的結果晚到也不寫回來；別人的照常寫", async () => {
    const r = await three();
    await r.drop();
    saveCharacters([]);
    await fill(r.store, r.ids[0]).catch(() => undefined);
    assert.deepEqual([r.store.readPhoneSnapshotCache(r.ids[0], "notes"), r.store.readPhoneManifestCache(r.ids[0]), r.store.loadCheckPhoneProjectionEntries(r.ids[0]), r.store.loadCheckPhoneUnreadAppIds(r.ids[0]), r.disk.manifests.has(r.ids[0])], [null, null, [], [], false]);
});

test("刪到一半失敗：全部照原樣放回去，說沒有刪成；讀不到也一樣", async () => {
    for (const fault of [{ del: "snapshots" }, { del: "manifests" }, { read: true }]) {
        const r = await three();
        Object.assign(r.faults, fault);
        let cleaned = false;
        const error = await r.drop({ cleanup: async () => { cleaned = true; } }).then(() => null, reason => reason);
        r.faults.read = false;
        assert.equal(characterDeleteFailure(error), "沒有刪成，什麼都沒動，請再試一次");
        assert.equal(cleaned, false);
        assert.deepEqual(r.now(), r.before);
        r.faults.del = undefined;
        assert.deepEqual(await r.drop(), { memories: 0, phone: true });
        assert.deepEqual(r.now(), [NOTHING, r.before[1], r.before[2]]);
    }
});

test("後面清聊天時才失敗：查手機放回去，照實說只刪了一部分；放不回去也照實說", async () => {
    const r = await three();
    const stop = { cleanup: async () => { throw new Error("清理失敗"); } };
    const first = await r.drop(stop).then(() => null, reason => reason);
    assert.match(characterDeleteFailure(first), /^只刪了一部分/); assert.doesNotMatch(characterDeleteFailure(first), /查手機/);
    assert.deepEqual(r.now(), r.before);
    r.faults.put = true;
    assert.match(characterDeleteFailure(await r.drop(stop).then(() => null, reason => reason)), /只刪了一部分.*查手機內容可能少了/);
    // 剛才沒寫進去的還在記憶體裡，重來一次還是找得到
    r.faults.del = "manifests";
    const half = characterDeleteFailure(await r.drop().then(() => null, reason => reason));
    assert.match(half, /^沒有刪成，角色還在.*查手機內容可能少了/);
});

test("刪完的提示只寫真的刪掉的", () => {
    assert.equal(characterDeletedNotice({ memories: 0, phone: false }), "已刪除檔案");
    assert.equal(characterDeletedNotice({ memories: 0, phone: true }), "已刪除檔案和查手機內容");
    assert.match(characterDeletedNotice({ memories: 2, phone: false }), /2 條記憶，記憶可/);
    assert.match(characterDeletedNotice({ memories: 2, phone: true }), /檔案和查手機內容，2 條記憶可/);
});

test("脆解除連結：遞手機和跨 App 近況都不再給舊貼文，存著的還在；重新連結就恢復，他自己回過的照舊", () => {
    const now = Date.parse(AT), auth = JSON.stringify({ token: "stub", username: "tester", savedAt: now });
    kvSet("float_threads_auth_v1", auth);
    kvSet("float_threads_posts_v1", JSON.stringify([{ id: "p1", text: "海邊的風", timestamp: new Date(now - 60_000).toISOString() }]));
    kvSet("float_threads_replies_v1", JSON.stringify([{ id: "r1", postId: "p1", characterId: "甲", text: "改天一起去", createdAt: now - 30_000 }]));
    const seen = () => [peek.collectPeekSummaries(["threads"]).threads ?? "", loadCrossAppItems("甲", { userName: "小滿", enabled: { threads: true }, nowMs: now }).map(item => item.summary).join("|")];
    const linked = seen();
    assert.match(linked[0], /海邊的風/); assert.match(linked[1], /海邊的風.*改天一起去/);
    threads.clearThreadsAuth();
    assert.equal(seen()[0], ""); assert.doesNotMatch(seen()[1], /海邊的風/); assert.match(seen()[1], /改天一起去/);
    assert.equal(threads.loadCachedThreadsPosts().length, 1);
    kvSet("float_threads_auth_v1", auth);
    assert.deepEqual(seen(), linked);
    for (const key of ["auth", "posts", "replies", "posts_owner"]) kvRemove(`float_threads_${key}_v1`);
});
