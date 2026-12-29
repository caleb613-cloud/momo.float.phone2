// 應用市集：宿主的行事曆、錢包、排程、通知、錄音。假資料、假麥克風
import "./helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as h from "../../lib/custom-app-host-api";
import { readCustomAppCollection, saveInstalledCustomApps, uninstallCustomApp, writeCustomAppCollection } from "../../lib/custom-app-storage";
import { loadWalletState, saveWalletState } from "../../lib/wallet-storage";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";

const TASKS = "ai_phone_custom_app_tasks_v1";
const make = (id: string, installedAt = "2024-01-01T00:00:00Z") => ({ id, name: "小市集", version: "1.0.0", entryHtml: "<p>hi</p>", permissions: ["tasks.schedule", "wallet.pay", "notifications.write", "app.data.write"], manifest: { id, name: "小市集", version: "1.0.0" }, assets: {}, installedAt, updatedAt: installedAt }) as never as Parameters<typeof h.payCustomAppWallet>[0];
const app = make("shop"), other = make("other");
test.beforeEach(() => {
  for (const key of ["tasks", "notifications", "badges"]) kvRemove(`ai_phone_custom_app_${key}_v1`);
  saveInstalledCustomApps([app, other], false);
  saveWalletState({ ...loadWalletState(), balance: 100, transactions: [] });
});
const balance = () => loadWalletState().balance;
const pay = (amount: unknown, more: Record<string, unknown> = {}) => h.payCustomAppWallet(app, { amount, ...more });
const row = (id: string, more: Record<string, unknown> = {}) => ({ ownerType: "user", ownerId: id, id: "x", date: "2024-02-29", start: "09:00", end: "10:00", title: "出遊", ...more });
const items = (owner: string, date = "2024-02-29") => (h.readCustomAppCalendar({ ownerType: "user", ownerId: owner, date }).plan as { items: unknown[] } | null)?.items.length ?? 0;
const add = (id: string, more: Record<string, unknown> = {}) => h.scheduleCustomAppTask(app, { id, runAt: "2024-01-01T00:00:00Z", action: { type: "notification", title: "提醒" }, ...more });
const tasks = () => h.loadCustomAppTasks(app.id);

