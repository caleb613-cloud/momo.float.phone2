// 查錯 102～111：劇情預設、無聲世界、夢境錄影帶、漫卷選項、補寫結局、雜誌引言、人設規範、線下範例、棲所時間（假 API）
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";

async function capture(run: () => Promise<unknown>): Promise<string> {
    let sent = ""; const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => { sent = JSON.parse(init.body).messages.map((m: { content: string }) => m.content).join("\n"); return (real as never as (u: string, i: unknown) => Promise<Response>)(url, init); }) as never;
    try { await run(); } finally { globalThis.fetch = real; }
    return sent;
}

test("102 劇情：沒按過儲存也送出畫面上的預設；存過的照存的；舊的電影感用字換掉，自己改過的不動", async () => {
    const { buildStorySettingsPrompt } = await import("../../lib/story-engine");
    const st = await import("../../lib/story-storage");
    const shown = st.effectiveStorySettings(undefined);
    assert.equal(shown.userPerspective, "username", "沒選過就寫名字和她");
    assert.equal(st.effectiveStorySettings({ userPerspective: "second" }).userPerspective, "second", "存過的不動");
    const { storyVoiceFormatPrompt } = await import("../../lib/story-engine");
    assert.match(storyVoiceFormatPrompt(true), /發出的聲音直接寫在敘述裡，禁止用任何引號包起來/);
    const text = buildStorySettingsPrompt(undefined);
    assert.doesNotMatch(text, /1500 字/, "字數改在最後那段講"); assert.match(text, /文風方案【預設】/);
    assert.equal(text, buildStorySettingsPrompt(shown), "跟按過儲存的一樣");
    assert.match(buildStorySettingsPrompt({ minChars: 300, maxChars: 500, activeProseStyleSchemeId: "style-delicate" }), /細膩慢熱/);
    const old = "使用清晰鏡頭感與場面\u6392\u7a0b推進劇情，語言\u524b\u5236，畫面明確。";
    assert.equal(st.upgradeStoryProsePrompt(old), st.STORY_DEFAULT_PROSE_STYLE_SCHEMES.find(s => s.id === "style-cinema")!.prompt);
    assert.equal(st.upgradeStoryProsePrompt(`${old}多寫雨。`), `${old}多寫雨。`);
});

test("103 攻略本：自己寫的世界觀先決定能不能說話和時段；平常的局一字不差", async () => {
    const { storyRules, STRATEGY_WORLDS } = await import("../../lib/strategy-book");
    const brief = { character: { name: "周遠" }, userName: "小晴", userGender: "女" } as never;
    const mute = storyRules(brief, { mode: "world", world: "海關夜班，隔著玻璃，不可以說話、寫字", fromZero: true, totalRounds: 8 });
    assert.match(mute, /禁止寫出對白/); assert.match(mute, /不能說話時只寫動作/);
    for (const game of [{ mode: "world", world: STRATEGY_WORLDS[0] }, { mode: "story" }]) {
        const plain = storyRules(brief, game as never);
        assert.doesNotMatch(plain, /不能說話/); assert.match(plain, /對白約 4–7 句/); assert.match(plain, /可以只說話、只做一件事，或兩個都有/);
    }
});

test("104 夢境錄影帶：先播夢，解讀收在最後；舊回覆和買過的舊檔案也一樣", async () => {
    const bm = await import("../../lib/black-market-builtins");
    const contract = bm.getBlackMarketBuiltinTheater("builtin_ophira_tape")!.outputContract;
    assert.ok(contract.indexOf("② 正文") > 0 && contract.indexOf("③ 象徵") > contract.indexOf("② 正文"));
    const reply = "【膠片|月台|車票|倒帶】\n【象徵|兩張沒用過的票|他怕你不來】\n【正文】列車倒著開回月台。";
    assert.deepEqual(bm.splitDreamReading(reply), { dream: "【膠片|月台|車票|倒帶】\n【正文】列車倒著開回月台。", reading: "【象徵|兩張沒用過的票|他怕你不來】" });
    assert.equal(bm.splitDreamReading("【正文】沒有象徵。").reading, "");
    assert.equal(bm.adaptTheaterContract(bm.LEGACY_CONTRACT_OPHIRA), contract, "買過的舊檔案送出前換成新的順序");
    assert.equal(bm.adaptTheaterContract("我自己寫的契約"), "我自己寫的契約"); assert.equal(bm.adaptTheaterContract(contract), contract);
});

