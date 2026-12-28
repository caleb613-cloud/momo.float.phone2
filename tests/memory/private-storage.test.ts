// 私聊：搜尋、刪除、收回、重複會話、匯入、第一次搬資料、開啟時的競爭（假資料）
import { newChar } from "./helpers/memory-kit";
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chatDb, initChatDb } from "../../lib/chat-db";
import { loadCharacters } from "../../lib/character-storage";
import { DurableTable, RESCUE_PREFIX, waitForWrites } from "../../lib/durable-table";
import { deleteChatMessage, deleteChatMessagesFrom, deleteChatSession, editChatMessage, loadChatMessages, loadChatSessions, pushChatMessage, restoreChatMessages, retractChatMessage, saveChatSessions, takeSavedMessageCount, type ChatMessage, type ChatSession } from "../../lib/chat-storage";
import { importChatRecordFile } from "../../lib/chat-record-transfer";
import { parseChatText } from "../../lib/chat-text-import";
import { searchHaystackOf, searchTextOf } from "../../lib/chat-search-text";
import { findUserAvatarChangeIntent } from "../../lib/chat-avatar-intent";
import { pushLetterNotice } from "../../lib/letter-notices";
import { DELETED_PREVIEW } from "../../lib/chat-line-notes";

const at = (day: number, minute = 0) => new Date(Date.UTC(2026, 1, day, 10, minute)).toISOString();
const quota = () => new DOMException("quota full", "QuotaExceededError");
const room = (id: string): ChatSession => ({ id, contactId: `char-${id}`, updatedAt: at(1), isPinned: false, unreadCount: 0 });
const row = (id: string, sessionId: string, content = "測試", createdAt = at(1)): ChatMessage => ({ id, sessionId, content, role: "user", status: "sent", createdAt });
const file = (sid: string, messages: ChatMessage[]) => new File([JSON.stringify({ type: "float-chat-records", version: 1, session: { id: sid }, messages, media: {} })], "a.json");
function disk(t: TestContext, failFirst = false) {
  const stored = new Map<string, ChatMessage>();
  t.mock.method(chatDb.messages, "put", async (m: ChatMessage) => { stored.set(m.id, m); });
  t.mock.method(chatDb.messages, "bulkPut", async (rows: ChatMessage[]) => { if (failFirst) { failFirst = false; throw quota(); } for (const m of rows) stored.set(m.id, m); });
  return stored;
}

test("通知裡只給他看的那段，搜尋不顯示也搜不到；一般訊息照舊", () => {
  const { sid } = newChar();
  const m = pushChatMessage({ sessionId: sid, role: "system", mediaType: "system_instruction", content: "你改了備註\n<hidden-system>舊暱稱</hidden-system>" });
  assert.equal(searchTextOf(m), "你改了備註"); assert.ok(!searchHaystackOf(m).includes("舊暱稱"));
  const plain = pushChatMessage({ sessionId: sid, role: "user", content: "明天見" });
  assert.equal(searchTextOf(plain), "明天見"); assert.ok(searchHaystackOf(plain).includes("明天見"));
});

test("單獨刪掉一則：引用它的那則不再留原文；沒被刪的引用照舊", () => {
  const { sid } = newChar();
  const [a, b] = ["門牌 543", "晚安"].map(content => pushChatMessage({ sessionId: sid, role: "assistant", content }));
  for (const m of [a, b]) pushChatMessage({ sessionId: sid, role: "user", content: "好", mediaType: "quote", mediaData: { quoteMessageId: m.id, quotePreview: m.content, quoteRole: "assistant" } });
  deleteChatMessage(a.id);
  assert.deepEqual(loadChatMessages(sid).filter(m => m.mediaType === "quote").map(m => m.mediaData?.quotePreview), [DELETED_PREVIEW, "晚安"]);
});