test("AP1–3、MK71：假日期、反向時間、缺日期都擋；讀取時假週首退回用日期算", () => {
  for (const bad of [{ date: "2025-02-29" }, { end: "08:00" }, { date: " " }, { date: undefined }]) assert.throws(() => h.writeCustomAppCalendar(row("bad", bad)));
  assert.equal(h.readCustomAppCalendar(row("bad", { weekStart: "2025-99-99" })).weekStart, "2024-02-26");
});
test("MK72、73、78：週首照行程日期；假週首或假日期不動到任何一週", () => {
  h.writeCustomAppCalendar(row("a", { weekStart: "2024-02-28" }));
  assert.equal(items("a"), 1);
  h.writeCustomAppCalendar({ ownerType: "user", ownerId: "b", item: row("b") });
  assert.equal(items("b"), 1);
  for (const bad of [{ weekStart: "2025-02-29" }, { date: "2025-02-29" }]) assert.throws(() => h.writeCustomAppCalendar(row("a", { ...bad, operation: "replace", items: [] })));
  assert.equal(items("a"), 1);
  h.writeCustomAppCalendar({ ownerType: "user", ownerId: "c", items: [row("c")] });
  assert.equal(items("c"), 1, "沒給週首的整週替換照行程日期放");
});
test("MK74、76：items 不是清單或撞號就保留原週；一模一樣的併成一筆", () => {
  h.writeCustomAppCalendar(row("d"));
  for (const bad of [{}, "x", undefined]) assert.throws(() => h.writeCustomAppCalendar(row("d", { operation: "replace", items: bad })));
  assert.throws(() => h.writeCustomAppCalendar(row("d", { operation: "replace", items: [row("d"), row("d", { title: "別的" })] })));
  assert.throws(() => h.writeCustomAppCalendar(row("d", { operation: "replace", items: [row("d", { date: "2024-03-05" })] })));
  assert.equal(items("d"), 1);
  h.writeCustomAppCalendar(row("d", { operation: "replace", items: [row("d"), row("d")] }));
  assert.equal(items("d"), 1);
  h.writeCustomAppCalendar(row("d", { operation: "replace", items: [] }));
  assert.equal(items("d"), 0);
});
test("MK79–82：黏在一起的數字不扣；千分位、全形、帶幣別照舊", () => {
  for (const bad of ["1,2", "1\n2", "1元2", "1 2", "12,34", ""]) assert.equal(pay(bad).ok, false, JSON.stringify(bad));
  assert.equal(balance(), 100);
  for (const good of ["５", "¥ 5", "￥5元", "5.00", 5]) assert.equal(pay(good).ok, true, String(good));
  assert.equal(balance(), 75);
});
test("MK83：同編號同金額只扣一次；沒給編號、別的金額、別的 App、沒付成功的照常", () => {
  const first = pay(3, { orderId: "o1" }), again = pay(3, { orderId: "o1" });
  assert.equal(balance(), 97);
  assert.equal(again.ok, true);
  assert.deepEqual(again.transaction, first.transaction);
  pay(3); pay(3); pay(4, { orderId: "o1" }); h.payCustomAppWallet(other, { amount: 3, orderId: "o1" });
  assert.equal(balance(), 84);
  assert.equal(pay(200, { orderId: "o2" }).ok, false);
  saveWalletState({ ...loadWalletState(), balance: 300 });
  assert.equal(pay(200, { orderId: "o2" }).ok, true);
  assert.equal(balance(), 100);
});
test("MK85–87：付款或更新沒做成就是失敗，走失敗通知", async () => {
  add("bill", { action: { type: "wallet.pay", amount: 101 }, onSuccess: { type: "notification", title: "已付款" }, onFailure: { type: "notification", title: "未付款" } });
  add("db", { action: { type: "db.update", collection: "work", id: "absent", patch: { title: "新" } } });
  await h.runDueCustomAppTasks();
  assert.deepEqual(tasks().map(task => task.status), ["failed", "failed"]);
  assert.deepEqual(h.loadCustomAppNotifications().map(item => item.title), ["未付款"]);
});
test("db.update 的中文表名跟 db.* 同一套：不混到別張表，舊表資料讀得到且不改", () => {
  writeCustomAppCollection(app.id, "_", [{ id: "1", title: "舊" }]);
  assert.equal(h.updateCustomAppDataRecord(app, { collection: "訂單", id: "1", patch: { title: "新" } })?.title, "新");
  assert.equal(readCustomAppCollection(app.id, "_")[0].title, "舊");
  assert.equal(readCustomAppCollection(app.id, "u~8a02-55ae")[0].title, "新");
  assert.equal(h.updateCustomAppDataRecord(app, { collection: "訂單", id: "none", patch: {} }), null);
});
test("MK88、89：超過 500 只丟舊的已結束紀錄", () => {
  const base = add("base");
  for (const status of ["pending", "done"]) {
    kvSet(TASKS, JSON.stringify(Array.from({ length: 500 }, (_, i) => ({ ...base, status, id: `old${i}` }))));
    add("new");
    assert.equal(tasks()[0].id, "new");
    assert.equal(tasks().length, status === "pending" ? 501 : 500);
  }
  kvSet(TASKS, JSON.stringify(Array.from({ length: 2000 }, (_, i) => ({ ...base, id: `p${i}` }))));
  assert.throws(() => add("new"), /2000/);
});
test("MK90、91：同編號重排後，舊的那次不執行、做完也不寫到新的身上", async () => {
  add("later"); add("first");
  await h.runDueCustomAppTasks(() => { h.cancelCustomAppTask(app.id, "later"); add("later", { runAt: "2099-01-01T00:00:00Z" }); add("first", { runAt: "2099-01-01T00:00:00Z" }); });
  assert.deepEqual(tasks().map(task => task.status), ["pending", "pending"]);
  assert.equal(h.loadCustomAppNotifications().length, 1);
});
test("MK92：執行中解除安裝，後面的步驟和失敗補救都不做", async () => {
  add("old", { action: [{ type: "notification", title: "一" }, { type: "wallet.pay", amount: 4 }], onFailure: { type: "wallet.pay", amount: 4 } });
  await h.runDueCustomAppTasks(() => uninstallCustomApp(app.id));
  assert.equal(balance(), 100);
  assert.equal(tasks()[0].status, "failed");
});
test("MK94、96：看不懂的時間記成失敗、不執行；取消用原本的編號就行", async () => {
  const bad = add("bad", { runAt: "不是時間" });
  assert.equal(bad.status, "failed"); assert.match(bad.lastError ?? "", /runAt/);
  add("ABC"); assert.equal(h.cancelCustomAppTask(app.id, ""), false); assert.equal(h.cancelCustomAppTask(app.id, "ABC"), true);
  assert.equal(Date.parse(add("num", { runAt: Date.UTC(2099, 0, 1) }).runAt), Date.UTC(2099, 0, 1));
  assert.ok(add("none", { runAt: undefined }).runAt);
});
test("MK97、98：標已讀只回自己的；空白 id 一則都不標", () => {
  h.createCustomAppNotification(other, { title: "別家" });
  h.createCustomAppNotification(app, { id: "One" }); h.createCustomAppNotification(app, { id: "two" });
  assert.ok(h.markCustomAppNotificationsRead(app.id, "").every(item => !item.readAt));
  const marked = h.markCustomAppNotificationsRead(app.id, "One");
  assert.ok(marked.every(item => item.appId === app.id));
  assert.equal(marked.filter(item => item.readAt).length, 1);
  assert.ok(h.markCustomAppNotificationsRead(app.id).every(item => item.readAt));
  assert.ok(!h.loadCustomAppNotifications(other.id)[0].readAt);
});

