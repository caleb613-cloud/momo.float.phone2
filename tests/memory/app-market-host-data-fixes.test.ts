// 應用市集宿主的生成與資料：收回原文、工具參數、世界書、分類、卡片、對話讀取。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as chat from "../../lib/chat-storage";
import * as h from "../../lib/custom-app-host-api";
import * as apps from "../../lib/custom-app-storage";
import * as kv from "../../lib/kv-db";
import * as st from "../../lib/settings-storage";
import { saveRestTools } from "../../lib/tool-storage";
import { setupStoryMeet, CHAR } from "./helpers/story-meet-setup";
import "./helpers/fake-idb";

const manifest = apps.normalizeCustomAppManifest({
  id: "data-fix", name: "data-fix", version: "1",
  permissions: ["ai.generate", "ai.chat", "ai.classify", "chat.read", "chat.tools", "world.activate"],
  promptProfiles: [{ id: "current", history: "current_session" }, { id: "limit", history: "recent" }],
});
const app = { id: "data-fix", name: "data-fix", version: "1", manifest, entryHtml: "<p>ok</p>", permissions: manifest.permissions ?? [], assets: {}, installedAt: "2024-02-29T00:00:00Z", updatedAt: "2024-02-29T00:00:00Z" };

let sent: Array<{ messages: unknown[] }> = [];
let reply = "好";
test.before(async () => {
  await kv.hydrateKvDb().catch(() => {});
  await st.ensureSettingsStorageHydrated().catch(() => {});
  await setupStoryMeet([]);
  await chat.hydrateChatStorage().catch(() => {});
});
test.beforeEach(() => {
  sent = [];
  reply = "好";
  globalThis.fetch = async (_, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ choices: [{ message: { role: "assistant", content: reply }, finish_reason: "stop" }] });
  };
});

const ask = async (data: Record<string, unknown>) => {
  await h.generateCustomAppText(app, { characterId: CHAR, instruction: "寫一段近況", ...data });
  return JSON.stringify(sent[0].messages);
};
const classify = async (answer: string, labels: string[]) => {
  reply = answer;
  return (await h.runCustomAppAiClassify(app, { text: "內容", labels })).label;
};

test("收回前讀到的原文，沒帶旗標也不送", async () => {
  const message = h.sendCustomAppTextMessage(app, { characterId: CHAR, content: "紫色玻璃瓶" });
  chat.retractChatMessage(message.messageId);
  const text = await ask({ appMessages: [{ id: message.messageId, role: "user", content: "紫色玻璃瓶" }] });
  assert.ok(!text.includes("紫色玻璃瓶"));
});

test("ai.chat 不送帶收回旗標的訊息", async () => {
  await h.runCustomAppAiChat(app, { messages: [{ role: "user", content: "銀色鈕扣", isRetracted: true }, { role: "user", content: "天氣" }] });
  assert.ok(!JSON.stringify(sent[0].messages).includes("銀色鈕扣"));
});

test("開著工具時，JSON 字串的工具參數要還原", async () => {
  saveRestTools([{ id: "t1", name: "記錄", description: "記一筆", parameterSchema: "{}", enabled: true, method: "GET", url: "https://example.invalid/x", headers: {}, createdAt: 1, updatedAt: 1 } as never]);
  try {
    const text = await ask({
      tools: true,
      appMessages: [
        { role: "assistant", content: "早安", nativeToolCalls: [{ id: "c1", name: "記錄", arguments: '{"item":"海星"}' }] },
        { role: "tool", nativeToolResult: { toolCallId: "c1", name: "記錄", content: "已收到" } },
      ],
    });
    assert.ok(text.includes("海星"));
  } finally {
    saveRestTools([]);
  }
});

test("解不開的工具參數字串要拒絕", async () => {
  await assert.rejects(ask({ appMessages: [{ role: "assistant", content: "", nativeToolCalls: [{ id: "c1", name: "記錄", arguments: "海星{" }] }] }), /JSON/);
  assert.equal(sent.length, 0);
});

test("限定本對話時沒帶 sessionId 的歷史照樣帶", async () => {
  const text = await ask({ profileId: "current", appMessages: [{ role: "user", content: "窗邊的紙飛機" }] });
  assert.ok(text.includes("窗邊的紙飛機"));
});

test("historyLimit 沒給或給 1 時行為照舊", async () => {
  const appMessages = [{ role: "user", content: "第一頁樂譜" }, { role: "user", content: "第二頁樂譜" }];
  const one = await ask({ profileId: "limit", historyLimit: 1, appMessages });
  assert.ok(one.includes("第二頁樂譜") && !one.includes("第一頁樂譜"));
  sent = [];
  const all = await ask({ profileId: "limit", appMessages });
  assert.ok(all.includes("第一頁樂譜"));
});

test("分類：大小寫、引號、清單外", async () => {
  assert.equal(await classify("Positive.", ["positive", "negative"]), "positive");
  assert.equal(await classify("「不同意」", ["同意", "不同意"]), "不同意");
  assert.equal(await classify("我選：同意", ["同意", "不同意"]), "同意");
  assert.equal(await classify("不確定", ["喜歡", "討厭"]), "");
});

