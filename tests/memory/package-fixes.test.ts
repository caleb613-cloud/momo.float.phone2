// 包裹查錯 PA01～PA50：兩段都看、送出前再看一次、結果只寫給現在的單號、兩頁不互蓋、包裹和物流金鑰不進雲端備份。金鑰、單號都是假的。
import "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { POST } from "../../app/api/package-track/route";
import * as cloud from "../../lib/cloud-backup/engine";
import { DEFAULT_CLOUD_BACKUP_CONFIG } from "../../lib/cloud-backup/config";
import { createBackupBlob, importBackupBlob } from "../../lib/data-management/backup";
import * as runs from "../../lib/generation-runs";
import * as kv from "../../lib/kv-db";
import * as store from "../../lib/package-storage";
import * as tracking from "../../lib/package-tracking";
import { mountFile } from "./helpers/mount-file";
import * as localDataSecrets from "../../lib/local-data-secrets";

(globalThis as { FileReader?: unknown }).FileReader ??= class {
  onload: ((event: { target: { result: ArrayBuffer } }) => void) | null = null;
  readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then(result => this.onload?.({ target: { result } })); }
};
(window as { location?: unknown }).location ??= { origin: "http://test" };

const A = "AAA12345", B = "BBB12345", C = "CCC12345", DAY = "2024-02-29T00:00:00.000Z", KEYS = "ai_phone_package_keys_v1", PARCELS = store.PACKAGE_PARCELS_KEY;
type Parcel = store.PackageParcel; type Answer = tracking.TrackParcelResult;
const snap = (n: string, status: store.PackageStatus = "delivered") => ({ provider: "ship24" as const, trackingNumber: n, status, events: [], latestEvent: { time: DAY, description: n }, checkedAt: DAY });
const pkg = (n: string, over: Partial<Parcel> = {}): Parcel => ({ id: n, nickname: `名${n[0]}`, platform: "other", trackingNumber: n, createdAt: DAY, archived: false, snapshots: {}, ...over });
const two = (main: store.PackageStatus | null, last: store.PackageStatus | null) => pkg(A, { lastMileNumber: B, snapshots: { ...(main ? { [A]: snap(A, main) } : {}), ...(last ? { [B]: snap(B, last) } : {}) } });
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
beforeEach(() => { store.saveParcels([]); store.savePackageApiKeys({ ship24: "FAKE-ONE", track17: "" }); });

type El = { type: unknown; props: Record<string, any> };
const walk = (x: any): El[] => Array.isArray(x) ? x.flatMap(walk) : x?.props ? [x, ...walk(x.props.children), ...walk(x.props.rightAction)] : [];
const text = (x: any): string => Array.isArray(x) ? x.map(text).join("") : x?.props ? text(x.props.children) : typeof x === "string" || typeof x === "number" ? String(x) : "";
function page(answer: (n: string) => Answer | Promise<Answer> = n => ({ ok: true, snapshot: snap(n, "in_transit") }), sent: { n: string; key: string }[] = []) {
  const app = mountFile("components/package/package-app.tsx", "PackageApp", {
    "@/lib/package-storage": store, "@/lib/generation-runs": runs, "@/lib/kv-db": kv,
    "@/lib/package-tracking": { ...tracking, trackParcel: async (_: string, n: string, key: string) => { sent.push({ n, key }); return answer(n); } },
  }, { window, document: new EventTarget(), setTimeout: () => 0, clearTimeout: () => {} });
  const all = () => { app.render({ onClose() {} }); return walk(app.render({ onClose() {} })[0]); };
  const button = (label: string) => all().find(n => n.type === "button" && (text(n).trim() === label || n.props["aria-label"] === label))?.props;
  const press = (label: string) => { const b = button(label); assert.ok(b && !b.disabled, `沒有可按的「${label}」`); b.onClick(); };
  const cls = (name: string) => all().filter(n => n.props.className === name);
  const input = (i: number) => all().filter(n => n.type === "input")[i].props;
  all();
  return {
    all, press, button, cls, input, sent, leave: app.leave,
    fill: (i: number, value: string) => input(i).onChange({ target: { value } }),
    submit: () => cls("pkg-form")[0].props.onSubmit({ preventDefault() {} }),
    back: () => all().find(n => n.props.onBack)!.props.onBack(),
    open: (n: string) => { const row = all().find(x => x.type === "button" && ["pkg-row", "pkg-item"].includes(x.props.className) && text(x).includes(`名${n[0]}`)); if (row) row.props.onClick(); else press("物流詳情"); },
    add(n: string, last = "") { press("新增包裹"); this.fill(0, n); this.fill(2, last); this.submit(); },
    notice: () => text(cls("pkg-notice")[0]), errors: () => cls("pkg-error").map(text), state: () => cls("pkg-state")[0].props["data-status"] as string,
  };
}
const held = () => { let finish!: (value: Answer) => void; const wait = new Promise<Answer>(resolve => { finish = resolve; }); return { finish, wait }; };