async function mic(run: (starts: { stop(): void }[], stopped: () => number) => Promise<void>) {
  const starts: Fake[] = []; let stopped = 0;
  class Fake { static isTypeSupported() { return false; } onstop?: () => void; start() { starts.push(this); } stop() { this.onstop?.(); } }
  const replace = (obj: object, key: string, value: unknown) => { const old = Object.getOwnPropertyDescriptor(obj, key); Object.defineProperty(obj, key, { configurable: true, value }); return () => { if (old) Object.defineProperty(obj, key, old); else delete (obj as Record<string, unknown>)[key]; }; };
  const undo = [replace(globalThis, "MediaRecorder", Fake), replace(navigator, "mediaDevices", { getUserMedia: async () => ({ getTracks: () => [{ stop: () => { stopped += 1; } }] }) }), replace(window, "setTimeout", () => 1), replace(window, "clearTimeout", () => {})];
  try { await run(starts, () => stopped); } finally { for (const restore of undo) restore(); }
}
const tick = () => new Promise(resolve => setImmediate(resolve));
test("MK145、146：等麥克風許可時連按只開一個；按停止就不開，之後還能再錄", async () => {
  await mic(async (starts, stopped) => {
    const first = h.recordCustomAppSpeech({});
    const twice = assert.rejects(h.recordCustomAppSpeech({}), /進行中/);
    const cancelled = assert.rejects(first, /取消/);
    assert.equal(h.stopCustomAppRecording().ok, true); // 許可還沒回來
    await twice; await cancelled;
    const next = h.recordCustomAppSpeech({});
    await tick();
    assert.equal(starts.length, 1, "取消掉的那次許可回來也不開錄");
    assert.equal(stopped(), 1);
    await assert.rejects(h.recordCustomAppSpeech({}), /進行中/);
    h.stopCustomAppRecording();
    await assert.rejects(next, /沒有錄到聲音/);
    assert.equal(h.stopCustomAppRecording().ok, false);
  });
});
