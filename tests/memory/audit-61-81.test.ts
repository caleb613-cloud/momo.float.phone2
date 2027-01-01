// 查錯 61～81：寫到一半不當成完成、送給模型的內容照實際資料、畫面提示（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { saveCalendarWeekPlan } from "../../lib/calendar-storage";
import { formatIsoDate, getWeekStartIso } from "../../lib/calendar-utils";
import { saveUserIdentities } from "../../lib/settings-storage";

const user = (gender: string, name = "李斯特") => saveUserIdentities([{ id: "u", name, gender } as never]);

test("61 AI 助手：照目前的使用者身份稱呼；存著舊出廠那句也一樣，自己寫的不動", async () => {
    const ms = await import("../../lib/mascot-settings");
    const { MASCOT_OLD_ADDRESS_LINE, MASCOT_PERSONA } = await import("../../lib/mascot-prompts");
    for (const persona of [MASCOT_PERSONA, `我是助手。\n${MASCOT_OLD_ADDRESS_LINE}\n結尾`]) {
        ms.updateMascotSettings({ personaPrompt: persona });
        user("女"); assert.ok(ms.getMascotPersonaPrompt().includes(MASCOT_OLD_ADDRESS_LINE));
        user("男"); assert.match(ms.getMascotPersonaPrompt(), /使用者是男性.*李斯特.*絕對不要用"小姐姐"/); assert.doesNotMatch(ms.getMascotPersonaPrompt(), /女性，/);
        user("保密"); assert.match(ms.getMascotPersonaPrompt(), /禁止猜，禁止用"小姐姐""哥""兄弟"/);
        assert.equal(ms.loadMascotSettings().personaPrompt, persona, "存檔沒有被改寫");
    }
    ms.updateMascotSettings({ personaPrompt: "叫我老闆" });
    assert.equal(ms.getMascotPersonaPrompt(), "叫我老闆");
});

test("62 63 在場：題數、引語照實錄；停在半路不成刊、不接著問，收好的 JSON 照收", async () => {
    const { id } = newChar(); user("女", "小晴");
    const iv = await import("../../lib/interview-magazine-engine");
    const q = (n: number) => iv.makeInterviewMessage("host", `第${n}題？`, { kind: "question", target: "character" });
    const say = (text: string) => iv.makeInterviewMessage("character", text, { speakerCharacterId: id });
    const compose = (transcript: unknown[]) => iv.composeInterviewArticle({ theme: "選擇", characterIds: [id], transcript: transcript as never, issueNumber: 1 });
    const article = '{"title":"沒上船","subtitle":"","body":["風很大。"],"pullQuote":"","qa":[],"memorySummary":""}';
    let user2 = "";
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => { user2 = JSON.parse(init.body).messages.at(-1).content; return (real as never as (u: string, i: unknown) => Promise<Response>)(url, init); }) as never;
    try {
        setModel(() => article);
        await compose([q(1), say("我最後悔那天沒上船。"), q(2)]);
        assert.match(user2, /只有 1 題有回答，最多寫 1 條/); assert.match(user2, /pullQuote：嘉賓這次的話都很短，留空字串/); assert.doesNotMatch(user2, /挑最多 3 條/);
        const long = "那天風很大，我站在碼頭上看著船慢慢開走，一步也沒有動。";
        await compose([q(1), say(long), q(2), say(long), q(3), say(long)]);
        assert.match(user2, /從實錄裡真的問答過的挑最多 3 條/); assert.match(user2, /12-36 字的大字引語/);
        setModel(() => ({ truncated: '{"title":"沒上船","body":["風很大。"],"pull' }));
        await assert.rejects(compose([q(1), say(long)]), /沒收完整/);
        setModel(() => ({ truncated: article }));
        assert.equal((await compose([q(1), say(long)])).article.title, "沒上船");
        setModel(() => ({ truncated: "你們" }));
        await assert.rejects(iv.generateHostQuestion({ theme: "選擇", characterIds: [id], transcript: [q(1), say(long)], target: "user", phase: "追問" } as never), /沒收完整/);
        assert.equal(calls.length, 1, "沒有自動多送");
    } finally { globalThis.fetch = real; }
});