test("兩段單號：主段送達看台灣段，待取件不漏、排在前面；只有一段和平常的進度照舊", () => {
  store.saveParcels([two("delivered", "pickup"), pkg(C)]);
  const ui = page(); assert.equal(ui.state(), "pickup"); assert.equal(text(ui.cls("pkg-name")[0]), "名A");
  ui.press("查看全部"); assert.deepEqual(ui.cls("pkg-tab").map(text), ["全部 2", "待取件 1", "已完成 0", "已封存 0"]);
  const seen = (main: store.PackageStatus | null, last: store.PackageStatus | null) => store.latestSnapshot(two(main, last))?.status ?? null;
  assert.deepEqual([seen("delivered", null), seen("delivered", "delivered"), seen("in_transit", "pending"), seen("in_transit", "pickup"), seen("in_transit", null), seen(null, "in_transit"), seen("pickup", "in_transit")],
    [null, "delivered", "in_transit", "pickup", "in_transit", "in_transit", "pickup"]);
  assert.equal(store.latestSnapshot(pkg(A, { snapshots: { [A]: snap(A) } }))?.status, "delivered");
});

test("單號像 toString 也打得開；兩格一樣的不能存，以前存的照樣改得了名稱、只查一次", async () => {
  const ui = page(); ui.add("toString"); assert.doesNotThrow(() => ui.all()); assert.equal(ui.state(), "unknown");
  ui.back(); ui.add(A, "  AAA 12345 "); assert.match(ui.errors()[0], /兩組單號一樣/); assert.equal(store.loadParcels().length, 1);
  store.saveParcels([pkg(A, { lastMileNumber: A })]);
  const old = page(); old.press("物流詳情"); old.press("編輯"); old.fill(1, "外套"); old.submit(); assert.equal(store.loadParcels()[0].nickname, "外套");
  old.back(); old.press("全部更新"); await settle(); assert.equal(old.sent.length, 1);
});

test("兩件共用同一個單號：只查一次，兩件都更新", async () => {
  store.saveParcels([pkg(A), pkg(A, { id: "x" })]);
  const ui = page(); ui.press("全部更新"); await settle();
  assert.equal(ui.sent.length, 1); assert.deepEqual(store.loadParcels().map(p => p.snapshots[A]?.status), ["in_transit", "in_transit"]); assert.equal(ui.notice(), "2 個包裹已更新。");
});

test("每個單號各記各的失敗原因：另一段成功不會抹掉；自己查到了才拿掉", async () => {
  store.saveParcels([pkg(A, { lastMileNumber: B })]); let bad = true;
  const ui = page(n => n === A && bad ? { ok: false, error: "主段失敗" } : { ok: true, snapshot: snap(n, "in_transit") });
  ui.press("全部更新"); await settle(); assert.match(ui.notice(), /0 個已更新，1 個沒更新到/);
  ui.press("物流詳情"); assert.deepEqual(ui.errors(), ["主要物流單號：主段失敗"]);
  bad = false; ui.press("更新（Ship24）"); await settle(); assert.deepEqual(ui.errors(), []);
});

test("查到一半改了單號：舊單號的失敗、成功都不寫到新單號上", async () => {
  for (const late of [{ ok: false, error: "舊號失敗" }, { ok: true, snapshot: snap(A) }] as Answer[]) {
    store.saveParcels([pkg(A)]); const { finish, wait } = held();
    const ui = page(n => n === A ? wait : { ok: false, error: "新號失敗" });
    ui.press("物流詳情"); ui.press("更新（Ship24）"); await settle();
    ui.press("編輯"); ui.fill(0, C); ui.submit(); ui.press("更新（Ship24）"); await settle();
    finish(late); await settle();
    assert.deepEqual(ui.errors(), ["新號失敗"]); assert.deepEqual(store.loadParcels()[0].snapshots, {});
  }
});

