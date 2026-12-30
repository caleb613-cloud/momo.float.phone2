// 備份與還原：少了東西要先說、圖片缺了不清空原本的、手機多出來的留著；雲端缺檔會補傳、清舊檔不傷到還看得到的
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { mountFile } from "./helpers/mount-file";
import { kvGet, kvSet, hydrateKvDb } from "../../lib/kv-db";
import * as sourcesStart from "../../lib/memory-sources-start";
import * as backup from "../../lib/data-management/backup";
import * as idb from "../../lib/data-management/idb";
import * as serializers from "../../lib/data-management/serializers";
import * as digest from "../../lib/sha256-stream";
import { BUILTIN_PRESET_ID } from "../../lib/builtin-preset";
import { BackupIncompleteError } from "../../lib/data-management/backup";

const KEY = "ai_phone_api_configs_v1";
const picture = `data:image/png;base64,${"AQID".repeat(1200)}`;
const marker = { __aiPhoneMediaRef: true, mimeType: "image/png", ref: "0".repeat(64), encoding: "dataurl" };
const row = (id: string, over: Record<string, unknown> = {}) => ({ id, name: id, ...over });
const kv = (value: string, key = KEY) => ({ type: "kv", records: [{ key, value }] });
const name = (n: number) => `modules/settings/00${n}.json`;
type Part = { source: any; moduleId?: string } | null;
async function zipOf(parts: Part[], listed: { name: string; records: number }[]): Promise<Blob> {
    const zip = new JSZip(), records = listed.reduce((sum, file) => sum + file.records, 0);
    zip.file("manifest.json", JSON.stringify({ format: "ai-phone-backup", version: 2, createdAt: "2026-01-01T00:00:00Z", origin: "", totalBytes: 1, totalRecords: records, diaryTogether: true, modules: [{ id: "settings", label: "設定", records, bytes: 1, files: listed }] }));
    parts.forEach((part, n) => { if (part) zip.file(name(n), JSON.stringify({ moduleId: part.moduleId ?? "settings", sources: [part.source] })); });
    return await zip.generateAsync({ type: "uint8array" }) as unknown as Blob; // Node 的 JSZip 不讀 Blob
}
const list = () => JSON.parse(kvGet(KEY)!) as any[];

test("缺一份檔案、分類標錯、同一份列兩次：都算少了內容，先停下來", async () => {
    await hydrateKvDb(); kvSet(KEY, "[]");
    const two = { type: "kv", records: [{ key: KEY, value: "[]" }, { key: "ai_phone_bindings_v1", value: "{}" }] };
    for (const [parts, files] of [
        [[{ source: two }, null], [{ name: name(0), records: 1 }, { name: name(1), records: 1 }]],
        [[{ source: kv("[]"), moduleId: "chat" }], [{ name: name(0), records: 1 }]],
        [[{ source: kv("[]") }], [{ name: name(0), records: 1 }, { name: name(0), records: 1 }]],
    ] as [Part[], any[]][]) await assert.rejects(backup.importBackupBlob(await zipOf(parts, files), ["settings"], { overwrite: true }), BackupIncompleteError);
    assert.deepEqual(await backup.checkBackupBlob(await zipOf([{ source: kv("[]") }], [{ name: name(0), records: 1 }]), ["settings"]), []);
});

test("清單沒寫的那份不匯入並說明；備份時就打不開的庫也會說", async () => {
    kvSet(KEY, "[]");
    const extra = await backup.importBackupBlob(await zipOf([{ source: kv(JSON.stringify([row("新")])) }, { source: kv(JSON.stringify([row("混進來的舊檔")])) }], [{ name: name(0), records: 1 }]), ["settings"], { overwrite: true });
    assert.deepEqual(list().map(item => item.id), ["新"]); assert.equal(extra.errors.length, 1);
    const broken = await backup.importBackupBlob(await zipOf([{ source: { type: "indexeddb", dbName: "AiPhoneSettingsDB", stores: [], error: "打不開" } }], [{ name: name(0), records: 0 }]), ["settings"]);
    assert.match(broken.errors[0], /備份的時候就沒讀出來/);
    const usual = await backup.importBackupBlob(await zipOf([{ source: kv(JSON.stringify([row("新")])) }], [{ name: name(0), records: 1 }]), ["settings"], { overwrite: true });
    assert.deepEqual(usual.errors, []);
});

