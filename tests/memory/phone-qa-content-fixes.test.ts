// 工坊內容工具：失敗要明講、不默默截掉或清掉使用者的內容（本機儲存，不連網）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as work from "../../lib/qa-content-tools";
import * as game from "../../lib/game-storage";
import * as bm from "../../lib/black-market-storage";
import * as app from "../../lib/custom-app-storage";
import { kvGet, kvSet } from "../../lib/kv-db";
import { setQaPageChars } from "../../lib/qa-prefs";
import "./helpers/fake-idb";

const failed = { name: "QaToolFailure" };
const tool = (native: string, args: Record<string, unknown>) => work.QA_CONTENT_TOOLS.find((t) => t.nativeName === native)!.run(args);
const write = (type: string, name: string, content: string, field?: string, append = false) => work.workbenchWriteLocal({ type, name, content, field, append });
const stage = (path: string, content: string, extra: Record<string, unknown> = {}) => tool("stage_app_file", { path, content, ...extra });
const edit = (args: Record<string, unknown>) => work.workbenchEditLocal(args);
const publish = (args: Record<string, unknown>) => work.workbenchPublishLocal(args);
const clear = () => publish({ type: "app", clear: true });
const gameDraft = (name: string) => game.loadGameDrafts().find((d) => d.title === name)!.draft;
const theaterDraft = (name: string) => (JSON.parse(kvGet("ai_phone_black_market_studio_drafts_v1") || "[]") as Array<{ title: string; draft: Record<string, string> }>).find((d) => d.title === name)!.draft;
const html = "<!doctype html><html><head><title>測試</title></head><body><p>開始</p></body></html>";

test("失敗一律丟 QaToolFailure：缺內容、空標題、格式不符、找不到", async () => {
    await assert.rejects(write("game", "甲", ""), failed);
    await assert.rejects(write("theater", "　", "x"), failed);
    await assert.rejects(write("game", "甲", "{}", "roleSlots"), failed);
    await assert.rejects(publish({ type: "theater", name: "不存在" }), failed);
    await assert.rejects(publish({ type: "game", name: "不存在" }), failed);
    await assert.rejects(tool("read_local_content", { type: "app", name: "沒這個" }), failed);
    assert.throws(() => work.readStagedAppFile("none.html", 1), failed);
});

test("超過儲存上限就拒收，原內容保留", async () => {
    await write("game", "限", "原本", "playNote");
    await assert.rejects(write("game", "限", "語".repeat(3001), "playNote"), failed);
    await assert.rejects(write("game", "限", "語".repeat(2999), "playNote", true), failed);
    await assert.rejects(write("game", "限", "字".repeat(301), "tags"), failed);
    await assert.rejects(write("game", "限", JSON.stringify([{ id: "a", label: "丁".repeat(12000) }]), "roleSlots"), failed);
    await assert.rejects(tool("save_game_draft", { title: "限", playNote: "語".repeat(3001) }), failed);
    await assert.rejects(edit({ type: "game", name: "限", field: "playNote", find: "原本", replace: "語".repeat(3001) }), failed);
    assert.equal(gameDraft("限").playNote, "原本");
});

test("遊戲草稿沒有的欄位：副標題拒收，簡介只在玩法說明空白時併入", async () => {
    await assert.rejects(write("game", "欄", "副標題", "subtitle"), failed);
    await assert.rejects(tool("save_game_draft", { title: "欄", gameHtml: html, subtitle: "副" }), failed);
    assert.match(await write("game", "欄", "約定", "synopsis"), /playNote/);
    assert.equal(gameDraft("欄").playNote, "約定");
    await assert.rejects(write("game", "欄", "另一段", "synopsis"), failed);
    assert.equal(gameDraft("欄").playNote, "約定");
});

test("分段追加保留接縫空白；陣列欄位合併成有效 JSON", async () => {
    await write("game", "分", "hello ");
    await write("game", "分", "world\n", undefined, true);
    await write("game", "分", "end", undefined, true);
    assert.equal(gameDraft("分").gameHtml, "hello world\nend");
    await write("theater", "規", '[{"pattern":"a"}]', "renderRules", true);
    await write("theater", "規", '[{"pattern":"b"}]', "renderRules", true);
    assert.equal(JSON.parse(theaterDraft("規").renderRulesText).length, 2);
});

test("取代：缺 replace 拒絕、空字串可刪、$& 照字面、改壞 JSON 不儲存", async () => {
    await write("game", "換", "春天好");
    await assert.rejects(edit({ type: "game", name: "換", find: "天" }), failed);
    await edit({ type: "game", name: "換", find: "好", replace: "$&" });
    assert.equal(gameDraft("換").gameHtml, "春天$&");
    await edit({ type: "game", name: "換", find: "天", replace: "" });
    assert.equal(gameDraft("換").gameHtml, "春$&");
    await write("theater", "括", "[]", "renderRules");
    await assert.rejects(edit({ type: "theater", name: "括", field: "renderRules", find: "]", replace: "" }), failed);
    assert.equal(theaterDraft("括").renderRulesText, "[]");
});

