import "./helpers/env";
import "../../lib/chat-storage";
import Dexie from "dexie";
import test from "node:test";
import assert from "node:assert/strict";
import * as settings from "../../lib/settings-storage";
import * as kv from "../../lib/kv-db";
import * as chat from "../../lib/chat-storage";
import * as hub from "../../lib/resource-hub-client";
import * as game from "../../lib/game-storage";
import * as market from "../../lib/black-market-storage";
import * as apps from "../../lib/custom-app-storage";
import * as characters from "../../lib/character-storage";
import * as entries from "../../lib/preset-entry-import";
import "./helpers/fake-idb";

// 測試環境沒有資料庫：匯入前的補水讀到空表、寫入一律成功，內容看快取
const table = Object.getPrototypeOf((new Dexie("stub") as unknown as { Table: { prototype: object } }).Table.prototype) as Record<string, unknown>;
table.toArray = async () => [];
for (const name of ["put", "bulkPut", "delete", "bulkDelete", "clear"]) table[name] = async () => undefined;
(Dexie.prototype as unknown as Record<string, unknown>).transaction = async (...args: unknown[]) => (args.at(-1) as () => unknown)();

const source = { owner: "sample", repo: "share", branch: "main" };
const other = { ...source, repo: "another" };
let body: unknown = "";
test.before(async () => {
    await kv.hydrateKvDb().catch(() => {});
    await chat.hydrateChatStorage().catch(() => {});
    await settings.ensureSettingsStorageHydrated().catch(() => {});
    globalThis.fetch = async () => new Response(typeof body === "string" ? body : JSON.stringify(body));
});

const draft = (kind: string, title: string, html = title, authorName = "甲") => ({
    type: `ai-phone-${kind}-draft`, title,
    draft: { gameHtml: `<p>${html}</p>`, roleSlotsText: "[]", openingHtml: `<p>${html}</p>`, aiInstruction: "請扮演小滿", authorName },
});
const games = () => game.loadGameState().installedGames;
const theaters = () => market.loadBlackMarketState().ownedTheaters;

/** 舊版匯入的樣子：編號只取路徑英數字，沒有記來源。 */
function seedOldGame(title: string, author = "甲") {
    game.upsertLocalTestGame("hub__json", {
        ...(games()[0]?.templateSnapshot ?? {}), id: "hub__json", title, authorName: author, authorId: "resource_hub",
        pickerHtml: "<p>p</p>", gameHtml: "<p>舊內容</p>", roleSlots: [],
    } as never);
    game.saveGameSave("localtest_game_hub__json", { step: 3 });
}
const resetGames = () => kv.kvRemove("ai_phone_game_state_v1");

test("舊版匯入的遊戲：同名同作者重新匯入仍是同一份，進度留著；之後換倉庫另存", async () => {
    resetGames(); seedOldGame("春");
    body = draft("game", "春", "新內容");
    await hub.importResourceHubFile(source, "資源/春.json", "game");
    assert.equal(games().length, 1);
    assert.equal(games()[0].localId, "localtest_game_hub__json");
    assert.match(games()[0].templateSnapshot.gameHtml, /新內容/);
    assert.deepEqual(game.loadGameSave("localtest_game_hub__json"), { step: 3 });
    // 認領過就記了來源：別的倉庫同名同作者的不能蓋上去
    await hub.importResourceHubFile(other, "資源/春.json", "game");
    assert.equal(games().length, 2);
    assert.deepEqual(game.loadGameSave("localtest_game_hub__json"), { step: 3 });
});

test("舊版匯入的遊戲認不出是不是同一件時另存，舊的與進度原封不動", async () => {
    for (const [title, author] of [["夏", "甲"], ["春", "乙"]]) {
        resetGames(); seedOldGame("春");
        body = draft("game", title, "別人的內容", author);
        await hub.importResourceHubFile(source, "資源/夏.json", "game");
        assert.equal(games().length, 2);
        const old = games().find(g => g.localId === "localtest_game_hub__json")!;
        assert.match(old.templateSnapshot.gameHtml, /舊內容/);
        assert.deepEqual(game.loadGameSave(old.localId), { step: 3 });
        assert.equal(game.loadGameSave(games().find(g => g !== old && g.localId !== old.localId)!.localId), null);
    }
});