test("備份裡缺圖片：手機上原有的圖留著；讀圖出錯：那一筆整個不動", async () => {
    kvSet(KEY, JSON.stringify([row("a", { url: picture })]));
    const lost = await backup.importBackupBlob(await zipOf([{ source: kv(JSON.stringify([row("a", { name: "新名", url: marker })])) }], [{ name: name(0), records: 1 }]), ["settings"], { overwrite: true });
    assert.deepEqual([list()[0].name, list()[0].url.length, lost.errors.length], ["新名", picture.length, 1]);
    const failed = await idb.importSource(kv(JSON.stringify([row("a", { url: marker })])) as any, true, async () => { throw new Error("斷線"); });
    assert.equal(failed.errors.length, 1); assert.equal(list()[0].name, "新名"); assert.doesNotMatch(kvGet(KEY)!, /__aiPhoneMediaRef/);
});

test("加了引號的一整張圖，備份再還原一字不差；直接存的也是", async () => {
    for (const raw of [JSON.stringify(picture), picture, JSON.stringify({ a: picture })]) {
        const collector = serializers.createMediaCollector(), packed = await serializers.serializeStorageString(raw, collector);
        assert.ok(packed.length < 400); assert.equal(await serializers.deserializeStorageString(packed, async ref => collector.media.get(ref)!), raw);
    }
});

test("合併時等圖片，這中間手機新加的那筆還在", async () => {
    kvSet(KEY, "[]"); let send!: (value: any) => void; const waiting = new Promise<any>(done => { send = done; });
    const importing = idb.importSource(kv(JSON.stringify([row("a", { url: marker })])) as any, false, () => waiting);
    await new Promise(done => setImmediate(done)); kvSet(KEY, JSON.stringify([row("b")])); send(new Uint8Array([1])); await importing;
    assert.deepEqual(list().map(item => item.id).sort(), ["a", "b"]);
});

test("雲端恢復：同一筆照備份，手機多的留著；覆蓋匯入仍然整份換掉", async () => {
    kvSet(KEY, JSON.stringify([row("a"), row("b")])); const cloud = kv(JSON.stringify([row("a", { name: "雲端" })])) as any;
    await idb.importSource(cloud, true, undefined, undefined, false, true);
    assert.deepEqual(list().map(item => item.name), ["雲端", "b"]);
    await idb.importSource(cloud, true, undefined, undefined, false, true); assert.deepEqual(list().map(item => item.name), ["雲端", "b"], "再來一次，沒有新東西也不會把多的拿掉");
    await idb.importSource(cloud, true); assert.deepEqual(list().map(item => item.name), ["雲端"]);
    const mine = JSON.stringify({ globalDefaults: { apiConfigId: "x" }, characterBindings: [{ characterId: "甲" }] }), theirs = JSON.stringify({ globalDefaults: { apiConfigId: "y" }, characterBindings: [{ characterId: "乙" }] });
    assert.deepEqual(JSON.parse(idb.keepLocalExtras("ai_phone_bindings_v1", mine, theirs)), { globalDefaults: { apiConfigId: "y" }, characterBindings: [{ characterId: "乙" }, { characterId: "甲" }] });
});

test("綁定合併：只選過預設、只設過某個 App 的不當成空手機；真的空的才整份用備份；同一個角色不補兩次", () => {
    assert.ok(idb.isBuiltInPresetId(BUILTIN_PRESET_ID));
    const incoming = JSON.stringify({ globalDefaults: { apiConfigId: "備份" }, characterBindings: [{ characterId: "甲" }, { characterId: "甲" }] });
    const chosen = JSON.parse(idb.tryMergeBindings(JSON.stringify({ globalDefaults: { presetId: "自選" }, appDefaults: { chat: { voiceConfigId: "v" } }, characterBindings: [] }), incoming)!);
    assert.deepEqual([chosen.globalDefaults, chosen.appDefaults, chosen.characterBindings.length], [{ apiConfigId: "備份", presetId: "自選" }, { chat: { voiceConfigId: "v" } }, 1]);
    assert.equal(idb.tryMergeBindings(JSON.stringify({ globalDefaults: { presetId: BUILTIN_PRESET_ID, userIdentityId: "u" }, appDefaults: {}, characterBindings: [] }), incoming), incoming);
    assert.equal(JSON.parse(idb.tryMergeBindings(JSON.stringify({ globalDefaults: { apiConfigId: "x" }, characterBindings: [] }), incoming)!).characterBindings.length, 1);
});

test("清理：沒選就不清；沒有這個庫不算錯。空間不足和別的錯誤都說", async () => {
    kvSet(KEY, "[]"); assert.deepEqual(await backup.clearModules([]), { removed: 0, errors: [] }); assert.equal(kvGet(KEY), "[]");
    const said = backup.describeImportErrors(["a: QuotaExceededError", "角色表: 壞了"]); assert.match(said, /空間不夠/); assert.match(said, /角色表/);
    assert.equal(serializers.utf8Bytes("\ud83c天"), 6); assert.equal(serializers.utf8Bytes("🌙天"), 7);
});