test("105 漫卷：動作走旁白、說話走對話、混合分兩格；舊選項外框照拆", async () => {
    const vn = await import("../../lib/vn-parser");
    const as = (text: string) => vn.splitChoice(text).map(p => [p.type === "dialogue" ? "說" : "做", p.text]);
    assert.deepEqual(as("點頭，全程不出聲。"), [["做", "點頭，全程不出聲。"]]);
    assert.deepEqual(as("「我看得懂。」"), [["說", "我看得懂。"]]);
    assert.deepEqual(as("點頭：「好，我們走。」"), [["做", "點頭"], ["說", "好，我們走。"]]);
    assert.deepEqual(as("「等一下。」伸手拉住他"), [["說", "等一下。"], ["做", "伸手拉住他"]]);
    assert.deepEqual(as("（低頭）沒事"), [["做", "低頭"], ["說", "沒事"]]);
    assert.deepEqual(as("看向「入口」的牌子"), [["做", "看向「入口」的牌子"]]);
    for (const said of ["好啊", "先說", "看得懂。", "走吧", "你在等誰？", "我不知道"]) assert.deepEqual(as(said), [["說", said]], said);
    const frames = (text: string) => vn.parseVnResponse(vn.packageUserInput(text, "choice", { speaker: "小晴" })).frames.map(f => [f.speaker, f.text]);
    assert.equal(vn.packageUserInput("點頭，全程不出聲。", "choice"), vn.packageUserInput("點頭，全程不出聲。", "narration"));
    assert.equal(vn.packageUserInput("「好。」", "choice"), vn.packageUserInput("好。", "dialogue"));
    assert.deepEqual(frames("點頭：「好。」"), [[undefined, "點頭"], ["小晴", "好。"]]);
    const choices = (raw: string) => vn.parseVnResponse(`<content><scene>風。</scene><options>${raw}</options></content>`).options?.choices;
    assert.deepEqual(choices('"「我看得懂。」"|"點頭"'), ["「我看得懂。」", "點頭"]);
    assert.deepEqual(choices("「我看得懂。」|點頭"), ["「我看得懂。」", "點頭"]);
    assert.deepEqual(choices("「好啊」|「先說」"), ["好啊", "先說"]);
});

test("106 冒險：好感 97 和 2 的補寫結局，送出去的請求不同", async () => {
    newChar();
    const { rebuildEndingContext, generateEnding } = await import("../../lib/map-rpg-engine");
    const { loadApiConfigs } = await import("../../lib/settings-storage");
    const stats = { str: 50, con: 50, dex: 50, int: 50, per: 50, cha: 50, lck: 50 };
    const skeleton = { world: { name: "磨坊", lore: "磨坊停轉" }, mainQuest: { synopsis: "交鑰匙", stages: [{ locationHint: "磨坊", brief: "找鑰匙" }, { locationHint: "渡口", brief: "交鑰匙" }] }, sideQuests: [], richRegions: [], npcs: [], dmDossier: { hiddenTruth: "鑰匙是仿的", npcSecrets: {}, foreshadowing: [], plotTwist: "", endgame: "" } } as never;
    const save = (affinity: number) => ({ gameDay: 2, gameTime: "morning", currentNodeId: "n1", playerStats: stats, agents: [{ characterId: "a", currentNodeId: "n1", completedSideQuests: [], affinity, stats }], journal: [{ text: "交出鑰匙" }], keyChoices: ["交鑰匙"], hp: 80, maxHp: 100, completed: true, director: { keyItems: ["鑰匙"], keyNpcsMet: [], plantedClues: [], worldChanges: [], mainArc: { currentStage: 2, stageResults: [{ stage: 0, outcome: "找到" }, { stage: 1, outcome: "交出" }] } } }) as never;
    setModel(() => '{"paragraphs":["天亮了。"],"closing":"門開著。"}');
    const send = (affinity: number) => capture(() => generateEnding(rebuildEndingContext(save(affinity), skeleton, { nameOf: () => "周遠", playerName: "小晴", currentLocation: "磨坊" }), loadApiConfigs()[0]));
    const high = await send(97), low = await send(2);
    assert.match(high, /周遠：好感97/); assert.match(low, /周遠：好感2 /); assert.notEqual(high, low);
    for (const text of [high, low]) { assert.match(text, /鑰匙是仿的/); assert.match(text, /共2階段/); assert.doesNotMatch(text, /隊伍狀態\s*無資料/); }
});