test("全部更新到一半：刪掉的、改了單號的不送舊單號，也不算已更新；拿掉金鑰後面都不送", async () => {
  for (const [what, said] of [["刪除", /1 個已更新，1 個剛改過單號或刪掉了，沒有更新/], ["改號", /1 個已更新，1 個剛改過單號或刪掉了，沒有更新/], ["金鑰", /1 個已更新，金鑰拿掉了，剩下 1 個沒有查/]] as const) {
    store.saveParcels([pkg(A), pkg(B)]); store.savePackageApiKeys({ ship24: "FAKE-ONE", track17: "FAKE-TWO" }); const { finish, wait } = held();
    const ui = page(n => n === A ? wait : { ok: true, snapshot: snap(n) });
    ui.press("全部更新"); await settle(); assert.deepEqual(ui.sent.map(x => x.n), [A]);
    if (what === "金鑰") { ui.press("查看全部"); ui.cls("pkg-row")[0].props.onClick(); ui.fill(0, ""); ui.press("儲存金鑰"); }
    else { ui.open(B); if (what === "刪除") { ui.press("刪除"); ui.press("確定刪除"); } else { ui.press("編輯"); ui.fill(0, C); ui.submit(); } }
    finish({ ok: true, snapshot: snap(A) }); await settle();
    assert.deepEqual(ui.sent.map(x => x.n), [A], what); assert.match(ui.notice(), said, what);
  }
  // 平常：中途換了一把金鑰，後面用新的
  store.saveParcels([pkg(A), pkg(B)]); store.savePackageApiKeys({ ship24: "FAKE-ONE", track17: "" }); const { finish, wait } = held();
  const ui = page(n => n === A ? wait : { ok: true, snapshot: snap(n) });
  ui.press("全部更新"); await settle(); store.savePackageApiKeys({ ship24: "FAKE-NEW", track17: "" }); finish({ ok: true, snapshot: snap(A) }); await settle();
  assert.deepEqual(ui.sent.map(x => x.key), ["FAKE-ONE", "FAKE-NEW"]); assert.equal(ui.notice(), "2 個包裹已更新。");
});

test("查的時候刪掉：不寫回來，也不說更新成功；正在查的不說失敗", async () => {
  store.saveParcels([pkg(A)]); const one = held(), ui = page(() => one.wait);
  ui.press("全部更新"); await settle(); ui.press("物流詳情"); ui.press("刪除"); ui.press("確定刪除"); one.finish({ ok: true, snapshot: snap(A) }); await settle();
  assert.deepEqual(store.loadParcels(), []); assert.equal(ui.notice(), "1 個剛改過單號或刪掉了，沒有更新。");
  store.saveParcels([pkg(A)]); const wait = held(), busy = page(() => wait.wait);
  busy.press("物流詳情"); busy.press("更新（Ship24）"); await settle(); busy.back(); busy.press("全部更新"); await settle();
  assert.equal(busy.notice(), "1 個正在查，等它查完就好。"); wait.finish({ ok: true, snapshot: snap(A) }); await settle(); assert.equal(busy.sent.length, 1);
});

test("失敗說明：人在別件的頁面時寫明是哪一件；就在那一件時不多寫", async () => {
  store.saveParcels([pkg(A), pkg(B)]); const { finish, wait } = held(), ui = page(n => n === A ? wait : { ok: false, error: "查詢失敗" });
  ui.open(A); ui.press("更新（Ship24）"); await settle(); ui.back(); ui.open(B); ui.all(); finish({ ok: false, error: "查詢失敗" }); await settle();
  assert.equal(ui.notice(), "「名A」查詢失敗"); ui.press("更新（Ship24）"); await settle(); assert.equal(ui.notice(), "查詢失敗");
});

test("兩個畫面：各自新增的都在；一邊刪掉的，另一邊新增時不會回來", () => {
  const a = page(), b = page(); a.add(A); b.add(B); assert.deepEqual(store.loadParcels().map(p => p.trackingNumber), [B, A]);
  store.saveParcels([pkg(A)]); const c = page(), d = page(); c.press("物流詳情"); c.press("刪除"); c.press("確定刪除"); d.add(B);
  assert.deepEqual(store.loadParcels().map(p => p.trackingNumber), [B]);
});