test("64 群聊：停在下一位名字的半截不當成上一位的話；一般的括號文字照留", async () => {
    const { parseGroupChatResponse } = await import("../../lib/group-chat-engine");
    const names = new Map([["夏天", "a"], ["沈默", "b"]]);
    const read = (text: string) => parseGroupChatResponse(text, names).map(item => item.responseText);
    for (const tail of ["[沈", "[", "［沈默", "[沈默]"]) assert.deepEqual(read(`[夏天]: 三點開。\n${tail}`), ["三點開。"], tail);
    assert.deepEqual(read("[夏天]: 三點開。\n[照片:港口]"), ["三點開。\n[照片:港口]"]);
    assert.deepEqual(read("[夏天]: 三點開。\n[沈默]: 好。"), ["三點開。", "好。"]);
});

test("65 群聊的此刻：日程標繁忙就寫沒辦法看手機，忙碌才寫抽空", async () => {
    const { describeMemberNow } = await import("../../lib/group-now");
    const now = new Date("2026-12-27T17:21:00+08:00");
    const say = (availability: string) => describeMemberNow({ id: "a", name: "沈默", timeZone: "Asia/Taipei", routine: { sleepStart: "01:00", sleepEnd: "08:00", busy: [], regularity: "normal" } as never,
        hints: { sleepWindows: [], firstStartMin: null, awake: [{ start: 17 * 60, end: 18 * 60, title: "線上會議", availability: availability as never }] } }, now);
    assert.match(say("dnd"), /線上會議.*沒辦法看手機/);
    assert.match(say("busy"), /線上會議.*只能抽空看手機/);
});

test("67 冒險：重開後補寫結局，主線、密檔、成員都從存檔拿回來", async () => {
    const { rebuildEndingContext } = await import("../../lib/map-rpg-engine");
    const skeleton = { world: { name: "風", lore: "潮水沒退" }, mainQuest: { synopsis: "封印", stages: [{ locationHint: "霧港", brief: "找鑰匙" }, { locationHint: "鹽原", brief: "開門" }] }, sideQuests: [{ id: "s1", title: "傘" }], richRegions: [{ id: "r" }], dmDossier: { hiddenTruth: "真相" } } as never;
    const save = { gameDay: 2, gameTime: "morning", currentNodeId: "n1", agents: [{ characterId: "a", currentNodeId: "n1", completedSideQuests: ["s1"], affinity: 60, stats: {} }, { characterId: "b", currentNodeId: "n9", completedSideQuests: [] }], journal: [{ text: "到了霧港" }], keyChoices: ["開門"], hp: 80, maxHp: 100, director: { keyItems: ["鑰匙"], mainArc: { currentStage: 1, stageResults: [{ stage: 0, outcome: "找到了" }] } } } as never;
    const ctx = rebuildEndingContext(save, skeleton, { nameOf: id => `名${id}`, playerName: "小晴", currentLocation: "霧港" });
    assert.equal(ctx.mainQuestStages?.length, 2);
    assert.deepEqual([ctx.mainQuestStages?.[0].result, ctx.dmDossier?.hiddenTruth, ctx.companionNames, ctx.sideQuestStatus?.s1, ctx.partyStatus?.items], ["找到了", "真相", ["名a"], "已完成", ["鑰匙"]]);
});

test("68 叫醒後的私聊：照使用者身份叫她或他，沒填說對方", async () => {
    const { id, sid } = newChar(); void id;
    const hold = await import("../../lib/reply-hold");
    const { kvSet } = await import("../../lib/kv-db");
    const now = Date.now();
    for (const kind of ["sleep", "busy"]) for (const forced of [true, false]) {
        kvSet(hold.REPLY_WAKE_KEY, JSON.stringify({ [sid]: { kind, forced, atMs: now, sinceMs: now - 60_000, label: "開會" } }));
        const line = (gender: string) => { user(gender); return hold.getWakeStatusLine(sid, "Asia/Taipei") ?? ""; };
        assert.match(line("男"), /他從/); assert.doesNotMatch(line("男"), /她/);
        assert.match(line("女"), /她從/);
        assert.match(line("保密"), /對方從/); assert.doesNotMatch(line("保密"), /她|他/);
    }
});