test("舊版匯入的劇場：同一件更新同一份，不同件另存", async () => {
    body = draft("theater", "星海");
    await hub.importResourceHubFile(source, "a.json", "theater");
    const snapshot = { ...theaters()[0].templateSnapshot, id: "hub__json" } as unknown as Record<string, unknown>;
    delete snapshot.hubSource;
    kv.kvRemove("ai_phone_black_market_state_v1");
    market.saveBlackMarketState({ ...market.createDefaultBlackMarketState(), ownedTheaters: [] });
    market.upsertLocalTestTheater("hub__json", snapshot as never);
    body = draft("theater", "星海", "新開場");
    await hub.importResourceHubFile(source, "資源/星海.json", "theater");
    assert.equal(theaters().length, 1);
    assert.equal(theaters()[0].localId, "localtest_theater_hub__json");
    body = draft("theater", "雲海", "雲");
    await hub.importResourceHubFile(source, "資源/雲海.json", "theater");
    assert.equal(theaters().length, 2);
});

test("應用：舊版只記路徑的那份照樣更新，改名加編號的更新後沿用編號", async () => {
    body = "<p>1</p>";
    await hub.importResourceHubFile(source, "a/tool.html", "custom_app");
    const first = apps.loadInstalledCustomApps()[0];
    apps.saveInstalledCustomApps([{ ...first, resourceHubPath: "a/tool.html" }]);
    body = "<p>2</p>";
    await hub.importResourceHubFile(source, "a/tool.html", "custom_app");
    assert.equal(apps.loadInstalledCustomApps().length, 1);
    assert.equal(apps.loadInstalledCustomApps()[0].id, first.id);
    await hub.importResourceHubFile(other, "a/tool.html", "custom_app");
    body = "<p>3</p>";
    await hub.importResourceHubFile(other, "a/tool.html", "custom_app");
    const list = apps.loadInstalledCustomApps();
    assert.deepEqual(list.map(a => a.name).sort(), ["tool", "tool（2）"]);
    assert.match(list.find(a => a.id === first.id)!.entryHtml, /2/);
});

const line = { identifier: "x", name: "原設定", content: "不吃辣", enabled: true, role: "system" };

test("別種檔案不能當預設條目，佔位條目照收", () => {
    for (const file of [{ name: "海港", entries: [] }, { name: "小滿", description: "看守人" }, { name: "規則", rules: [] }]) {
        assert.equal(entries.parseSinglePromptEntry(JSON.stringify(file)).ok, false);
    }
    assert.equal(entries.parseSinglePromptEntry(JSON.stringify({ identifier: "chatHistory", name: "紀錄", marker: true })).ok, true);
});

test("同編號的隱藏條目在插入後仍留在資料裡", () => {
    const preset = { ...settings.createPreset("測試"), prompts: [line, { ...line, content: "另一份" }], prompt_order: [{ identifier: "x", enabled: true }] } as never;
    const next = entries.insertPromptAfter(preset, null, { ...line, identifier: "y" } as never);
    assert.equal(next.prompts.length, 3);
    assert.equal(entries.displayOrderPrompts(next).length, 2);
});

test("空白樣式檔不套用；聊天室樣式在角色存在時照常套用", async () => {
    body = "  ";
    await assert.rejects(hub.importResourceHubFile(source, "a.css", "global_css"), /空的/);
    const person = characters.createCharacter({ name: "小滿", persona: "看守人" } as never);
    characters.saveCharacters([person]);
    body = "a{}";
    await hub.importResourceHubFile(source, "a.css", "chat_session_css", { contactId: person.id });
    assert.equal(chat.loadChatSessions().find(s => s.contactId === person.id)?.customCSS, "a{}");
});

test("索引去掉重複與空白路徑後筆數跟著對", async () => {
    const item = { folder: "甲", name: "作品", path: "甲/作品" };
    body = { schema: "ai_phone_share_index", folders: [{ name: "甲", count: 3 }], entries: [item, item, { ...item, path: " " }] };
    const index = await hub.fetchShareIndex(source);
    assert.equal(index.entries.length, 1);
    assert.equal(index.folders[0].count, 1);
});