test("改到一半的內容一件一份；取消就清掉", () => {
  store.saveParcels([pkg(A), pkg(B)]); const ui = page();
  for (const n of [A, B]) { ui.open(n); ui.press("編輯"); ui.fill(1, `草稿${n}`); ui.back(); ui.back(); }
  ui.open(A); ui.press("編輯"); assert.equal(ui.input(1).value, `草稿${A}`); ui.press("取消"); ui.press("編輯"); assert.equal(ui.input(1).value, "名A");
});

test("金鑰頁：再打開一律遮住；太長的不存、原本的還在；剛好 200 個字存得進去", () => {
  const ui = page(); ui.press("設定查詢金鑰"); ui.press("顯示"); assert.equal(ui.input(0).type, "text"); ui.press("取消"); ui.press("設定查詢金鑰"); assert.equal(ui.input(0).type, "password");
  ui.fill(0, "x".repeat(201)); ui.press("儲存金鑰"); assert.match(ui.notice(), /太長/); assert.ok(!ui.notice().includes("xxx")); assert.equal(store.loadPackageApiKeys().ship24, "FAKE-ONE"); assert.equal(ui.input(0).value.length, 201);
  ui.fill(0, "x".repeat(200)); ui.press("儲存金鑰"); assert.equal(store.loadPackageApiKeys().ship24.length, 200);
});

async function route(replies: (unknown | Error | Response)[], provider = "ship24", apiKey = "FAKE-ONE") {
  const before = globalThis.fetch; let sent = 0;
  globalThis.fetch = (async () => { sent += 1; const item = replies.shift(); if (item instanceof Error) throw item; return item instanceof Response ? item : Response.json(item); }) as typeof fetch;
  try { return { ...await (await POST({ json: async () => ({ provider, trackingNumber: A, apiKey }) } as never)).json(), sent } as { ok: boolean; error: string; snapshot: store.PackageTrackingSnapshot; sent: number }; } finally { globalThis.fetch = before; }
}
const event = (description: string, timestamp: string) => ({ description, timestamp });

test("轉發：看不懂的回覆算失敗；沒給階段就不猜；時間只收真的日期", async () => {
  assert.match((await route([new Response("<html>")])).error, /格式無法解析/);
  assert.equal((await route([{ data: { events: [event("訂單成立", DAY)] } }])).snapshot.status, "unknown");
  assert.equal((await route([{ data: { shipment: { statusMilestone: "in_transit" }, events: [event("運送", DAY)] } }])).snapshot.status, "in_transit");
  const time = async (value: string) => (await route([{ data: { events: [event("到店", value)] } }])).snapshot.latestEvent!.time;
  for (const bad of ["0", "1000", "2025-02-29T00:00:00Z", "2024-04-31", "壞"]) assert.equal(await time(bad), null, bad);
  for (const good of [DAY, "2024-02-29T08:00:00+08:00", "2024/02/29 08:00:00 GMT+0800", "Feb 29, 2024 00:00 GMT"]) assert.equal(await time(good), DAY, good);
});

test("轉發：17TRACK 沒快照又斷線算失敗；有快照就沿用", async () => {
  const none = { code: 0, data: { accepted: [] } };
  const lost = await route([{ code: 0 }, none, new Error("socket hang up")], "17track"); assert.equal(lost.ok, false); assert.match(lost.error, /沒有回應/);
  const kept = await route([{ code: 0 }, { code: 0, data: { accepted: [{ number: A, track_info: { carrier: "甲" } }] } }, new Error("斷線")], "17track"); assert.equal(kept.ok, true);
});

test("金鑰太長說得清楚；對方把金鑰寫在錯誤裡也不會帶回來", async () => {
  const long = await route([], "ship24", "q".repeat(201)); assert.match(long.error, /太長（最多 200/); assert.equal(long.sent, 0);
  assert.match((await route([], "ship24", "")).error, /尚未設定/);
  const echo = await route([Response.json({ message: "bad key FAKE-ONE here" }, { status: 500 })]); assert.ok(!JSON.stringify(echo).includes("FAKE-ONE")); assert.match(echo.error, /bad key （金鑰） here/);
});

