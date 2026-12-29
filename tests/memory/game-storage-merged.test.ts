import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../../lib/game-storage";

// 遊戲、資源集市、問答工坊三邊都改過 game-storage：合在一起時每一邊的修正都要還在
const template = (more: Record<string, unknown> = {}) =>
  db.normalizeGameTemplate({ id: "g", title: "春", gameHtml: "<p>春</p>", pickerHtml: "<p>選</p>", ...more })!;
test.beforeEach(() => db.deleteAllGameData());

test("集市來源記號：重新讀出、別處同時寫入、更新同一份之後都還在", () => {
  const first = db.upsertLocalTestGame("hubsrc_1", template({ hubSource: "sample/share::遊戲/春.json" })).installedGame!;
  const stale = db.loadGameState();
  db.saveGameSave(first.localId, { step: 3 });
  db.saveGameState({ ...stale, displayName: "小晴" });
  const now = db.loadGameState();
  assert.equal(now.displayName, "小晴");
  assert.equal((now.installedGames[0].templateSnapshot as { hubSource?: string }).hubSource, "sample/share::遊戲/春.json");
  assert.deepEqual(db.loadGameSave(first.localId), { step: 3 });
  db.upsertLocalTestGame("hubsrc_1", template({ title: "春二版", hubSource: "sample/share::遊戲/春.json" }));
  assert.equal(db.loadGameState().installedGames.length, 1);
  assert.deepEqual(db.loadGameSave(first.localId), { step: 3 });
});

test("草稿：接縫空白、過長槽位、清空的標籤、不切半的表情同時成立", () => {
  const roleSlotsText = JSON.stringify([{ id: "a", label: "位", description: "文".repeat(12000) }]);
  const draft = { ...db.createDefaultGameDraft(), gameHtml: "<p>前 \n", pickerHtml: " <b>", playNote: "文".repeat(2999) + "🦊", roleSlotsText, tagsText: "" };
  db.saveGameDrafts([{ id: "d", title: "春", draft, createdAt: "2024", updatedAt: "2024" }]);
  const [read] = db.loadGameDrafts();
  assert.equal(read.draft.gameHtml, "<p>前 \n");
  assert.equal(read.draft.pickerHtml, " <b>");
  assert.equal(read.draft.playNote, "文".repeat(2999));
  assert.equal(db.parseGameRoleSlots(read.draft.roleSlotsText).length, 1);
  assert.equal(read.draft.tagsText, "");
});