// ── 雲端 ──
const config = { url: "https://example.invalid", key: "fixture", enabled: true, intervalHours: 24, keep: 2 } as any;
function cloud() {
    const objects = new Map<string, Blob>(), state = new Map<string, string>(), stuck = new Set<string>();
    const storage = {
        ensureBucket: async () => undefined, putObject: async (_: unknown, path: string, body: Blob) => void objects.set(path, new Blob([body])), getObject: async (_: unknown, path: string) => objects.get(path) ?? null,
        removeObject: async (_: unknown, path: string) => { if (stuck.has(path)) throw new Error("斷線"); objects.delete(path); },
        listObjects: async (_: unknown, prefix: string, limit: number, sort?: { order: string }) => {
            const rows = new Map<string, any>();
            for (const [path, body] of objects) if (path.startsWith(prefix)) { const [top, below] = path.slice(prefix.length).split("/"); rows.set(top, { name: top, size: below ? 0 : body.size, updatedAt: "2020-01-01T00:00:00Z" }); }
            return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name) * (sort?.order === "desc" ? -1 : 1)).slice(0, limit);
        },
    };
    const engine = mountFile("lib/cloud-backup/engine.ts", "runCloudBackup", {
        "../kv-db": { kvGet: (key: string) => state.get(key), kvSet: (key: string, value: string) => state.set(key, value), registerKvMigration() {} }, "../sha256-stream": digest, "./storage-client": storage, "../data-management/idb": idb, "../data-management/serializers": serializers,
        "../data-management/backup": { ...backup, getBackupModules: () => [{ id: "settings", label: "設定", sources: [{ type: "kv", keys: [KEY] }] }], buildSingleSourcePayload: async () => ({ payload: { moduleId: "settings", sources: [kv(kvGet(KEY)!)] }, records: 1, warnings: [] }) },
        "../durable-table": { waitForWrites: async () => 0, ensureNoPendingWrites: async () => undefined }, "../memory-sources-start": sourcesStart,
    }, { window: { location: { origin: "https://example.invalid" } }, navigator: {} }).out as any;
    const save = async (id: string) => { kvSet(KEY, JSON.stringify([row(id)])); const made = await engine.runCloudBackup(config, { force: true }); await new Promise(done => setTimeout(done, 3)); return made.manifestName as string; };
    return { objects, storage, engine, stuck, save, restore: (manifest: string) => engine.restoreFromCloudManifest(config, manifest, { overwrite: true }) };
}

test("雲端恢復走一遍：手機多的那筆還在；沒變的分片照樣沿用不重傳", async () => {
    const c = cloud(), made = await c.save("a"); kvSet(KEY, JSON.stringify([row("b")]));
    assert.deepEqual((await c.restore(made)).errors, []); assert.deepEqual(list().map(item => item.id).sort(), ["a", "b"]);
    kvSet(KEY, JSON.stringify([row("a")])); assert.equal((await c.engine.runCloudBackup(config, { force: true })).uploadedModules, 0);
});

test("雲端少了一片：再備份一次會補傳，恢復得回來", async () => {
    const c = cloud(); await c.save("a"); const part = [...c.objects.keys()].find(path => path.endsWith(".gz"))!; c.objects.delete(part);
    const again = await c.save("a"); assert.ok(c.objects.has(part)); assert.deepEqual((await c.restore(again)).errors, []);
});

test("清舊備份：舊清單刪不掉、或列不出剛寫的那份，底下的檔案都不動；平常會清", async () => {
    const stuck = cloud(), first = await stuck.save("a"); stuck.stuck.add(first); await stuck.save("b"); await stuck.save("c");
    assert.deepEqual((await stuck.restore(first)).errors, []);
    const blind = cloud(), old = await blind.save("a"), real = blind.storage.listObjects;
    blind.storage.listObjects = async (...args) => args[1] === "manifests/" ? [] : real(...args);
    await blind.save("b"); assert.deepEqual((await blind.restore(old)).errors, []);
    const usual = cloud(), gone = await usual.save("a"); await usual.save("b"); await usual.save("c"); assert.equal(usual.objects.has(gone), false);
});

test("備份超過 200 份：最新的還是列在第一個", async () => {
    const c = cloud(); for (let i = 0; i <= 200; i++) c.objects.set(`manifests/${String(i).padStart(3, "0")}.json`, new Blob(["{}"]));
    assert.equal((await c.engine.listCloudManifests(config))[0].name, "manifests/200.json");
});