test("空白的快照不算查到：舊的那份不會被蓋掉", async () => {
  const before = globalThis.fetch;
  try { globalThis.fetch = (async () => Response.json({ ok: true, snapshot: {} })) as typeof fetch; assert.equal((await tracking.trackParcel("ship24", A, "k")).ok, false); } finally { globalThis.fetch = before; }
});

// ── 備份：只換掉網路，備份引擎照跑 ──
const config = { ...DEFAULT_CLOUD_BACKUP_CONFIG, url: "https://example.invalid", key: "stub", keepCount: 2 };
const bucket = new Map<string, Blob>();
async function withBucket<T>(run: () => Promise<T>): Promise<T> {
  const before = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { method?: string; body?: BlobPart } = {}) => {
    const path = decodeURIComponent(String(url)).split("/ai-phone-backup/")[1]?.split("?")[0];
    if (/\/object\/list\//.test(url)) { const { prefix } = JSON.parse(String(init.body)); return Response.json([...bucket].filter(([key]) => key.startsWith(prefix)).map(([key, blob]) => ({ name: key.slice(prefix.length), metadata: { size: blob.size }, updated_at: new Date().toISOString() }))); }
    if (!path) return Response.json({});
    if (init.method === "POST" || init.method === "PUT") { bucket.set(path, new Blob([init.body!])); return Response.json({}); }
    const blob = bucket.get(path); return blob ? new Response(blob) : new Response("", { status: 404 });
  }) as unknown as typeof fetch;
  try { return await run(); } finally { globalThis.fetch = before; }
}
const uploaded = async () => (await Promise.all([...bucket].map(async ([path, blob]) => { const bytes = new Uint8Array(await blob.arrayBuffer()); return path.endsWith(".gz") ? gunzipSync(bytes).toString("utf8") : new TextDecoder().decode(bytes); }))).join("\n");

test("雲端備份不帶包裹和物流金鑰，別的設定照帶；還原這份不會動到手機上的", async () => {
  bucket.clear(); store.saveParcels([pkg(A, { nickname: "合成外套" })]); kv.kvSet("ai_phone_package_unreadable_v1", JSON.stringify({ x: "合成舊檔" })); kv.kvSet("float_length_limits_v1", '{"probe":1}');
  await withBucket(() => cloud.runCloudBackup(config, { force: true }));
  const all = await uploaded();
  for (const secret of ["FAKE-ONE", A, "合成外套", "合成舊檔", PARCELS, KEYS]) assert.ok(!all.includes(secret), secret === "FAKE-ONE" ? "帶到了金鑰" : secret);
  assert.ok(all.includes("float_length_limits_v1"));
  store.saveParcels([pkg(B)]); kv.kvSet("float_length_limits_v1", '{"probe":2}');
  const result = await withBucket(() => cloud.restoreFromCloudManifest(config, [...bucket.keys()].find(key => key.startsWith("manifests/"))!, { overwrite: true }));
  assert.deepEqual(result.errors, []); assert.equal(kv.kvGet("float_length_limits_v1"), '{"probe":1}');
  assert.deepEqual(store.loadParcels().map(p => p.id), [B]); assert.equal(store.loadPackageApiKeys().ship24, "FAKE-ONE");
});

test("本機匯出的檔案照樣帶著，還原得回來（舊備份也是走這條）", async () => {
  store.saveParcels([pkg(A, { nickname: "合成外套" })]);
  const { blob } = await createBackupBlob(["settings"]);
  store.saveParcels([]); store.savePackageApiKeys({ ship24: "", track17: "" });
  await importBackupBlob(blob, ["settings"], { overwrite: true });
  assert.equal(store.loadParcels()[0].nickname, "合成外套"); assert.equal(store.loadPackageApiKeys().ship24, "FAKE-ONE");
});

test("角色翻本機資料時，物流金鑰是遮住的，單號照樣看得到", () => {
  const clean = mountFile("lib/local-data-fs.ts", "sanitizeValue", { "./local-data-secrets": localDataSecrets }).out.sanitizeValue as (value: unknown) => unknown;
  assert.deepEqual(clean({ ship24: "FAKE-ONE", track17: "FAKE-TWO", provider: "ship24", trackingNumber: A }), { ship24: "***", track17: "***", provider: "ship24", trackingNumber: A });
});