test("換頭像：收回的圖、超過 30 分鐘的圖不用；兩種標記都有當拒絕", () => {
  const run = (raw: string, retract = false) => {
    const { sid, id } = newChar();
    const pic = pushChatMessage({ sessionId: sid, role: "user", mediaType: "image", mediaUrl: "https://example.invalid/pic.png", content: "照片" });
    pushChatMessage({ sessionId: sid, role: "user", content: "把這張換成頭像" });
    if (retract) retractChatMessage(pic.id);
    pushChatMessage({ sessionId: sid, role: "assistant", content: "好", rawResponseText: raw });
    return loadCharacters().find(c => c.id === id)?.avatar ?? null;
  };
  assert.equal(run("[接受頭像推薦]"), "https://example.invalid/pic.png");
  assert.equal(run("[接受頭像推薦]", true), null);
  assert.equal(run("[接受頭像推薦]\n[拒絕頭像推薦]"), null);
  const late = (minute: number) => {
    const { sid, id } = newChar();
    pushChatMessage({ sessionId: sid, role: "user", mediaType: "image", mediaUrl: "https://example.invalid/pic.png", content: "照片", createdAt: at(1) });
    pushChatMessage({ sessionId: sid, role: "user", content: "把這張換成頭像", createdAt: at(1, minute) });
    return !!findUserAvatarChangeIntent(loadChatMessages(sid), sid, id);
  };
  assert.deepEqual([late(30), late(31)], [true, false]);
});

test("固定編號重送：訊息、未讀、整理則數都只算一次，內容留第一次的", () => {
  const { id, sid } = newChar();
  for (const content of ["一件事", "一件事"]) pushChatMessage({ sessionId: sid, role: "assistant", id: `fixed-${sid}`, content });
  assert.deepEqual([loadChatMessages(sid).length, loadChatSessions()[0].unreadCount, takeSavedMessageCount(id)], [1, 1, 1]);
});

test("同一個人有好幾份私聊：不管哪份先後，訊息都接到留下的那份", () => {
  for (const order of [[0, 1, 2, 3], [3, 1, 0, 2], [2, 3, 1, 0]]) {
    const { sid, id } = newChar();
    const rooms = order.map(i => ({ ...loadChatSessions()[0], id: `${sid}-${i}`, contactId: id, updatedAt: at(2 + i) }));
    rooms.forEach(s => pushChatMessage({ sessionId: s.id, role: "user", content: s.id, createdAt: s.updatedAt }));
    saveChatSessions(rooms);
    assert.deepEqual(loadChatSessions().map(s => s.id), [`${sid}-3`]);
    assert.equal(loadChatMessages(`${sid}-3`).length, 4);
  }
});

test("補送的舊信不讓清單時間倒退；真的刪掉最後一則時照樣回到前一則", () => {
  const { id, sid } = newChar();
  pushChatMessage({ sessionId: sid, role: "user", content: "早", createdAt: at(3) });
  const last = pushChatMessage({ sessionId: sid, role: "user", content: "今晚", createdAt: at(5) });
  pushLetterNotice({ characterId: id, letterId: "late", event: "reply", at: new Date(at(4)), name: "阿青" });
  assert.equal(loadChatSessions()[0].updatedAt, at(5));
  deleteChatMessage(last.id);
  assert.equal(loadChatSessions()[0].updatedAt, at(4));
});

test("重試時聊天室被刪了，舊的不寫回去；沒刪就照樣放回來", t => {
  t.mock.method(chatDb.messages, "where", () => ({ equals: () => ({ delete: async () => 0 }) }));
  for (const gone of [true, false]) {
    const { sid } = newChar();
    const back = deleteChatMessagesFrom(pushChatMessage({ sessionId: sid, role: "assistant", content: "舊訊息" }).id);
    if (gone) deleteChatSession(sid);
    restoreChatMessages(back);
    assert.equal(loadChatMessages(sid).length, gone ? 0 : 1);
  }
});

test("刪到一則都不剩：未讀歸零；還有別則時未讀不動", () => {
  const { sid } = newChar();
  const [a, b] = ["一", "二"].map(content => pushChatMessage({ sessionId: sid, role: "assistant", content }));
  deleteChatMessage(a.id); assert.equal(loadChatSessions()[0].unreadCount, 2);
  deleteChatMessage(b.id); assert.equal(loadChatSessions()[0].unreadCount, 0);
});