test("打開卡片帶回舊 summary 時，改內文仍同步歷史文字", () => {
  const card = h.sendCustomAppCard(app, { characterId: CHAR, body: "週五在河堤見" });
  h.updateCustomAppCard(app, { ...card, summary: "週五在河堤見", historyText: "週五在河堤見", body: "改到週六" });
  const message = chat.loadChatMessages(card.sessionId).find(item => item.id === card.messageId);
  assert.equal(message?.content, "改到週六");
  assert.equal(message?.mediaData?.appHistoryText, "改到週六");
});

test("APP 自己寫的歷史文字不被內文蓋掉", () => {
  const card = h.sendCustomAppCard(app, { characterId: CHAR, body: "待付款", historyText: "我下了一筆訂單" });
  h.updateCustomAppCard(app, { ...card, body: "已付款" });
  const message = chat.loadChatMessages(card.sessionId).find(item => item.id === card.messageId);
  assert.equal(message?.content, "我下了一筆訂單");
  assert.equal(message?.mediaData?.appCardSummary, "已付款");
});

test("對話讀取：群聊成員照樣讀得到群聊", () => {
  const own = h.sendCustomAppTextMessage(app, { characterId: CHAR, content: "私下的話" });
  const sessions = chat.loadChatSessions();
  chat.saveChatSessions([...sessions, { ...sessions[0], id: "group-1", contactId: "group_1", isGroup: true, participantIds: [CHAR] }]);
  assert.equal(h.readCustomAppChatHistory({ characterId: CHAR, sessionId: "group-1" }).sessionId, "group-1");
  assert.equal(h.readCustomAppChatHistory({ sessionId: own.sessionId }).sessionId, own.sessionId);
});

test("世界書：用書名仍找得到，找不到書時刪條目不建新書", () => {
  const before = st.loadWorldBooks();
  assert.equal((h.readCustomAppWorld({ id: before[0].name }).book as { id: string }).id, before[0].id);
  assert.equal(h.writeCustomAppWorld(app, { operation: "deleteEntry", uid: "x" }).ok, false);
  assert.equal(st.loadWorldBooks().length, before.length);
});

test("生成歷史：收回旗標、別場對話、最近 0 則、純文字 input", async () => {
  const text = await ask({ profileId: "current", input: "琥珀色", appMessages: [{ role: "user", content: "收回的字", isRetracted: true }, { role: "user", content: "別場的字", sessionId: "other" }] });
  assert.ok(text.includes("琥珀色") && !text.includes("收回的字") && !text.includes("別場的字"));
  sent = [];
  assert.ok(!(await ask({ profileId: "limit", historyLimit: 0, appMessages: [{ role: "user", content: "舊石板" }] })).includes("舊石板"));
});

test("指定啟用編號時不套用別組的全開", async () => {
  const book = st.loadWorldBooks()[0];
  const extra = { ...book, id: "extra-book", name: "附冊", entries: [{ ...book.entries[0], uid: "k", key: "暗號", constant: false, content: "閣樓有風鈴" }] };
  st.saveWorldBooks([book, extra]);
  h.activateCustomAppWorld(app, { id: "one", worldBookId: "extra-book", activateAll: false });
  h.activateCustomAppWorld(app, { id: "two", worldBookId: book.id, activateAll: true });
  assert.ok(!(await ask({ activationId: "one" })).includes("閣樓有風鈴"));
  kv.kvSet("ai_phone_custom_app_world_activations_v1", "[]");
  st.saveWorldBooks([book]);
});

test("ai.chat 全是空白時不送模型", async () => {
  await assert.rejects(h.runCustomAppAiChat(app, { messages: [{ role: "user", content: "  " }] }));
  assert.equal(sent.length, 0);
});

test("記憶重要度 0、查詢筆數上限", async () => {
  assert.equal(h.suggestCustomAppMemory(app, { characterId: CHAR, content: "小事", importance: 0 }).patch?.importance, 0);
  for (const content of ["燈塔一號", "燈塔二號", "燈塔三號"]) await h.addCustomAppMemory(app, { characterId: CHAR, content, importance: 0 });
  assert.equal((await h.searchCustomAppMemory({ characterId: CHAR, query: "燈塔一號" })).entries[0]?.importance, 0);
  assert.equal((await h.readCustomAppLongTermMemory({ characterId: CHAR, query: "燈塔", limit: 1 })).entries.length, 1);
});

test("查不到的角色、刪掉的翻頁定位、只有標題的卡片、明示使用者的行事曆", () => {
  assert.equal(h.readCustomAppCharacterRelations({ characterId: "none" }).characters, undefined);
  assert.equal(h.readCustomAppChatHistory({ characterId: CHAR, before: "none" }).messages.length, 0);
  assert.equal(h.sendCustomAppCard(app, { characterId: CHAR, title: "樹下集合" }).summary, "樹下集合");
  assert.equal(h.readCustomAppCalendar({ ownerType: "user", characterId: CHAR }).ownerType, "user");
});

test("世界書：編號優先於書名，寫回保留掃描深度", () => {
  const book = st.loadWorldBooks()[0];
  st.saveWorldBooks([{ ...book, id: "other-book", name: book.id, entries: [] }, book]);
  h.writeCustomAppWorld(app, { id: book.id, description: "新介紹", entry: { ...book.entries[0], uid: "deep", scanDepth: 2 } });
  const saved = st.loadWorldBooks();
  assert.equal(saved.find(item => item.id === book.id)?.entries.find(entry => entry.uid === "deep")?.scanDepth, 2);
  assert.notEqual(saved.find(item => item.id === "other-book")?.description, "新介紹");
});
