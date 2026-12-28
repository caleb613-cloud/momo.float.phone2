// 查錯 82～90：冒險共用結算、邀約時間、查手機、攻略本統計、陪讀批註（假 API）
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { freeModeDeclarations, refreshRoundContext, settleRound, splitPlayerAction, joinPlayerAction, FREE_MODE_STARTED_TEXT } from "../../lib/map-round";
import { readSpokenTime } from "../../lib/spoken-time";

const nodes = [{ id: "n1", name: "風語鎮", type: "l1" as const, regionIdx: 0 }, { id: "n2", name: "銅門", type: "l2" as const, regionIdx: 1 }];
const save = { currentNodeId: "n1", currentNodeType: "l1", hp: 100, maxHp: 100, gameDay: 1, gameTime: "morning", playerStats: { str: 50 }, journal: [], keyChoices: [], discoveredNodes: ["n1"], visitedNodes: ["n1"], mainQuestStage: 0,
    agents: [{ characterId: "a", currentNodeId: "n1", currentNodeType: "l1", hp: 100, affinity: 50, stats: { str: 50 }, discoveredNodes: ["n1"], completedSideQuests: [] }],
    director: { keyItems: [], keyNpcsMet: [], mainArc: { currentStage: 0, stageResults: [] }, plantedClues: [], worldChanges: [] } } as never;
const names = { nameOf: () => "周遠", locationOf: (id: string) => nodes.find(n => n.id === id)?.name };
const ev = { dialogues: [], gained: ["銅鑰匙"], lost: ["HP-15", "周遠:HP-5"], journalEntry: "拿到銅鑰匙", npcsInvolved: ["鎮長"], moveTo: "銅門", choices: [{ label: "用銅鑰匙開門", requires: "銅鑰匙" }] } as never;
const opts = { mainQuestEvent: false, nodes, nameOf: names.nameOf, playerName: "小晴", mainQuestStageCount: 2, now: new Date("2026-12-27T05:00:00Z") };

test("83 冒險：結算寫進道具、生命、日誌、位置；原本的存檔不動；開門要的道具有了", () => {
    const { save: next, notes } = settleRound(save, ev, { ...opts, actionText: "做：伸手接過銅鑰匙" });
    assert.deepEqual([next.hp, next.agents[0].hp, next.director.keyItems, next.journal.map(j => [j.text, j.locationName]), next.currentNodeId, next.agents[0].currentNodeId, next.keyChoices], [85, 95, ["銅鑰匙"], [["拿到銅鑰匙", "風語鎮"]], "n2", "n2", ["做：伸手接過銅鑰匙"]]);
    assert.deepEqual(notes.map(n => n.text), ["HP -15（100→85）", "獲得：銅鑰匙", "你來到了 銅門"]);
    assert.equal((save as { hp: number }).hp, 100);
    const main = settleRound(save, { ...(ev as object), advanceMainQuest: true, lost: ["銅鑰匙", "力量-60"] } as never, { ...opts, mainQuestEvent: true, actionText: "" }).save;
    assert.deepEqual([main.mainQuestStage, main.director.mainArc.currentStage, main.director.keyItems, main.playerStats.str, main.keyChoices], [1, 1, [], 1, []]);
});