test("舊草稿原樣讀得到（只有 synopsis 的併進玩法說明、空白標籤補預設）", () => {
    const before = game.loadGameDrafts();
    kvSet("ai_phone_game_hall_drafts_v1", JSON.stringify([{ id: "old", title: "舊", draft: { synopsis: "舊簡介", playNote: "  ", tagsText: "  ", gameHtml: "<p>x</p>" } }]));
    const [old] = game.loadGameDrafts();
    assert.equal(old.draft.playNote, "舊簡介");
    assert.equal(old.draft.tagsText, "互動");
    game.saveGameDrafts(before);
});

test("暫存：文字不能被 base64 追加蓋掉、數量與大小上限", async () => {
    await clear();
    await stage("a.txt", "原文");
    await assert.rejects(stage("a.txt", "YQ==", { append: true, base64: true }), failed);
    assert.match(work.readStagedAppFile("a.txt", 1), /原文/);
    await assert.rejects(edit({ type: "app", path: "a.txt", find: "原", replace: "a".repeat(2_000_001) }), failed);
    for (let i = 1; i < 40; i++) await stage(`f${i}`, "0");
    await assert.rejects(stage("f40", "0"), failed);
});

test("單檔發布只清掉裝進去的那一檔；空權限清單就是沒有權限", async () => {
    await clear();
    await stage("style.css", ".x{}");
    await stage("index.html", html);
    assert.match(await publish({ type: "app", name: "測試", permissions: [] }), /style\.css/);
    assert.match(work.readStagedAppFile("style.css", 1), /\.x\{\}/);
    assert.throws(() => work.readStagedAppFile("index.html", 1), failed);
    assert.deepEqual(app.loadInstalledCustomApps().find((x) => x.name === "測試")!.permissions, []);
    await tool("install_local_app", { name: "預設", html });
    assert.ok(app.loadInstalledCustomApps().find((x) => x.name === "預設")!.permissions.includes("chat.read"));
});

test("分頁：末頁不提示下一頁、不切開表情、行號區間不合法不給內容", async () => {
    setQaPageChars(2000);
    await clear();
    await stage("p", "文".repeat(1999) + "😀尾");
    assert.ok(work.readStagedAppFile("p", 1).endsWith("文"));
    assert.ok(work.readStagedAppFile("p", 2).endsWith("😀尾"));
    assert.doesNotMatch(work.readStagedAppFile("p", 2), /還有內容/);
    await stage("l", "甲\n乙\n丙");
    for (const [from, to] of [[1, -1], [3, 2], [-2, 2]]) assert.match(work.readStagedAppFile("l", 1, from, to), /不合法/);
    assert.match(work.readStagedAppFile("l", 1, 2, 3), /乙\n3\t丙/);
    setQaPageChars(null);
});

test("劇場草稿的長故事讀得到尾端", async () => {
    await write("theater", "長", "文".repeat(3000) + "最後", "storyText");
    let all = "";
    for (let page = 1; page <= 5; page++) all += await tool("read_local_content", { type: "theater", name: "長", page });
    assert.match(all, /最後/);
});

test("上架劇場：超過上限就不上架，不裝半套", async () => {
    await write("theater", "超", html);
    await write("theater", "超", "請演出", "aiInstruction");
    for (const [field, max] of [["memorySummaryPrompt", 12000], ["outputContract", 12000], ["renderCss", 20000]] as const) {
        await write("theater", "超", "文".repeat(max + 1), field);
        await assert.rejects(publish({ type: "theater", name: "超" }), failed);
        await write("theater", "超", "短", field);
    }
    assert.equal(bm.loadBlackMarketState().ownedTheaters.filter((t) => t.templateSnapshot.title === "超").length, 0);
    await publish({ type: "theater", name: "超" });
});

test("同稿改大小寫再發布：更新同一條", async () => {
    await write("game", "GameA", html);
    await write("theater", "PlayA", html);
    await write("theater", "PlayA", "請演出", "aiInstruction");
    for (const name of ["GameA", "gamea"]) await publish({ type: "game", name });
    for (const name of ["PlayA", "playa"]) await publish({ type: "theater", name });
    assert.equal(game.loadGameState().installedGames.filter((g) => g.templateSnapshot.title.toLowerCase() === "gamea").length, 1);
    assert.equal(bm.loadBlackMarketState().ownedTheaters.filter((t) => t.templateSnapshot.title.toLowerCase() === "playa").length, 1);
});
