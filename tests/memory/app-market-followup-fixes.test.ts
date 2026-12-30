// 應用市集補修：訂單連按、多人世界書、單人選模型、行程換週、超過 30 天的排程。假資料、假網址
import "./helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as h from "../../lib/custom-app-host-api";
import * as storage from "../../lib/custom-app-storage";
import * as st from "../../lib/settings-storage";
import * as kv from "../../lib/kv-db";
import * as chars from "../../lib/character-storage";
import { applyCustomAppRegistrations } from "../../lib/custom-app-registration";
import { loadWalletState, saveWalletState } from "../../lib/wallet-storage";
import { CHAR, setupStoryMeet } from "./helpers/story-meet-setup";
import "./helpers/fake-idb";

const make = (id: string, assets: Record<string, unknown> = {}) => {
  const manifest = storage.normalizeCustomAppManifest({ id, name: id, version: "1", permissions: ["ai.generate", "world.activate", "wallet.pay", "tasks.schedule"] });
  return { id, name: manifest.name, version: manifest.version, manifest, entryHtml: "<p>ok</p>", permissions: manifest.permissions ?? [], assets, installedAt: "2024-01-01T00:00:00Z", updatedAt: "2024-01-01T00:00:00Z" } as never as Parameters<typeof h.payCustomAppWallet>[0];
};
const asset = (path: string, data: unknown) => ({ [path]: { path, mime: "application/json", dataUrl: "data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(data)) } });
const app = make("shop");
let requests: { model: string; messages: unknown[] }[] = [];

test.before(async () => {
  await setupStoryMeet([]);
  const first = chars.loadCharacters()[0];
  chars.saveCharacters([first, { ...first, id: "b", name: "小雨" }, { ...first, id: "c", name: "小晴" }]);
  st.saveApiConfigs([...st.loadApiConfigs(), { ...st.loadApiConfigs()[0], id: "model2", defaultModel: "model2" }]);
  storage.saveInstalledCustomApps([app], false);
});
test.beforeEach(() => {
  requests = [];
  kv.kvSet("ai_phone_custom_app_world_activations_v1", "[]");
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    requests.push(JSON.parse(String(init?.body)));
    return Response.json({ choices: [{ message: { role: "assistant", content: "好" }, finish_reason: "stop" }] });
  }) as typeof fetch;
});

test("訂單編號只擋幾秒內的連按；付款編號照舊一小時", (t) => {
  let now = Date.parse("2026-03-01T00:00:00Z");
  t.mock.method(Date, "now", () => now);
  saveWalletState({ ...loadWalletState(), balance: 100, transactions: [] });
  const pay = (more: Record<string, unknown>) => h.payCustomAppWallet(app, { amount: 3, ...more });
  const balance = () => loadWalletState().balance;
  for (const key of ["orderId", "relatedOrderId"]) {
    const start = balance();
    pay({ [key]: `order-${key}` });
    pay({ [key]: `order-${key}` });
    now += 3_000;
    assert.equal(pay({ [key]: `order-${key}` }).duplicate, true);
    assert.equal(balance(), start - 3, "連按只扣一次");
    now += 60_000;
    pay({ [key]: `order-${key}` });
    assert.equal(balance(), start - 6, "同一張訂單過一會兒再付要扣");
  }
  const start = balance();
  pay({ paymentId: "p1", orderId: "o9" });
  now += 30 * 60_000;
  pay({ paymentId: "p1", orderId: "o9" });
  assert.equal(balance(), start - 3);
  now += 31 * 60_000;
  pay({ paymentId: "p1", orderId: "o9" });
  assert.equal(balance(), start - 6);
});

const entry = (uid: number, content: string, more: Record<string, unknown> = {}) => ({ uid, key: "", keysecondary: "", content, comment: "", use_regex: false, disable: false, constant: true, position: 1, depth: 4, probability: 100, useProbability: true, role: 0, insertion_order: uid, ...more });
const book = (id: string, entries: unknown[]) => ({ ...st.parseWorldBookFromJson(JSON.stringify({ name: id, entries }), `${id}.json`)!, id });
function addBooks() {
  const base = st.loadWorldBooks().find(item => item.name === "範例世界書")!;
  st.saveWorldBooks([base,
    book("extra", [entry(1, "雪山有神話", { key: "大雪", constant: false }), entry(2, "私密南瓜", { hiddenFromChar: true })]),
    book("other-char", [entry(3, "別人的海螺")]),
    book("other-app", [entry(4, "別家的風鈴")]),
  ]);
  const binding = st.loadBindingConfig();
  binding.appDefaults = { ...binding.appDefaults, "custom_app:else": { worldBookIds: ["other-app"], worldBookMode: "append" }, group_chat: { worldBookIds: ["other-app"], worldBookMode: "append" } };
  binding.characterBindings = [{ characterId: "c", defaults: { worldBookIds: ["other-char"], worldBookMode: "append" }, appOverrides: {} }];
  st.saveBindingConfig(binding);
}
const ask = async (custom: typeof app, multi: boolean, more: Record<string, unknown> = {}) => {
  requests = [];
  const data = { instruction: "寫出雲港的事", ...more };
  if (multi) await h.generateCustomAppGroupText(custom, { characterIds: [CHAR, "b"], ...data });
  else await h.generateCustomAppText(custom, { characterId: CHAR, ...data });
  const sent = requests.filter(item => JSON.stringify(item.messages).includes("寫出雲港的事"));
  assert.equal(sent.length, 1, "只打一次");
  return { text: JSON.stringify(sent[0].messages), model: sent[0].model };
};

test("MK54：多人生成讀得到小應用自己的世界書", async () => {
  addBooks();
  const local = make("books", asset("worldbooks.json", ["東方港口", "夏夜銀河"].map((content, i) => ({ name: i ? "乙" : "甲", entries: [entry(100 + i, content)] }))));
  applyCustomAppRegistrations(local);
  for (const multi of [false, true]) {
    const { text } = await ask(local, multi);
    for (const want of ["東方港口", "夏夜銀河"]) assert.ok(text.includes(want), `${multi} ${want}`);
    for (const no of ["別人的海螺", "別家的風鈴", "雪山有神話"]) assert.ok(!text.includes(no), `${multi} ${no}`);
    assert.ok(!(await ask(local, multi, { profile: { id: "off", label: "off", enableWorldBooks: false } })).text.includes("東方港口"));
  }
});

test("MK50：多人的全部啟用與指定書、情境；隱藏條目不漏", async () => {
  addBooks();
  for (const multi of [false, true]) {
    kv.kvSet("ai_phone_custom_app_world_activations_v1", "[]");
    assert.ok(!(await ask(app, multi, { worldBookIds: ["extra"] })).text.includes("雪山有神話"));
    assert.ok((await ask(app, multi, { worldBookIds: ["extra"], worldContext: "窗外大雪" })).text.includes("雪山有神話"), `情境 ${multi}`);
    h.activateCustomAppWorld(app, { worldBookId: "extra", activateAll: true });
    const { text } = await ask(app, multi);
    assert.ok(text.includes("雪山有神話"), `全開 ${multi}`);
    assert.ok(!text.includes("私密南瓜"));
    assert.ok(!text.includes("別人的海螺"));
  }
});

test("MK47：單人照小應用指定的模型；沒指定照使用者的綁定", async () => {
  for (const multi of [false, true]) {
    assert.equal((await ask(app, multi, { apiConfigId: "model2" })).model, "model2");
    assert.equal((await ask(app, multi)).model, "m");
  }
  const binding = st.loadBindingConfig();
  binding.appDefaults = { ...binding.appDefaults, "custom_app:shop": { apiConfigId: "model2" } };
  st.saveBindingConfig(binding);
  assert.equal((await ask(app, false)).model, "model2");
  assert.equal((await ask(app, false, { configId: "api1" })).model, "m");
});

const row = (owner: string, more: Record<string, unknown> = {}) => ({ ownerType: "user", ownerId: owner, id: "x", date: "2024-02-29", start: "09:00", end: "10:00", title: "出遊", ...more });
const items = (owner: string, date: string) => ((h.readCustomAppCalendar({ ownerType: "user", ownerId: owner, date }).plan as { items: { id: string; agreed?: boolean }[] } | null)?.items ?? []);

test("MK75：同編號行程換週要搬過去；存新的失敗舊的還在", () => {
  h.writeCustomAppCalendar(row("move"));
  h.writeCustomAppCalendar(row("move", { id: "keep", title: "看展" }));
  h.writeCustomAppCalendar(row("other"));
  assert.throws(() => h.writeCustomAppCalendar(row("move", { date: "2024-03-04", end: "08:00" })));
  assert.equal(items("move", "2024-02-29").length, 2);
  h.writeCustomAppCalendar(row("move", { date: "2024-03-04" }));
  assert.deepEqual(items("move", "2024-02-29").map(i => i.id), ["keep"]);
  assert.deepEqual(items("move", "2024-03-04").map(i => i.id), ["x"]);
  assert.equal(items("other", "2024-02-29").length, 1, "別人的同編號不動");
  h.writeCustomAppCalendar(row("move", { date: "2024-02-29" }));
  assert.equal(items("move", "2024-03-04").length, 0);
  assert.equal(items("move", "2024-02-29").length, 2);
});

test("MK95：超過 30 天照原本時間，不提早也不消失", async () => {
  const start = Date.now();
  for (const [id, delayMs] of [["num", 31 * 86400000], ["text", String(400 * 86400000)]] as const) {
    const task = h.scheduleCustomAppTask(app, { id, delayMs, action: { type: "notification", title: "提醒" } });
    assert.ok(Date.parse(task.runAt) >= start + Number(delayMs), id);
  }
  assert.equal(await h.runDueCustomAppTasks(), 0);
  assert.deepEqual(h.loadCustomAppTasks(app.id).map(task => task.status), ["pending", "pending"]);
  const bad = h.scheduleCustomAppTask(app, { id: "huge", delayMs: 1e20, action: { type: "notification", title: "提醒" } });
  assert.equal(bad.status, "failed");
});