test("107 在場：實錄找得到才加引號、署名；找不到就用題名；沒有副標就不補", async () => {
    const { getIssueQuote } = await import("../../lib/interview-quote");
    const transcript = [{ role: "host", kind: "question", content: "後悔嗎？", speakerName: "主編" }, { role: "character", content: "我把修理費退給了他。鐘沒修好，不能收。", speakerName: "周遠" }] as never;
    const issue = (pullQuote: string, qa: object[] = []) => ({ theme: "選擇", transcript, article: { title: "沒收的錢", pullQuote, qa } }) as never;
    assert.deepEqual(getIssueQuote(issue("鐘沒修好，不能收。")), { text: "鐘沒修好，不能收。", quoted: true, speaker: "周遠" });
    assert.equal(getIssueQuote(issue("我把修理費……不能收")).speaker, "周遠");
    assert.deepEqual(getIssueQuote(issue("那筆修理費我一毛都沒退，工時就是錢。")), { text: "沒收的錢", quoted: false, speaker: "" });
    assert.deepEqual(getIssueQuote(issue("一毛都沒退。", [{ q: "錢呢？", a: "我把修理費退給了他。" }])).text, "我把修理費退給了他。");
    assert.equal(getIssueQuote(issue("後悔嗎？")).quoted, false, "主持人的話不算嘉賓說的");
    const { id } = newChar();
    const iv = await import("../../lib/interview-magazine-engine");
    setModel(() => '{"title":"沒收的錢","subtitle":"","body":["風很大。"],"pullQuote":"","qa":[],"memorySummary":""}');
    const out = await iv.composeInterviewArticle({ theme: "選擇", characterIds: [id], transcript: [iv.makeInterviewMessage("host", "後悔嗎？", { kind: "question", target: "character" }), iv.makeInterviewMessage("character", "不後悔。", { speakerCharacterId: id })] as never, issueNumber: 1 });
    assert.equal(out.article.subtitle, "");
});

test("108 109 小卷人設：照指定的關係寫；六個板塊，標題和工具說明同一份", async () => {
    const { CHARACTER_CARD_PROMPT: p, PERSONA_SECTIONS } = await import("../../lib/mascot-prompts");
    assert.match(p, /指定親屬、朋友、搭檔等其他關係[\s\S]*禁止寫戀愛/); assert.match(p, /指定戀愛，或沒有指定關係：分兩個階段寫[\s\S]*戀愛中——/);
    assert.deepEqual([...p.matchAll(/^## (.+?)（/gm)].map(m => m[1]), [...PERSONA_SECTIONS]);
    assert.match(p, /以下 6 個板塊/); assert.doesNotMatch(p, /■|7 個/);
    const { readFileSync } = await import("node:fs");
    assert.doesNotMatch(readFileSync("lib/mascot-tools.ts", "utf8"), /7 段式/);
});

test("110 線下範例：只記發生過的事；兩版舊出廠都換掉，自己改過的不動", async () => {
    const off = await import("../../lib/chat-offline-bridge");
    assert.doesNotMatch(off.OFFLINE_EXAMPLE_SUMMARY, /緩和/);
    const adapt = (text: string) => off.adaptOfflineFormatRules("chat_offline_format", text, undefined as never, false);
    for (const old of [off.LEGACY_OFFLINE_EXAMPLE_SUMMARY, off.PREVIOUS_OFFLINE_EXAMPLE_SUMMARY]) assert.ok(adapt(`前面\n${old}\n後面`).includes(off.OFFLINE_EXAMPLE_SUMMARY));
    const mine = "<{{offlineSummaryTag}}>氣氛緩和了一些，我自己寫的。</{{offlineSummaryTag}}>";
    assert.ok(adapt(mine).includes(mine));
});

test("111 棲所：佈局的時間跟「有了更新」那行一樣", async () => {
    const { formatDwellingContext } = await import("../../lib/dwelling-engine");
    const { formatPromptTimestamp } = await import("../../lib/prompt-time");
    const iso = "2026-12-27T16:17:00.000Z";
    for (const timestampOptions of [undefined, { timeZone: "Asia/Tokyo", includeTimeZone: true }]) {
        const same = formatPromptTimestamp(iso, timestampOptions).slice(1, -1);
        assert.ok(formatDwellingContext({ rooms: [] }, iso, { timestampOptions }).includes(`[房屋佈局 ${same} 更新]`), same);
    }
});