test("貼上別處的對話：行首空白、長暱稱、時區、不存在的日期", async () => {
  const read = async (text: string) => (await parseChatText(text)).lines.map(l => [l.speaker, l.content, l.time]);
  assert.deepEqual(await read("我：回來了\n  甲：好"), [["我", "回來了", null], ["甲", "好", null]]);
  assert.equal((await read(`我：你好\n${"長".repeat(21)}：私事`)).length, 2);
  // 一整句話裡有冒號：照舊接在上一則後面
  assert.deepEqual(await read("甲：你看\n今天去的那家店門口貼了一張很大的紙，上面寫著：公休"), [["甲", "你看\n今天去的那家店門口貼了一張很大的紙，上面寫著：公休", null]]);
  assert.deepEqual(await read("2026-01-01T00:30:00+08:00 甲：跨年"), [["甲", "跨年", Date.parse("2025-12-31T16:30:00Z")]]);
  assert.deepEqual(await read("2026-01-01T00:30:00.123Z 甲：跨年"), [["甲", "跨年", Date.parse("2026-01-01T00:30:00Z")]]);
  assert.deepEqual(await read("[2026-02-29 11:12] 甲：今天"), [["甲", "今天", null]]);
  assert.deepEqual(await read("2026/2/28 23:59 甲：今天"), [["甲", "今天", new Date(2026, 1, 28, 23, 59).getTime()]]);
});

test("匯入寫到一半失敗：再匯入一次就全部補齊", async t => {
  const stored = disk(t, true), s = room("retry");
  const f = file(s.id, Array.from({ length: 4001 }, (_, i) => row(`r-${i}`, s.id)));
  await assert.rejects(importChatRecordFile(f, s), /寫入本機資料庫失敗/);
  await importChatRecordFile(f, s);
  assert.equal(await waitForWrites(), 0); assert.equal(stored.size, 4001);
});

test("匯入到別間：內文不動、引用照樣接得上、不同來源的同編號都留", async t => {
  disk(t); const s = room("target");
  const quote = { ...row("q", "from-a", "回你"), mediaType: "quote" as const, mediaData: { quoteMessageId: "1", quotePreview: "1" } };
  await importChatRecordFile(file("from-a", [row("1", "from-a", "1"), quote]), s);
  await importChatRecordFile(file("from-b", [row("1", "from-b", "另一句")]), s);
  const got = loadChatMessages(s.id);
  assert.deepEqual(got.map(m => m.content).sort(), ["1", "另一句", "回你"].sort());
  assert.equal(got.find(m => m.mediaType === "quote")!.mediaData!.quoteMessageId, got.find(m => m.content === "1")!.id);
  const again = await importChatRecordFile(file("from-a", [row("1", "from-a", "1"), quote]), s);
  assert.deepEqual([again.inserted, again.skipped], [0, 2]);
});

test("更新前就匯入過的檔：再匯入不會多一份，改過其中一則也一樣", async t => {
  disk(t); const s = room("before");
  const old = ["x", "y"].map(id => row(`import_before_${id}`, s.id, id));
  await importChatRecordFile(file(s.id, old), s);
  editChatMessage("import_before_x", "改過了");
  const again = await importChatRecordFile(file("source", ["x", "y"].map(id => row(id, "source", id))), s);
  assert.equal(again.inserted, 0); assert.equal(loadChatMessages(s.id).length, 2);
});

function tables(t: TestContext, failing: Set<string>) {
  const stores: Record<string, Array<{ id: string }>> = { messages: [], sessions: [], contacts: [] };
  for (const key of ["messages", "sessions", "contacts"] as const) {
    const table = chatDb[key] as unknown as { count: () => Promise<number>; toArray: () => Promise<unknown[]>; bulkPut: (rows: Array<{ id: string }>) => Promise<void> };
    t.mock.method(table, "count", async () => stores[key].length);
    t.mock.method(table, "toArray", async () => [...stores[key]]);
    t.mock.method(table, "bulkPut", async (rows: Array<{ id: string }>) => { if (failing.has(key)) throw quota(); stores[key].push(...rows); });
  }
  return stores;
}
const legacy = () => {
  localStorage.clear();
  localStorage.setItem("ai_phone_chat_messages_v1", JSON.stringify([row("m", "s")]));
  localStorage.setItem("ai_phone_chat_sessions_v1", JSON.stringify([room("s")]));
  localStorage.setItem("ai_phone_chat_contacts_v1", JSON.stringify([{ id: "c", characterId: "char-s", addedAt: at(1) }]));
};
const sizes = (d: Awaited<ReturnType<typeof initChatDb>>) => [d.messages.length, d.sessions.length, d.contacts.length];

