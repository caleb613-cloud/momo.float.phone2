import { newChar } from "./helpers/memory-kit";
import * as chat from "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../../lib/game-storage";
import * as engine from "../../lib/game-engine";
import * as limit from "../../lib/app-call-limiter";
import { gameSlotId } from "../../lib/game-slot-id";
import { loadMemoryConfig, saveMemoryConfig } from "../../lib/memory-storage";
import { kvSet } from "../../lib/kv-db";

const STATE_KEY = "ai_phone_game_state_v1";
const tmpl = (id = "a", more: Record<string, unknown> = {}) =>
  db.normalizeGameTemplate({ id, title: id, gameHtml: "<p>好</p>", pickerHtml: "<p>選</p>", ...more })!;
const slots = (...list: Record<string, unknown>[]) => db.parseGameRoleSlots(JSON.stringify(list.map(item => ({ label: "位", ...item }))));
const event = (more: Record<string, unknown> = {}) => db.recordGameProjectionEvent({
  localGameId: "a", remoteTemplateId: "a", templateTitle: "牌", characterId: "甲", characterName: "甲", playerName: "我",
  summary: "平手", eventId: "r", timestamp: "2024-02-29T16:00:00.000Z", ...more,
});
const state = () => db.loadGameState();
const range = (n: number) => Array.from({ length: n }, (_, i) => `${i}`);
const draft = (id: string, more: Record<string, unknown> = {}) =>
  ({ id, title: id, draft: { ...db.createDefaultGameDraft(), ...more }, createdAt: "2024", updatedAt: "2024" });
const folder = (id: string) => ({ id, name: id, gameIds: [] }) as never;
test.beforeEach(() => db.deleteAllGameData());

test("槽位編號：保留各國文字，符號變底線，按完整字元截斷", () => {
  assert.equal(gameSlotId("player_1-a"), "player_1-a");
  assert.equal(gameSlotId(" 甲 乙.丙 "), "甲_乙_丙");
  assert.equal(gameSlotId("𠀋".repeat(65)), "𠀋".repeat(64));
  assert.deepEqual(slots({ id: "a b" }, { id: "a.b" }).map(s => s.id), ["a_b", "a_b"]);
});

test("槽位下限：必選的空白或負數當沒填，寫 0 與選填照舊", () => {
  assert.deepEqual(slots({ id: "a", min: " " }, { id: "b", min: -1 }, { id: "c", min: 0 }, { id: "d", required: false })
    .map(s => s.min), [1, 1, 0, 0]);
});

test("模板與草稿讀回來不走樣", () => {
  assert.ok(!/[\uD800-\uDBFF]$/.test(tmpl("a", { title: "a".repeat(79) + "🦊" }).title));
  assert.deepEqual(tmpl("a", { tags: "0" }).tags, ["0"]);
  assert.deepEqual(tmpl("a", { tags: "甲，乙" }).tags, ["甲", "乙"]);
  assert.equal(tmpl("a", { favoritedByMe: true }).favoritedByMe, true);
  assert.equal(state().userId, state().userId);
  const roleSlotsText = JSON.stringify([{ id: "a", label: "位", description: "文".repeat(12000) }]);
  db.saveGameDrafts([draft("a", { roleSlotsText, tagsText: "" }), draft("未命名遊戲", { title: " " })]);
  const [first, second] = db.loadGameDrafts();
  assert.equal(db.parseGameRoleSlots(first.draft.roleSlotsText).length, 1);
  assert.equal(first.draft.tagsText, "");
  assert.equal(second.draft.title, second.title);
});

test("草稿、分類滿了擋下新增，舊的和超量資料都還在", () => {
  const drafts = db.saveGameDrafts(range(80).map(id => draft(id)));
  assert.throws(() => db.saveGameDrafts([draft("x"), ...drafts]), db.GameLimitError);
  assert.equal(db.loadGameDrafts().length, 80);
  db.saveGameCollectionFolders(range(80).map(folder));
  assert.throws(() => db.saveGameCollectionFolders([folder("x"), ...state().collectionFolders]), db.GameLimitError);
  assert.equal(state().collectionFolders.length, 80);
  // 超量的舊資料
  kvSet(STATE_KEY, JSON.stringify({ ...state(), collectionFolders: range(82).map(id => ({ id, name: id })) }));
  assert.equal(state().collectionFolders.length, 82);
  db.saveGameCollectionFolders(state().collectionFolders.slice(1));
  assert.equal(state().collectionFolders.length, 81);
  db.saveGameHallProfile({ displayName: "乙", avatarUrl: "" });
  assert.equal(state().collectionFolders.length, 81);
});

test("遊戲滿了不擠掉舊作，原有的照樣能更新", () => {
  const first = db.upsertLocalTestGame("d", tmpl()).installedGame!;
  db.saveGameState({ ...state(), installedGames: [...range(199).map(id => ({ ...first, localId: id, remoteTemplateId: id })), first] });
  db.saveGameSave(first.localId, 5);
  assert.equal(db.installGameTemplate(tmpl("x")).ok, false);
  assert.equal(db.upsertLocalTestGame("x", tmpl("x")).ok, false);
  assert.equal(db.upsertLocalTestGame("d", tmpl("b")).ok, true);
  assert.equal(state().installedGames.length, 200);
  assert.equal(db.loadGameSave(first.localId), 5);
});