test("70 錢包：只結清有金額的，0 也算；漏的下次再問，最多三次", async () => {
    const { id } = newChar();
    const w = await import("../../lib/char-wallet");
    const now = new Date(); now.setHours(23, 50, 0, 0);
    const date = formatIsoDate(now);
    saveCalendarWeekPlan({ id: "p", ownerType: "character", ownerId: id, weekStart: getWeekStartIso(now), updatedAt: "", items: ["早餐", "走路", "晚餐"].map((title, i) => ({ id: `i${i}`, date, weekday: "", startTime: `0${7 + i}:00`, endTime: `0${7 + i}:30`, title, location: "", emoji: "", colorKey: "blue", source: "generated", availability: "free", detail: "", createdAt: "", updatedAt: "" })) } as never);
    const { kvSet } = await import("../../lib/kv-db");
    const start = () => kvSet(w.CHAR_WALLET_KEY, JSON.stringify({ [id]: { enabled: true, balance: 2000, entries: [], settledItemIds: [] } }));
    const later = (n: number) => new Date(now.getTime() + n * 60_000);
    start();
    setModel(() => "1|-45|早餐\n2|0|走路");
    await w.settleCharWalletSchedule(id, now);
    assert.deepEqual([w.loadCharWallet(id).balance, w.loadCharWallet(id).settledItemIds], [1955, ["i0", "i1"]]);
    await w.settleCharWalletSchedule(id, later(5));
    assert.equal(calls.length, 1, "30 分鐘內不再問");
    start();
    setModel(() => ({ truncated: "1|-45|早餐\n3|-12" }));
    await w.settleCharWalletSchedule(id, now);
    assert.deepEqual([w.loadCharWallet(id).balance, w.loadCharWallet(id).settledItemIds], [1955, ["i0"]], "停在半路的最後一行不算");
    start();
    setModel(() => "看不懂");
    const at = new Date(now); at.setHours(12, 0, 0, 0);
    for (let i = 0; i < 6; i++) await w.settleCharWalletSchedule(id, new Date(at.getTime() + i * 31 * 60_000));
    assert.equal(calls.length, 3, "一直沒拿到金額，問三次就算了");
    assert.deepEqual([w.loadCharWallet(id).balance, w.loadCharWallet(id).settledItemIds.length, w.loadCharWallet(id).missed], [2000, 3, {}]);
});

test("73 工坊：摘要停在半路就丟錯，讓原本的上下文留著", async () => {
    newChar();
    const { compactQaContext } = await import("../../lib/qa-agent-engine");
    setModel(() => ({ truncated: "使用者詢問新增角色，" }));
    await assert.rejects(compactQaContext([{ role: "user", content: "先別修改" }] as never), /沒收完整/);
    setModel(() => "使用者說先別修改。");
    assert.equal(await compactQaContext([{ role: "user", content: "先別修改" }] as never), "使用者說先別修改。");
});

test("77 通知：拿掉包住整段的外框，字不動", async () => {
    const { noticeText } = await import("../../lib/chat-notification-events");
    assert.equal(noticeText("```\n港口風大，還好嗎？\n```"), "港口風大，還好嗎？");
    assert.equal(noticeText("港口風大。"), "港口風大。");
    assert.equal(noticeText("用 `git status` 看"), "用 `git status` 看");
});

test("用語：畫面上的字換好了，模型標籤和解析用的字沒動", () => {
    const read = (path: string) => readFileSync(path, "utf8");
    assert.doesNotMatch(read("lib/wallet-storage.ts"), /賬/);
    assert.doesNotMatch(read("lib/game-storage.ts"), /自定義遊戲/);
    assert.doesNotMatch(read("components/settings/data-management.tsx"), /合並/);
    for (const file of ["components/chat/chat-room.tsx", "components/chat/chat-settings-panel.tsx", "components/chat/mascot-chat-room.tsx"]) assert.doesNotMatch(read(file), /文本協議 API|編輯文本/);
    assert.match(read("lib/builtin-preset.ts"), /\[轉賬:金額:留言\]/);
});