test("雲端清單收到一半當作失敗，不當成沒有備份；忙線會重試；真的空的回空", async () => {
    const client = (answer: () => Response) => mountFile("lib/cloud-backup/storage-client.ts", "listObjects", { "./config": { CLOUD_BACKUP_BUCKET: "b", normalizeBackupUrl: (url: string) => url } }, { fetch: async () => answer(), setTimeout: (run: () => void, ms: number) => setTimeout(run, ms > 10_000 ? ms : 0) }).out as any;
    await assert.rejects(client(() => new Response("[{")).listObjects(config, "manifests/"), /沒有收完整/);
    let asked = 0; assert.deepEqual(await client(() => ++asked === 1 ? new Response("忙", { status: 503 }) : new Response("[]")).listObjects(config, "manifests/"), []); assert.equal(asked, 2);
});

test("自動備份排隊時關掉、換專案：照現在的設定；上次時間在很久以後的不會永遠不備份", () => {
    const run = (last: string | undefined, change: Record<string, unknown> = {}) => {
        let current = { ...config }, start!: () => void, idle: (() => void) | undefined; const urls: string[] = [];
        const window = { setTimeout: (fn: () => void) => { start = fn; }, setInterval() {}, clearTimeout() {}, clearInterval() {}, addEventListener() {}, removeEventListener() {}, requestIdleCallback: (fn: () => void) => { idle = fn; } };
        mountFile("components/cloud-backup-scheduler.tsx", "CloudBackupScheduler", { "@/lib/cloud-backup/config": { isCloudBackupConfigured: () => true, loadCloudBackupConfig: () => current }, "@/lib/cloud-backup/engine": { loadCloudBackupState: () => ({ lastCreatedAt: last }), runCloudBackup: async (used: any) => { urls.push(used.url); } } }, { window, navigator: { onLine: true } }).render();
        start(); current = { ...current, ...change }; idle?.(); return urls;
    };
    assert.deepEqual(run(undefined), [config.url]); assert.deepEqual(run(new Date().toISOString()), []);
    assert.deepEqual(run(undefined, { enabled: false }), []); assert.deepEqual(run(undefined, { url: "https://new.invalid" }), ["https://new.invalid"]); assert.deepEqual(run("2099-01-01T00:00:00Z"), [config.url]);
});

test("清單裡壞了一格：雲端恢復、合併匯入都不丟手機獨有的，備份的也都回來", async () => {
    const ids = () => list().map(item => item?.id ?? item?.name ?? null);
    const saved = async (rows: unknown[]) => { const c = cloud(); kvSet(KEY, JSON.stringify(rows)); const { manifestName } = await c.engine.runCloudBackup(config, { force: true }); return () => c.restore(manifestName); };
    const whole = await saved([row("雲端")]), broken = await saved([row("雲端"), null]);
    kvSet(KEY, JSON.stringify([row("手機"), null])); assert.deepEqual((await whole()).errors, []); assert.deepEqual(ids(), ["雲端", "手機"]);
    kvSet(KEY, JSON.stringify([row("手機"), row("雲端", { name: "舊" })])); assert.deepEqual((await broken()).errors, []); assert.deepEqual(list().filter(Boolean).map(item => item.name), ["雲端", "手機"]);
    await broken(); assert.deepEqual(list().filter(Boolean).map(item => item.name), ["雲端", "手機"], "再來一次不會變多");
    kvSet(KEY, JSON.stringify([row("手機"), { name: "沒編號" }])); await whole(); assert.deepEqual(ids(), ["雲端", "手機", "沒編號"]); await whole(); assert.deepEqual(ids(), ["雲端", "手機", "沒編號"]);
    // 檔案匯入：合併的補得回來；選覆蓋的照舊整份換掉
    const file = () => zipOf([{ source: kv(JSON.stringify([row("雲端"), null, row("另一筆")])) }], [{ name: name(0), records: 1 }]);
    kvSet(KEY, JSON.stringify([row("手機")])); await backup.importBackupBlob(await file(), ["settings"]); assert.deepEqual(ids(), ["手機", "雲端", "另一筆"]);
    await backup.importBackupBlob(await file(), ["settings"], { overwrite: true }); assert.deepEqual(ids(), ["雲端", null, "另一筆"]);
    // 沒有編號的清單不是一筆一筆的，照舊用備份的
    assert.equal(idb.keepLocalExtras("x", '["a","b"]', '["c"]'), '["c"]'); assert.equal(idb.keepLocalExtras("x", '[{"id":"a"}]', '["c"]'), '["c"]');
    const one = (id: string) => ({ characterId: id }), bind = (rows: unknown[]) => JSON.stringify({ characterBindings: rows });
    assert.deepEqual(JSON.parse(idb.keepLocalExtras("ai_phone_bindings_v1", bind([one("甲"), null]), bind([one("乙")]))).characterBindings, [one("乙"), one("甲")]);
});