test("83 冒險：一般選項和自由交流都走同一份結算，畫面沒有第二份", () => {
    const src = readFileSync("components/map/map-view.tsx", "utf8");
    assert.equal(src.match(/settleRound\(/g)?.length, 1);
    assert.equal(src.match(/ finishRound\(continuation, allDeclarations/g)?.length, 2);
    assert.equal(src.match(/roundContext\(prevDialogue\)/g)?.length, 2);
    assert.doesNotMatch(src, /simplified — skipping/);
});

test("84 冒險：裁決前的隊伍狀態、進展、日誌是同一份最新存檔", () => {
    const next = settleRound(save, ev, { ...opts, actionText: "收下鑰匙" }).save;
    const ctx = refreshRoundContext({ currentLocation: "風語鎮", companionNames: [], recentJournal: [], keyChoices: [], partyStatus: { hp: 100, maxHp: 100, items: [], companions: [] }, mainQuestStages: [{ brief: "開門" }] } as never, next, names);
    assert.deepEqual([ctx.partyStatus?.hp, ctx.partyStatus?.items, ctx.director?.keyItems, ctx.recentJournal, ctx.currentLocation, ctx.companionNames], [85, ["銅鑰匙"], ["銅鑰匙"], ["拿到銅鑰匙"], "銅門", ["周遠"]]);
});

test("82 冒險：台詞和動作分開；只填一種就只有那一種；點選項是動作", async () => {
    assert.deepEqual(splitPlayerAction(joinPlayerAction("謝謝「鎮長」\n辛苦了", "伸手接過銅鑰匙")), { speech: "謝謝「鎮長」\n辛苦了", action: "伸手接過銅鑰匙" });
    assert.deepEqual(splitPlayerAction("說：「謝謝」"), { speech: "謝謝", action: "" });
    assert.deepEqual(splitPlayerAction("做：接過鑰匙"), { speech: "", action: "接過鑰匙" });
    assert.deepEqual(splitPlayerAction("用銅鑰匙開門"), { speech: "", action: "用銅鑰匙開門" });
    const m = (type: string, text: string, speaker?: string) => ({ id: text, type, text, speaker }) as never;
    const old = m("player", "上一個事件的話", "小晴");
    const open = m("system", FREE_MODE_STARTED_TEXT);
    const say = m("player", "謝謝鎮長", "小晴"), act = m("narration", "小晴：伸手接過銅鑰匙"), him = m("character", "小心燙", "周遠"), hisAct = m("narration", "周遠：擋在前面");
    assert.deepEqual(freeModeDeclarations([old, open, say, act, him, hisAct], "小晴", ["周遠"]).map(d => [d.speech, d.action]), [["謝謝鎮長", "伸手接過銅鑰匙"], ["小心燙", "擋在前面"]]);
    assert.deepEqual(freeModeDeclarations([old, open, say], "小晴", ["周遠"]).map(d => [d.speech, d.action]), [["謝謝鎮長", ""], ["", "跟隨隊伍"]]);
    assert.deepEqual(freeModeDeclarations([old, open], "小晴", []).map(d => d.speech), [""]);
    const { resolveRound } = await import("../../lib/map-rpg-engine");
    let sent = ""; const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => { sent = JSON.parse(init.body).messages.at(-1).content; return (real as never as (u: string, i: unknown) => Promise<Response>)(url, init); }) as never;
    try {
        newChar(); setModel(() => '{"narration":"門開了","choices":[]}');
        const { loadApiConfigs } = await import("../../lib/settings-storage");
        await resolveRound({ worldLore: "", currentLocation: "", eventType: "", eventBrief: "", companionNames: [], recentJournal: [], keyChoices: [], gameTime: "" }, [{ speaker: "小晴", speech: "", action: "開門" }, { speaker: "周遠", speech: "走吧", action: "" }], loadApiConfigs()[0]).catch(() => undefined);
        assert.match(sent, /小晴：\n  做：開門\n\n周遠：\n  說：「走吧」(?!\n  做)/);
    } finally { globalThis.fetch = real; }
});

test("85 邀約：沒給時間就讀他那句話，讀不出來不發；給了照給的", async () => {
    const read: [string, string | null][] = [["明天晚上七點一起吃飯嗎？", "19:00"], ["下午3點半見", "15:30"], ["晚上我們七點十五碰面", "19:15"], ["早上十點，有一點想妳", "10:00"], ["中午十二點", "12:00"], ["19:30 開場", "19:30"], ["晚上 7:05", "19:05"],
        ["七點見", null], ["一起吃點心", null], ["下午三點下班後去看海", null], ["下午三點或晚上七點都行", null], ["去看海", null], ["晚上十二點", null], ["晚上七點一起走", "19:00"], ["凌晨四點看日出", "04:00"], ["下午二十五點", null]];
    for (const [text, want] of read) assert.equal(readSpokenTime(text), want, text);
    const { parseInviteOutput } = await import("../../lib/float-invites");
    const now = new Date(2026, 11, 27, 13);
    const parse = (when: string, message: string) => parseInviteOutput(JSON.stringify({ place: "港口餐廳", when, message }), now)?.time ?? null;
    assert.equal(parse("2026-12-28", "明天晚上七點一起吃飯嗎？"), "19:00");
    assert.equal(parse("2026-12-28", "明天一起吃飯嗎？"), null);
    assert.equal(parse("2026-12-28 18:30", "明天一起吃飯嗎？"), "18:30");
    assert.equal(parse("2026-12-28 9:05", "吃早餐"), "09:05");
    assert.equal(parse("2026-12-28 晚上八點", "看電影嗎"), "20:00");
    assert.equal(parse("2026-12-28 25:00", "晚上七點"), null);
});

test("86 87 查手機：只有一個來源就一步、重複的不算；結束的行程先去掉，再取最近四筆", async () => {
    const { parsePeekOutput, peekStepsMin, upcomingItems } = await import("../../lib/peek-phone");
    const out = (...apps: string[]) => JSON.stringify({ steps: apps.map(app => ({ app, saw: "碼頭", says: "又去吹風" })), closing: "還妳" });
    assert.deepEqual([0, 1, 2, 5].map(peekStepsMin), [1, 1, 2, 2]);
    assert.equal(parsePeekOutput(out("threads"), ["threads"])?.steps.length, 1);
    assert.equal(parsePeekOutput(out("threads", "threads"), ["threads"])?.steps.length, 1);
    assert.equal(parsePeekOutput(out("threads", "threads"), ["threads", "music"]), null);
    assert.equal(parsePeekOutput(out("threads", "music", "threads"), ["threads", "music"])?.steps.length, 2);
    const item = (date: string, startTime: string, endTime: string, title: string) => ({ date, startTime, endTime, title });
    const items = [item("2026-12-28", "09:00", "10:00", "早課"), item("2026-12-27", "23:00", "23:30", "看星星"), item("2026-12-27", "06:00", "06:30", "晨跑"), item("2026-12-27", "19:30", "21:00", "吃飯"), item("2026-12-27", "22:00", "01:00", "看片")];
    assert.deepEqual(upcomingItems(items, new Date(2026, 11, 27, 20, 10)).map(i => i.title), ["吃飯", "看片", "看星星", "早課"]);
});

test("88 89 攻略本：猜中、猜錯、跳過分開；舊的局照開；遊戲世界的規則寫結局也帶", async () => {
    const { id } = newChar();
    const sb = await import("../../lib/strategy-book");
    const q = (guess: number | undefined | null, picked: number) => ({ question: "休假想去哪裡？", quizOptions: ["書店", "海邊", "山上"].map(text => ({ text, delta: 0 })), guess, picked, reason: "想吹風", affectionAfter: 50 });
    assert.deepEqual(sb.quizTally({ rounds: [q(1, 1), q(0, 1), q(undefined, 1), q(null, 1)] } as never), { hits: 1, misses: 1, skips: 2 });
    assert.equal(sb.quizTallyText({ rounds: [] } as never), "猜中 0・猜錯 0・跳過 0");
    let sent = ""; const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => { sent = JSON.parse(init.body).messages.map((m: { content: string }) => m.content).join("\n"); return (real as never as (u: string, i: unknown) => Promise<Response>)(url, init); }) as never;
    try {
        setModel(() => "【結局】海邊\n【正文】風停了。\n\n他們走回家。\n【評語】下次再去。");
        const base = { id: "g", characterId: id, status: "playing", totalRounds: 5, affection: 50, createdAt: "", updatedAt: "" };
        const end = async (game: object) => { sent = ""; await sb.finishStrategyGame({ ...base, ...game } as never).catch(() => undefined); return sent; };
        const skip = await end({ mode: "quiz", rounds: [q(undefined, 1)] }), wrong = await end({ mode: "quiz", rounds: [q(0, 1)] });
        assert.notEqual(skip, wrong); assert.match(skip, /猜中 0・猜錯 0・跳過 1/); assert.match(wrong, /猜中 0・猜錯 1・跳過 0/); assert.match(wrong, /猜 A「書店」，沒猜中/);
        for (const fromZero of [true, false]) assert.match(await end({ mode: "world", world: "永夜王國，只能用手語溝通，不能出聲", fromZero, rounds: [{ scene: "他遞傘。", choice: "點頭", delta: 3, affectionAfter: 50 }] }), /永夜王國，只能用手語溝通，不能出聲.*禁止寫出違反/);
        assert.doesNotMatch(await end({ mode: "story", rounds: [{ scene: "他遞傘。", choice: "點頭", delta: 3, affectionAfter: 50 }] }), /這個世界的規則/);
    } finally { globalThis.fetch = real; }
});

