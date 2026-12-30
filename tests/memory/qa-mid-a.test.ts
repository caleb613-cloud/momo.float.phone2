// 查錯報告標「中」的：私聊、劇情、設定、世界書。每項都含平常操作照舊
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as chat from "../../lib/chat-storage";
import { applyVisionImagePromptLimit, previewPromptRequestSnapshot } from "../../lib/chat-engine";
import { simpleLLMCall } from "../../lib/api-helpers";
import { splitRegexKeys } from "../../lib/worldbook-keys";
import { isWorldBookEntryActivated } from "../../lib/llm-prompt-assembler";
import { formatOfflineTurnXml } from "../../lib/offline-prompt-builder";
import { futureDaysIn } from "../../lib/date-anchors";
import { parseChatText } from "../../lib/chat-text-import";
import { adaptChatOutputRules, CHAT_STYLE_RULE, LEGACY_CHAT_HUMAN_FEEL_RULE, LEGACY_CHAT_STYLE_RULE } from "../../lib/chat-alive";
import * as factory from "../../lib/preset-factory-compat";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { swapWholeLines } from "../../lib/whole-line";
import * as effects from "../../lib/chat-screen-effects";
import { formatToolsForPrompt, WEB_BROWSING_RULES } from "../../lib/tool-prompt";
import { loadNativeTimeline, prepareShortTermContext, setDirectChatBudgetWalkForTest } from "../../lib/short-term-assembler";
import { setLastSummarizedTimestamp } from "../../lib/memory-storage";
import { parseStoryFileOps, sameStoryThing, storyLineNumber } from "../../lib/story-file";
import { groupVoiceQuotes } from "../../lib/story-voice-groups";
import { localFn } from "./helpers/local-fn";

const at = (minute: number, day = 1) => new Date(Date.UTC(2025, 1, day, 0, minute)).toISOString();
const entry = (key: string, over = {}) => ({ id: "e", key, content: "x", constant: false, ...over }) as never;

test("刪除以下：新舊格式混在一起時，刪掉的就是畫面上排在後面的那些", () => {
    const { sid } = newChar();
    const row = (id: string, day: number, order?: number) => chat.upsertImportedChatMessage({ id, sessionId: sid, role: "user", content: id, status: "sent", createdAt: at(0, day), ...(order ? { order } : {}) });
    row("a", 20, 1); row("b", 18, 2); row("c", 19, 3);
    delete chat.loadChatMessages(sid).find(m => m.id === "c")!.order; // 很舊的訊息沒有排序編號
    for (const pick of ["a", "b", "c"]) {
        const shown = chat.loadChatMessages(sid).map(m => m.id);
        assert.deepEqual(chat.listChatMessagesToDelete(pick, true).map(m => m.id), shown.slice(shown.indexOf(pick)));
    }
    const shown = chat.loadChatMessages(sid).map(m => m.id);
    assert.deepEqual(chat.deleteChatMessagesFrom(shown[1]).map(m => m.id), shown.slice(1));
    assert.deepEqual(chat.loadChatMessages(sid).map(m => m.id), shown.slice(0, 1));
});

test("App 卡片：有指定給角色看的文字時，時間線跟聊天紀錄用同一份；沒指定照舊", () => {
    const { id, sid } = newChar();
    const card = (mediaData: object) => chat.pushChatMessage({ sessionId: sid, role: "user", content: "", mediaType: "app_card", mediaData } as never);
    card({ appHistoryText: "給他看的摘要", appCardBody: "長長的內容" }); card({ appName: "記帳", appCardTitle: "午餐", appCardBody: "便當" });
    const [first, second] = loadNativeTimeline(id).map(e => e.content);
    assert.match(first, /給他看的摘要/); assert.doesNotMatch(first, /長長的內容/); assert.match(second, /\[記帳卡片:午餐\]便當/);
});