test("別頁換了單號：舊的編輯頁只改名稱，新單號和查到的進度都留著；兩邊都改的照最後存的", () => {
  store.saveParcels([pkg(A)]); const old = page(), other = page();
  old.press("物流詳情"); old.press("編輯"); old.fill(1, "外套");
  other.press("物流詳情"); other.press("編輯"); other.fill(0, C); other.submit(); store.patchParcel(A, p => ({ ...p, snapshots: { [C]: snap(C) } }));
  old.submit(); let saved = store.loadParcels()[0]; assert.deepEqual([saved.nickname, saved.trackingNumber, Object.keys(saved.snapshots)], ["外套", C, [C]]);
  old.press("編輯"); old.fill(0, B); store.patchParcel(A, p => ({ ...p, nickname: "別頁改的" })); old.submit();
  saved = store.loadParcels()[0]; assert.deepEqual([saved.nickname, saved.trackingNumber, saved.snapshots], ["別頁改的", B, {}]);
  // 打到一半返回再進來：還是跟第一次打開時比
  old.press("編輯"); old.fill(1, "圍巾"); old.back(); store.patchParcel(A, p => ({ ...p, trackingNumber: A })); old.press("編輯"); old.submit();
  saved = store.loadParcels()[0]; assert.deepEqual([saved.nickname, saved.trackingNumber], ["圍巾", A]);
});

test("PZ01 沒查到以後只改名稱：原因留著；換了單號才清掉", async () => {
  store.saveParcels([pkg(A)]); const ui = page(() => ({ ok: false, error: "查不到包裹" }) as Answer);
  ui.press("物流詳情"); store.patchParcel(A, p => ({ ...p, numberErrors: { [A]: "查不到包裹" } }));
  ui.press("編輯"); ui.fill(1, "外套"); ui.submit(); assert.deepEqual(store.loadParcels()[0].numberErrors, { [A]: "查不到包裹" });
  ui.press("編輯"); ui.fill(0, B); ui.submit(); assert.equal(store.loadParcels()[0].numberErrors, undefined);
});

test("PZ02 兩件同單號，等的時候第二件換了單號：不說兩個都更新了", async () => {
  store.saveParcels([pkg(A), pkg(A, { id: "x" })]); let open!: () => void;
  const ui = page(n => new Promise<Answer>(done => { open = () => done({ ok: true, snapshot: snap(n, "in_transit") }); }));
  ui.press("全部更新"); await settle(); store.patchParcel("x", p => ({ ...p, trackingNumber: C })); open(); await settle();
  assert.equal(ui.sent.length, 1); assert.match(ui.notice(), /1 個已更新，1 個剛改過單號/); assert.deepEqual(store.loadParcels().find(p => p.id === "x")!.snapshots, {});
});

// ── 標「低」的（2026-12-29） ──
test("補上台灣段單號：原本那一段查過的留著；換掉的那一段才清", () => {
  store.saveParcels([pkg(A, { snapshots: { [A]: snap(A, "in_transit") }, numberErrors: { [A]: "剛才沒查到" } })]); const ui = page(); ui.open(A); ui.press("編輯"); ui.fill(2, B); ui.submit();
  let now = store.loadParcels()[0]; assert.equal(now.lastMileNumber, B); assert.equal(now.snapshots[A]?.status, "in_transit"); assert.deepEqual(now.numberErrors, { [A]: "剛才沒查到" });
  ui.press("編輯"); ui.fill(0, C); ui.submit(); now = store.loadParcels()[0]; assert.deepEqual([now.trackingNumber, Object.keys(now.snapshots), now.numberErrors], [C, [], undefined]);
});

test("17TRACK 新版的狀態寫法：到取件點、配送中、投遞失敗、已收到資料都認得", async () => {
  const before = globalThis.fetch;
  try {
    for (const [status, mine] of [["AvailableForPickup", "pickup"], ["OutForDelivery", "out_for_delivery"], ["DeliveryFailure", "exception"], ["InfoReceived", "pending"], ["InTransit", "in_transit"], ["Delivered", "delivered"]]) {
      globalThis.fetch = (async () => new Response(JSON.stringify({ code: 0, data: { accepted: [{ number: A, track_info: { latest_status: { status }, latest_event: { description: "x" } } }], rejected: [] } }))) as typeof fetch;
      const got = await (await POST({ json: async () => ({ provider: "17track", trackingNumber: A, apiKey: "FAKE" }) } as never)).json(); assert.equal(got.snapshot?.status, mine, status);
    }
  } finally { globalThis.fetch = before; }
});
