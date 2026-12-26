// 工坊遊戲的權限：先問、只開需要的、允許了也讀不到本機資料
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { assertChosenCharacters, assertGameAbility, gameFrameSandbox, needsWorkshopPermission, workshopGameAbilities, type GameAbility } from "../../lib/game-access";
import { getGameCatalog, grantGameAbilities, loadGameState, normalizeGameTemplate, upsertLocalTestGame } from "../../lib/game-storage";
import type { GameTemplate } from "../../lib/game-types";

const make = (gameHtml: string, extra: Record<string, unknown> = {}) => normalizeGameTemplate({
    id: "qa_game_t", title: "測試", pickerHtml: "<p>選角</p>", gameHtml, authorId: "qa_workshop", ...extra,
}) as GameTemplate;
const ALL_HTML = "<script>AiPhoneGame.getRoleLightPackage('a');AiPhoneGame.callLLM({});AiPhoneGame.recordGameEvent({})</script>";

test("只有用到角色、模型、記憶的工坊遊戲才要問，舊的沒有標記也認得", () => {
    assert.deepEqual(workshopGameAbilities(make("<p>五子棋</p>")), []);
    assert.deepEqual(workshopGameAbilities(make("<script>AiPhoneGame.saveGame({})</script>")), []);
    assert.deepEqual(workshopGameAbilities(make("<script>AiPhoneGame.callGlobalLLM({})</script>")), ["model"]);
    assert.deepEqual(workshopGameAbilities(make(ALL_HTML)), ["role", "model", "memory"]);
    assert.deepEqual(workshopGameAbilities(make(ALL_HTML, { authorId: "someone" })), []);
});

test("沒按允許叫不到；按了只開說好的那幾件", () => {
    const template = make("<script>AiPhoneGame.callLLM({})</script>");
    const call = (granted: GameAbility[], ability: GameAbility) => () => assertGameAbility(template, { advancedAllowed: false, granted }, ability);
    for (const ability of ["role", "model", "memory"] as const) assert.throws(call([], ability));
    assert.doesNotThrow(call(["model"], "model"));
    assert.throws(call(["model"], "role"));
    assert.throws(call(["model"], "memory"));
});

test("按了允許，畫面還是跟 Float 隔離；原本的高階遊戲照舊", () => {
    assert.equal(gameFrameSandbox(make(ALL_HTML), true), "allow-scripts");
    const advanced = make(ALL_HTML, { allowExternalControl: true });
    assert.deepEqual(workshopGameAbilities(advanced), []);
    assert.equal(gameFrameSandbox(advanced, false), "allow-scripts");
    assert.equal(gameFrameSandbox(advanced, true), "allow-scripts allow-same-origin");
    assert.throws(() => assertGameAbility(advanced, { advancedAllowed: false, granted: ["role"] }, "role"));
    assert.doesNotThrow(() => assertGameAbility(advanced, { advancedAllowed: true, granted: [] }, "role"));
    assert.ok(getGameCatalog().every(item => !item.workshopGame));
});

test("允許一次就記住；改版多用到別的才再問", () => {
    const first = upsertLocalTestGame("qa_t", make("<script>AiPhoneGame.callLLM({})</script>"));
    const localId = first.installedGame?.localId ?? "";
    const load = () => loadGameState().installedGames.find(item => item.localId === localId)!;
    assert.equal(needsWorkshopPermission(load().templateSnapshot, load().grantedAbilities), true);
    grantGameAbilities(localId, ["model"]);
    assert.equal(needsWorkshopPermission(load().templateSnapshot, load().grantedAbilities), false);
    upsertLocalTestGame("qa_t", make(ALL_HTML));
    assert.equal(needsWorkshopPermission(load().templateSnapshot, load().grantedAbilities), true);
});

test("有選角畫面的工坊遊戲只碰得到選進來的人", () => {
    const template = make(ALL_HTML, { roleSlots: [{ id: "hero", label: "主角" }] });
    assert.doesNotThrow(() => assertChosenCharacters(template, ["a"], ["a"]));
    assert.throws(() => assertChosenCharacters(template, ["a"], ["b"]));
});