test("線下帶私聊：補進來得晚、還沒整理的那則也帶得到，跟整段讀的結果一樣", () => {
    const { id, sid } = newChar({}, { skipSummarizedRaw: true, summarizedRawTail: 1, shortTermTokenBudget: 12000 });
    for (let i = 0; i < 5; i += 1) chat.pushChatMessage({ sessionId: sid, role: "user", content: `整理過${i}`, createdAt: at(i) });
    setLastSummarizedTimestamp(id, at(5));
    chat.upsertImportedChatMessage({ id: "late", sessionId: sid, role: "user", createdAt: at(3), content: "晚到的一句", status: "sent" });
    // 補進來的排回自己的時間，整段才是照時間排好的
    const rows = chat.loadChatMessages(sid); const order = new Map([...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((m, i) => [m.id, i + 1]));
    for (const m of rows) m.order = order.get(m.id);
    for (let i = 6; i < 26; i += 1) chat.pushChatMessage({ sessionId: sid, role: "user", content: `今天${i}`, createdAt: at(i) });
    const read = (walk: boolean) => { setDirectChatBudgetWalkForTest(walk); try { return JSON.stringify(prepareShortTermContext(id, "story", { userName: "小晴", history: [] }).unifiedRecentItems); } finally { setDirectChatBudgetWalkForTest(true); } };
    assert.match(read(true), /晚到的一句/); assert.equal(read(true), read(false)); assert.doesNotMatch(read(true), /整理過1/);
});

test("圖片名額：他還沒看到就收回的那張不占；看過的照算", () => {
    const { sid } = newChar();
    // 分兩輪傳：同一輪的會全部看（vision-size.test.ts）
    chat.pushChatMessage({ role: "user", sessionId: sid, mediaType: "image", content: "", mediaUrl: "a" });
    chat.pushChatMessage({ role: "assistant", sessionId: sid, content: "看到了" });
    const b = chat.pushChatMessage({ role: "user", sessionId: sid, mediaType: "image", content: "", mediaUrl: "b" });
    assert.deepEqual(applyVisionImagePromptLimit(chat.loadChatMessages(sid), 1).filter(m => m.mediaType === "image").map(m => m.mediaUrl), [undefined, "b"]);
    chat.retractChatMessage(b.id);
    assert.equal(applyVisionImagePromptLimit(chat.loadChatMessages(sid), 1)[0].mediaUrl, "a");
});

test("追問：她回過話以後重新算，每一次追問前面都有自己的間隔", async () => {
    const { sid } = newChar(); const session = chat.loadChatSessions().find(s => s.id === sid)!;
    for (let round = 0; round < 2; round += 1) {
        chat.pushChatMessage({ sessionId: sid, role: "user", content: `早${round}` });
        chat.pushChatMessage({ sessionId: sid, role: "assistant", content: `還在嗎${round}`, followUpIndex: 1 });
    }
    const shown = JSON.stringify(await previewPromptRequestSnapshot(session, chat.loadChatMessages(sid), { followUpCount: 1 }));
    assert.equal((shown.match(/對方沒有回覆你的訊息，距上次回覆/g) ?? []).length, 3);
});

test("Anthropic 直連：兩段系統文字都送出去；一段和沒有的照舊", async () => {
    const bodies: any[] = [], real = globalThis.fetch;
    globalThis.fetch = (async (_: unknown, init: { body: string }) => { bodies.push(JSON.parse(init.body)); return new Response(JSON.stringify({ content: [{ type: "text", text: "好" }] })); }) as never;
    try {
        const config = { id: "c", name: "c", provider: "Anthropic", apiKey: "fixture", defaultModel: "claude-x", baseUrl: "" } as never;
        const ask = (...system: string[]) => simpleLLMCall(config, [...system.map(content => ({ role: "system" as const, content })), { role: "user", content: "嗨" }]);
        await ask("規則", "世界觀"); await ask("規則"); await ask();
    } finally { globalThis.fetch = real; }
    assert.deepEqual(bodies.map(b => b.system), ["規則\n\n世界觀", "規則", undefined]);
});

test("世界書：夢、櫻、樹的簡繁互相認得，不相干的字不會誤開；[(] 裡的括號不拆壞次數", () => {
    for (const [key, said] of [["夢境", "梦境"], ["櫻花", "樱花"], ["树", "樹"], ["機場", "机场"]]) assert.equal(isWorldBookEntryActivated(entry(key), said), true, key);
    assert.equal(isWorldBookEntryActivated(entry("機"), "杀"), false);
    assert.deepEqual(splitRegexKeys("^[(]a{1,3}$"), ["^[(]a{1,3}$"]);
    assert.equal(isWorldBookEntryActivated(entry("^[(]a{1,3}$", { use_regex: true }), "(aa"), true);
    assert.deepEqual(splitRegexKeys("貓,[a,b],(c,d)"), ["貓", "[a,b]", "(c,d)"]); assert.deepEqual(splitRegexKeys("(壞,掉"), ["(壞", "掉"]);
});

test("線下：原文只留了空的摘要標籤時，補提的摘要照樣帶上；有寫的不重複", () => {
    const turn = (rawText: string, summaryTag?: string) => formatOfflineTurnXml({ rawText, summary: "一起看海", summaryTag, assistantContent: "" } as never);
    assert.equal(turn("<content>海邊</content>\n<summary>\n</summary>"), "<content>海邊</content>\n<summary>\n一起看海\n</summary>");
    assert.equal(turn("<content>海邊</content><記>  </記>", "記"), "<content>海邊</content>\n<記>\n一起看海\n</記>");
    assert.equal(turn("<summary>原本的</summary>"), "<summary>原本的</summary>");
    assert.equal(turn("<content>海邊</content>"), "<content>海邊</content>\n<summary>\n一起看海\n</summary>");
});

test("8/10 分是分數不是日子；真的日期照認", () => {
    const days = (text: string) => futureDaysIn(text, "2026-03-01").map(d => d.day);
    assert.deepEqual(days("這部片我打 8/10 分"), []); assert.deepEqual(days("這部片 8/10分"), []);
    assert.deepEqual(days("8/10 分組報告"), ["2026-08-10"]); assert.deepEqual(days("8/10 見"), ["2026-08-10"]);
});

test("匯入對話：不存在的時差不算出跨年的日期；正常的照算", async () => {
    const time = async (zone: string) => (await parseChatText(`2025-01-01T00:00:00${zone} 阿晴：晚安`)).lines[0].time;
    assert.equal(await time("+00:90"), null); assert.equal(await time("+25:00"), null);
    assert.equal(await time("+05:30"), Date.UTC(2024, 11, 31, 18, 30)); assert.equal(await time("Z"), Date.UTC(2025, 0, 1));
});

test("出廠規則：同一行自己加過字的整行留著；沒動過的照樣換新", () => {
    const mine = `${LEGACY_CHAT_STYLE_RULE}但只對會議生效`;
    assert.equal(adaptChatOutputRules("chat_output_format", mine, false), mine);
    assert.ok(adaptChatOutputRules("chat_output_format", `甲\r\n${LEGACY_CHAT_STYLE_RULE}\r\n乙`, false).includes(CHAT_STYLE_RULE));
    assert.ok(!adaptChatOutputRules("chat_output_format", LEGACY_CHAT_HUMAN_FEEL_RULE, false).includes("Behave like"));
    const group = `${factory.PREV_GROUP_TENSION_RULE}但他從不這樣。`;
    assert.equal(factory.adaptGroupChatFactoryText(group), group);
    assert.equal(factory.adaptGroupChatFactoryText(factory.PREV_GROUP_TENSION_RULE), factory.GROUP_TENSION_RULE);
    const moments = (rest: string) => `<moments_comment_instruction>\n${factory.LEGACY_MOMENTS_COMMENT_TONE_RULE}${rest}`;
    assert.equal(factory.adaptMomentsCommentFactoryText(moments("，僅限老朋友")), moments("，僅限老朋友"));
    assert.ok(factory.adaptMomentsCommentFactoryText(moments("")).includes(factory.MOMENTS_COMMENT_TONE_RULE));
    assert.equal(swapWholeLines("甲\n乙\n丙\n乙尾", "乙", null), "甲\n丙\n乙尾");
});

test("圍觀群的線下：不再叫他們以她為中心；她在的群照舊", () => {
    const raw = createBuiltinPreset().prompts.find(p => p.content?.includes("<group_chat_offline_format>"))!.content!;
    const seen = factory.adaptSpectatorOfflineText(raw);
    assert.match(raw, /以 \{\{user\}\} 為中心/); assert.doesNotMatch(seen, /以 \{\{user\}\} 為中心|根據 \{\{user\}\} 的輸入|跟隨 \{\{user\}\}|落回了\{\{user\}\}/);
    assert.equal(seen.split("\n").length, raw.split("\n").length); assert.equal(factory.adaptSpectatorOfflineText("以 {{user}} 為中心"), "以 {{user}} 為中心");
   
});

test("特效說明：只寫開著的；全開時一字不變，只剩表情雨就不寫", () => {
    effects.resetBuiltinScreenEffectSettings(); effects.resetChatScreenEffectRules();
    const all = effects.buildScreenEffectPromptHint();
    assert.match(all, /煙花「🎆」、愛心「💗」、禮花「🎊」、炸彈「💣」、擲骰子「🎲」。圖示夾在其他文字裡不會觸發。擲骰子會擲出 1-6 點/);
    const set = (on: boolean, but: Partial<Record<string, boolean>> = {}) => effects.saveBuiltinScreenEffectSettings(Object.fromEntries(effects.BUILTIN_SCREEN_EFFECTS.map(e => [e.type, { enabled: but[e.type] ?? on }])) as never);
    set(true, { dice: false }); assert.doesNotMatch(effects.buildScreenEffectPromptHint(), /骰|點數/); assert.match(effects.buildScreenEffectPromptHint(), /煙花/);
    set(false); assert.equal(effects.buildScreenEffectPromptHint(), "");
    effects.resetBuiltinScreenEffectSettings();
});

test("查網頁：只開一個工具時不叫他用沒開的；兩個都開一字不變", () => {
    const say = (...names: string[]) => formatToolsForPrompt(names.map(name => ({ name, description: "" })) as never);
    assert.ok(say("網頁搜尋", "檢視網頁").includes(WEB_BROWSING_RULES));
    const view = say("檢視網頁"), search = say("網頁搜尋");
    assert.doesNotMatch(view, /用「網頁搜尋」|去搜尋|先搜尋/); assert.doesNotMatch(search, /「檢視網頁」/);
    for (const text of [view, search]) assert.match(text, /禁止沒搜尋、沒讀取就假裝看過，禁止編造/);
    assert.doesNotMatch(say("別的"), /查網頁規則/);
});

test("語音條重寫口語：帶上那一條原本要說的話", async () => {
    const sent: any[] = [];
    const run = localFn("components/chat/chat-room.tsx", "regenerateVoiceMessageLabel", {
        session: { id: "s", isGroup: false }, loadChatMessages: () => [{ id: "m", role: "user", content: "嗨" }], window: { setTimeout, clearTimeout }, VOICE_REGEN_TIMEOUT_MS: 1000,
        generateChatCompletion: async (_: unknown, history: unknown[]) => { sent.push(history); return "說"; }, extractVoiceSpokenText: (x: string) => x, isAbortLikeError: () => false, buildToneRule: () => "", resolveVoiceConfig: () => null,
    });
    assert.deepEqual([await run("早上買花"), await run("晚上看海")], ["說", "說"]);
    assert.deepEqual(sent.map(h => [h.length, h.at(-1).role, /「(.+?)」/.exec(h.at(-1).content)![1]]), [[2, "system", "早上買花"], [2, "system", "晚上看海"]]);
});

test("外掛擋下傳送：字放回空的輸入框；她又打了新的就不動；沒擋的照送", async () => {
    const send = async (cancelled: boolean, typed: string) => {
        let box = typed; const saved: string[] = [];
        const run = localFn("components/chat/chat-room.tsx", "handleSendText", {
            ensureGroupSpeakPermission: () => true, isRevealing: () => false, isGenerating: false, session: { id: "s", isGroup: false }, cancelFollowUp() {}, quotingMessage: null, setQuotingMessage() {},
            isDiceOnlyMessage: () => false, pushChatMessage: (m: { content: string }) => { saved.push(m.content); return m; }, setMessages() {}, setPendingGenerate() {}, showChatToast() {},
            getChatPluginHookBus: () => ({ hasHandlers: () => true }), pluginSendRef: { current: Promise.resolve() }, runChatPluginTransform: async (_: string, p: object) => ({ ...p, cancelled }),
            chatTextInputRef: { current: { getText: () => box, appendText: (t: string) => { box += t; } } },
        });
        assert.equal(run("寫了很久"), true); await new Promise(r => setTimeout(r, 5)); return [box, saved];
    };
    assert.deepEqual(await send(true, ""), ["寫了很久", []]); assert.deepEqual(await send(true, "新的"), ["新的", []]); assert.deepEqual(await send(false, ""), ["", ["寫了很久"]]);
});

test("貼圖聯想：他正在回、沒送成時草稿留著；送成才清", () => {
    for (const ok of [true, false]) {
        let cleared = 0;
        localFn("components/chat/chat-room.tsx", { has: "if (onSendSticker(name, url) === false) return;", inner: true }, { onSendSticker: () => ok, clearDraft: () => { cleared += 1; } })("晚安", "u");
        assert.equal(cleared, ok ? 1 : 0);
    }
});

test("聊天資訊換頭像：自己的和對方的各自認最後一次", async () => {
    const waits: ((v: string) => void)[] = [], own: string[] = [], his: string[] = [], bindings = {
        avatarPickRef: { current: { own: 0, character: 0 } }, fileToAvatarDataUrl: () => new Promise<string>(r => waits.push(r)), setAvatarRevision() {}, notifyAvatarChange: false,
        updateSession: (x: { userAvatarOverride: string }) => own.push(x.userAvatarOverride), loadCharacters: () => [{ id: "c" }], saveCharacters: (l: { avatar: string }[]) => his.push(l[0].avatar), session: { contactId: "c" },
    };
    const file = "components/chat/chat-settings-panel.tsx", mine = localFn(file, "updateOwnAvatar", bindings), hisOne = localFn(file, "updateCharacterAvatar", bindings);
    const all = [mine({}), mine({}), hisOne({})]; waits[2]("他"); waits[1]("新"); waits[0]("舊"); await Promise.all(all);
    assert.deepEqual([own, his], [["新"], ["他"]]);
});

test("劇情檔案：「不要改1」不算編號；零下和負的溫度跟正的不是同一件", () => {
    assert.ok(Number.isNaN(storyLineNumber("不要改1"))); assert.deepEqual([storyLineNumber("第 3 條"), storyLineNumber("３")], [3, 3]);
    const shown = [{ id: "a", kind: "said", text: "明天見" }] as never;
    assert.equal(parseStoryFileOps("更新｜不要改1｜取消", shown, () => "n").length, 0); assert.equal(parseStoryFileOps("更新｜1｜後天見", shown, () => "n").length, 1);
    for (const cold of ["-10", "−10", "零下 10", "負10"]) assert.equal(sameStoryThing(`室外溫度為 ${cold} 度`, "室外溫度為 10 度"), false, cold);
    assert.equal(sameStoryThing("營業時間 7-10 點", "營業時間 7-10 點。"), true);
});

test("朗讀：一人一句、用冒號帶出來的分兩組；同一個人連著說的照樣合成一組", () => {
    const groups = (text: string) => groupVoiceQuotes(text, [...text.matchAll(/「([^」]+)」/g)].map(m => ({ start: m.index, end: m.index + m[0].length, text: m[1] })));
    assert.deepEqual(groups("她說：「你好。」他說：「早。」"), [0, 1]);
    assert.deepEqual(groups("他說：「你好。」他又說：「早。」"), [0, 0]); assert.deepEqual(groups("「你好。」他笑了笑，「早。」"), [0, 0]);
});

test("劇情字型：還在讀檔時改套網址，慢的那個不蓋回來", () => {
    const files: any[] = [], sets: any[] = [], ref = { current: 0 };
    class Reader { result = "data:x"; onload?: () => void; constructor() { files.push(this); } readAsDataURL() {} }
    const page = "components/story/story-settings-page.tsx", shared = { fontPickRef: ref, window: { alert() {} }, setFontUrlDraft() {}, props: { uiPrefs: {}, onUiPrefsChange: (x: any) => sets.push(x.customFontUrl ?? x.customFontDataUrl) } };
    const read = localFn(page, "readCustomFont", { ...shared, FileReader: Reader }), apply = localFn(page, "applyCustomFontUrl", { ...shared, fontUrlDraft: "https://a.invalid/f.woff2" });
    const reset = localFn(page, { has: "customFontName: undefined }", inner: true }, shared);
    read({ name: "a.ttf", size: 1, type: "" }); apply(); files[0].onload(); assert.deepEqual(sets, ["https://a.invalid/f.woff2"]);
    read({ name: "b.ttf", size: 1, type: "" }); reset(); files[1].onload(); assert.deepEqual(sets.slice(1), [undefined]);
    read({ name: "c.ttf", size: 1, type: "" }); files[2].onload(); assert.equal(sets.at(-1), "data:x");
});

test("很舊的世界書清單：兩本用了同一個編號，搬進去兩本都在；一模一樣的只留一本", () => {
    const split = localFn("lib/settings-db.ts", "splitSameIds");
    assert.deepEqual(split([{ id: "one", name: "甲" }, { id: "one", name: "乙" }, { id: "one", name: "甲" }, { id: "one_2", name: "丙" }]).map((b: any) => [b.id, b.name]), [["one", "甲"], ["one_3", "乙"], ["one_2", "丙"]]);
    assert.equal(split(null), null);
});