test("舊快照存回只套用自己改的部分", () => {
  const g = db.installGameTemplate(tmpl()).installedGame!;
  const gone = db.installGameTemplate(tmpl("gone")).installedGame!;
  const old = state();
  event();
  db.saveGameSave(g.localId, 1);
  db.deleteInstalledGame(gone.localId);
  db.saveGameState({ ...old, displayName: "丙" });
  assert.equal(state().displayName, "丙");
  assert.equal(state().gameEvents.length, 1);
  assert.equal(db.loadGameSave(g.localId), 1);
  assert.deepEqual(state().installedGames.map(item => item.localId), [g.localId]);
  // 平常情況：剛讀的狀態刪掉就是刪掉
  db.saveGameState({ ...state(), gameEvents: [] });
  assert.equal(state().gameEvents.length, 0);
});

test("重測、移除後的遲到存檔、長編號", () => {
  const long = "x".repeat(150);
  const id = db.upsertLocalTestGame(long, tmpl("a", { roleSlots: [{ id: "a", label: "位" }] })).installedGame!.localId;
  db.saveGameRoleAssignments(id, [{ slotId: "a", characterIds: ["甲"] }]);
  db.upsertLocalTestGame(long, tmpl("a", { roleSlots: [{ id: "a", label: "位" }] }));
  assert.equal(state().installedGames.length, 1);
  assert.equal(state().installedGames[0].roleAssignments.length, 1);
  db.upsertLocalTestGame(long, tmpl());
  assert.deepEqual(state().installedGames[0].roleAssignments, []);
  db.saveGameSave(id, 1);
  assert.equal(db.loadGameSave(id), 1);
  db.deleteInstalledGame(id);
  db.saveGameSave(id, 42);
  assert.equal(db.loadGameSave(id), null);
  const eventId = "e".repeat(300);
  event({ eventId: eventId + "1" });
  event({ eventId: eventId + "2" });
  event({ eventId: eventId + "2" });
  assert.equal(state().gameEvents.length, 2);
});

test("刪一則只刪那一則", () => {
  event();
  event({ localGameId: "b" });
  event({ characterId: "乙" });
  db.deleteGameProjectionEvent("r", { localGameId: "b", characterId: "甲" });
  assert.deepEqual(state().gameEvents.map(item => item.localGameId + item.characterId).sort(), ["a乙", "a甲"]);
  db.deleteGameProjectionEvent("r");
  assert.equal(state().gameEvents.length, 1);
});

test("滿 500 筆與時區", () => {
  const entry = event().entry!;
  db.saveGameState({ ...state(), gameEvents: range(500).map(id => ({ ...entry, id })) });
  assert.ok(event({ eventId: "new" }).entry);
  assert.ok(state().gameEvents.some(item => item.id === "new"));
  assert.equal(event({ eventId: "older", timestamp: "2024-01-01T00:00:00.000Z" }).entry, null);
  db.deleteAllGameData();
  event({ eventId: "a", timestamp: "2024-03-01T00:00:00+08:00" });
  event({ eventId: "b", timestamp: "2024-02-29T17:00:00.000Z" });
  assert.deepEqual(db.loadGameProjectionEntries("甲").map(item => item.id), ["a", "b"]);
  assert.deepEqual(db.loadGameProjectionEntries("甲", { afterTimestamp: "2024-02-29T16:00:00.000Z" }).map(item => item.id), ["b"]);
});

test("最近幾件事：保留句尾改口、不切壞表情、總長含換行", () => {
  const [line] = engine.pickRecentLines(["好，我跟你去。" + "嗯".repeat(220) + "我改主意了不去了"]);
  assert.ok(line.startsWith("好，我跟你去") && line.endsWith("不去了") && line.length <= 200);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(engine.pickRecentLines(["a".repeat(118) + "🦊" + "b".repeat(200)])[0]));
  assert.ok(engine.pickRecentLines(Array(10).fill("文".repeat(150))).join("\n").length <= 1500);
  assert.deepEqual(engine.pickRecentLines(["早", " 晚\n"]), ["早", "晚"]);
});

test("記憶次數上限的訊息說的是記憶", () => {
  assert.match(limit.describeCallLimit("rate", limit.GAME_EVENT_LIMIT), /記憶/);
  assert.match(limit.describeCallLimit("rate", limit.GAME_LLM_LIMIT), /模型請求/);
});

test("組角色包途中收回訊息、刪遊戲記錄、關聊天來源，送出的內容跟著改", async () => {
  const c = newChar();
  const config = loadMemoryConfig();
  const chatSource = (on: boolean) => saveMemoryConfig({ ...config, autoBuildCoreEnabled: false, digestEnabled: false, shortTermAllowedSources: { ...config.shortTermAllowedSources, chat: on } });
  const session = chat.createOrGetSession(c.id);
  const text = (p: { messages: { content: unknown }[] }) => p.messages.map(m => String(m.content)).join("\n");

  for (const mode of ["light", "full"] as const) {
    chatSource(true);
    const pack = () => engine.buildGameRolePackage({ characterId: c.id, mode, recent: true });
    const said = chat.pushChatMessage({ sessionId: session.id, role: "user", content: `藍色圍巾${mode}` } as never);
    event({ characterId: c.id, summary: `船票摘要${mode}`, eventId: mode, timestamp: new Date().toISOString() });
    // 沒動任何東西時照樣帶
    const usual = text(await pack());
    assert.ok(usual.includes(`藍色圍巾${mode}`) && usual.includes(`船票摘要${mode}`), mode);

    let pending = pack();
    await Promise.resolve();
    chat.retractChatMessage(said.id);
    db.deleteGameProjectionEvent(mode);
    const after = text(await pending);
    assert.ok(!after.includes(`藍色圍巾${mode}`) && !after.includes(`船票摘要${mode}`), mode);

    chat.pushChatMessage({ sessionId: session.id, role: "user", content: `白瓷盤${mode}` } as never);
    pending = pack();
    await Promise.resolve();
    chatSource(false);
    assert.ok(!text(await pending).includes(`白瓷盤${mode}`), mode);
  }
});