test("90 陪讀：別人的批註不給 ID、改不了也刪不了；新增只限給他看的段落", async () => {
    const { allowedDiscussActions, formatAnnotationActionContext, parseReadingDiscussResponse } = await import("../../lib/reading-engine");
    const note = (id: string, characterId: string, characterName: string) => ({ id, characterId, characterName, paragraphIndex: 0, chapterIndex: 0, bookId: "b", content: "燈塔在等船。", createdAt: "" });
    const annotations = [note("mine", "a", "周遠"), note("his", "b", "林澄")];
    const text = formatAnnotationActionContext(annotations, "a");
    assert.match(text, /ID=mine/); assert.doesNotMatch(text, /ID=his/); assert.match(text, /只能看[\s\S]*林澄[\s\S]*燈塔在等船/);
    const { actions } = parseReadingDiscussResponse("好。\n【修改批註 ID=his】改掉\n【刪除批註 ID=his】\n【修改批註 ID=mine】等人回家\n【刪除批註 ID=other】\n【新增批註 段落=3】燈亮了\n【新增批註 段落=60】燈塔");
    assert.deepEqual(allowedDiscussActions(actions, { annotations, paragraphIndexes: [0, 1, 2] }, "a").map(a => a.type === "add_annotation" ? a.paragraphIndex : [a.type, a.annotationId]), [["update_annotation", "mine"], 2]);
});