test("第一次搬資料斷在哪一張表都接得回來；搬完才拿掉舊的", async t => {
  for (const broken of ["messages", "sessions", "contacts"]) {
    legacy(); const failing = new Set([broken]), stores = tables(t, failing);
    assert.deepEqual(sizes(await initChatDb()), [1, 1, 1], `${broken} 第一次`);
    if (broken !== "messages") { assert.deepEqual(sizes(await initChatDb()), [1, 1, 1], `${broken} 還是寫不進去`); assert.ok(localStorage.getItem(`ai_phone_chat_${broken}_v1`)); }
    failing.clear();
    assert.deepEqual(sizes(await initChatDb()), [1, 1, 1], `${broken} 好了以後`);
    assert.deepEqual(Object.values(stores).map(s => s.length), [1, 1, 1]);
    assert.deepEqual([localStorage.getItem("ai_phone_idb_migrated_v1"), localStorage.getItem(`ai_phone_chat_${broken}_v1`)], ["1", null]);
  }
});

test("早就搬完、只是標記不見：照資料庫的，不受影響", async t => {
  localStorage.clear(); const stores = tables(t, new Set());
  stores.messages.push(row("new", "s")); stores.sessions.push(room("s"));
  assert.deepEqual(sizes(await initChatDb()), [1, 1, 0]);
  assert.equal(localStorage.getItem("ai_phone_idb_migrated_v1"), "1");
});

test("別的分頁一次寫很多筆，不會清掉這一頁還沒存好的；自己寫好的照樣清掉", async () => {
  localStorage.clear(); let failing = true;
  const db = { name: "T" }, table = { name: "rows", put: async () => { if (failing) throw quota(); }, bulkPut: async () => {} };
  const make = () => new DurableTable<ChatMessage>(db as never, table as never, m => m.id);
  const mine = make(), other = make(), key = `${RESCUE_PREFIX}T:rows:mine`, done = `${RESCUE_PREFIX}T:rows:o-3`;
  await assert.rejects(mine.put(row("mine", "a"))); localStorage.setItem(done, "p{}");
  await other.putMany(Array.from({ length: 300 }, (_, i) => row(`o-${i}`, "b")));
  assert.ok(localStorage.getItem(key)); assert.equal(localStorage.getItem(done), null);
  failing = false; await waitForWrites();
});

test("打開時還在讀，就先存進來的訊息和會話都在，順序接在後面", async t => {
  localStorage.clear(); localStorage.setItem("ai_phone_idb_migrated_v1", "1"); disk(t);
  const { hydrateChatStorage, isChatStorageHydrated } = await import("../../lib/chat-storage");
  assert.equal(isChatStorageHydrated(), false, "前面的測試不能先讀過");
  let go!: () => void; const wait = new Promise<void>(ok => { go = ok; });
  t.mock.method(chatDb.sessions, "toArray", async () => { await wait; return [room("early")]; });
  t.mock.method(chatDb.contacts, "toArray", async () => []);
  t.mock.method(chatDb.messages, "toArray", async () => [0, 1, 2].map(i => ({ ...row(`d-${i}`, "early", `舊${i}`, at(1, i)), order: i })));
  saveChatSessions([]);
  const ready = hydrateChatStorage();
  pushChatMessage({ sessionId: "early", role: "user", content: "新的" });
  saveChatSessions([room("fresh")]);
  go(); await ready;
  assert.deepEqual(loadChatSessions().map(s => s.id).sort(), ["early", "fresh"]);
  assert.deepEqual(loadChatMessages("early").map(m => m.content), ["舊0", "舊1", "舊2", "新的"]);
});
