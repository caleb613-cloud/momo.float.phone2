import test from "node:test";
import assert from "node:assert/strict";
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { localFn } from "./helpers/local-fn";
import { kvSet } from "../../lib/kv-db";
import { halfWidthDigits, readMoney, readNumber } from "../../lib/number-draft";
import { clipText } from "../../lib/clip-text";
import { compareTime } from "../../lib/time-order";
import * as cal from "../../lib/calendar-utils";
import { loadCalendarWeekPlan, upsertCalendarScheduleItem } from "../../lib/calendar-storage";
import { loadDiaryEntries, normalizeDiaryEntry } from "../../lib/diary-entry-storage";
import { parseLetterInReply } from "../../lib/letter-tag";
import { mentionsHisLetter } from "../../lib/letter-notices";
import { extractScopedReplies } from "../../lib/moments-reply-target";
import { parseEndingOutput, parseQuizPick } from "../../lib/strategy-book";
import { parseWorldBookFromJson } from "../../lib/settings-storage";
import { isWorldBookEntryActivated } from "../../lib/llm-prompt-assembler";
import { splitRegexKeys } from "../../lib/worldbook-keys";
import { convertSillyTavernWorldBook, toSillyTavernWorldBook } from "../../lib/sillytavern-worldbook";
import { fireFocusMoment, loadFocusSession, startFocusSession } from "../../lib/focus";
import { VOCAB_KEY, dueWords, loadVocab } from "../../lib/vocab";
import { mergeTranslation, parseLrc } from "../../lib/music-lyrics";
import * as interview from "../../lib/interview-magazine-memory";
import { wrapTextToLines } from "../../lib/reading-line-wrap";
import { settleRound } from "../../lib/map-round";
import { loadCoCreateProjectionEntries, recordCoCreateProjectionEvent } from "../../lib/cocreate-memory";
import { loadGameProjectionEntries, parseGameRoleSlots, recordGameProjectionEvent } from "../../lib/game-storage";
import { applyMixMacros } from "../../lib/mixology/assembler";
import { fetchHotNewsDigest, loadCachedDigest } from "../../lib/hot-news";
import { loadRealWorldSettings } from "../../lib/real-world/types";
import { parseBridgeItem } from "../../lib/reality-bridge/storage";
import { validateMenstrualSettings } from "../../lib/menstrual-storage";
import { hasSentFlowerToday, sendFlower } from "../../lib/resource-hub-flowers";

test("金額 1.005 進位成 1.01，其他照舊", () => {
    for (const [text, want] of [["1.005", 1.01], ["1.004", 1], ["0.005", 0.01], ["1,200.5", 1200.5], ["8.345", 8.35]] as const) assert.equal(readMoney(text).amount, want, text);
});

test("截字不留半個表情；時間照實際先後比", () => {
    assert.equal(clipText("a".repeat(17) + "🙂", 18), "a".repeat(17));
    assert.equal(clipText("短", 18), "短");
    assert.equal(clipText("a".repeat(16) + "🙂b", 18), "a".repeat(16) + "🙂");
    assert.ok(compareTime("2026-01-01T00:01:00+08:00", "2025-12-31T23:30:00Z") < 0);
    assert.ok(compareTime("亂寫1", "亂寫2") < 0);
});

test("日曆：表情連膚色和職業留著，細節截斷不切壞表情", () => {
    const [emoji, plain] = ["👩🏽‍⚕️", "☕️"];
    assert.equal(cal.sanitizeScheduleEmoji(`看診 ${emoji}`), emoji);
    assert.equal(cal.sanitizeScheduleEmoji(plain), plain);
    assert.equal(cal.sanitizeScheduleEmoji("無"), "");
    const { id } = newChar();
    upsertCalendarScheduleItem("character", id, "2026-12-28", { date: "2026-12-28", startTime: "09:00", endTime: "10:00", location: "家", title: "看書", source: "manual", detail: "a".repeat(79) + "🙂" } as never);
    assert.equal(loadCalendarWeekPlan("character", id, "2026-12-28")!.items[0].detail, "a".repeat(79));
});

test("日記沒寫標題時，從內文取的標題不切壞表情", () => {
    const entry = normalizeDiaryEntry({ id: "d", characterId: "c", body: "a".repeat(19) + "🙂後面", createdAt: "2026-12-28T00:00:00Z" })!;
    assert.equal(entry.title, "a".repeat(19));
    assert.equal(entry.body, "a".repeat(19) + "🙂後面");
});

test("日記：不同時區寫的，照實際時間新到舊", () => {
    const row = (id: string, createdAt: string) => ({ id, characterId: "c", body: "x", createdAt });
    kvSet("ai_phone_diary_entries_v1", JSON.stringify([row("a", "2026-01-01T00:01:00+08:00"), row("b", "2025-12-31T23:30:00Z"), row("c", "2025-12-01T00:00:00Z")]));
    assert.deepEqual(loadDiaryEntries().map(e => e.id), ["b", "a", "c"]);
});

test("時光信：天數讀對，寫怪了也不把信丟掉", () => {
    const days = (text: string) => parseLetterInReply(`標題：新年\n幾天後寄到：${text}\n你好`)?.days;
    for (const [text, want] of [["3 天", 3], ["３", 3], ["1,000", 365], ["2.9", 3], ["-30", 1], ["約 7 天", 7], ["3-5 天", 3], ["0", 1], ["不知道", undefined]] as const) assert.equal(days(text), want, text);
});

test("問轉帳、包裹收到沒，不算問過他寄的信；真的問信照舊算", () => {
    for (const text of ["上週的轉帳收到了嗎？", "包裹拿到了沒？", "有沒有收到我的紅包？"]) assert.equal(mentionsHisLetter(text, "character"), false, text);
    for (const text of ["寄給妳的收到了嗎？", "收到了沒？", "妳有沒有收到？", "轉帳收到了嗎？信呢？", "信有收到嗎"]) assert.equal(mentionsHisLetter(text, "character"), true, text);
});

test("朋友圈：同樣的字，回到實際時間最新的那則", () => {
    const comments = [{ id: "a", content: "好", createdAt: "2026-01-01T00:01:00+08:00" }, { id: "b", content: "好", createdAt: "2025-12-31T23:30:00Z" }];
    assert.equal(extractScopedReplies("[回覆 『好』]嗯[/回覆]", comments).replies[0].comment.id, "b");
});

test("攻略本：英文單字裡的字母不算選項；全形負分讀得到", () => {
    const pick = (text: string) => parseQuizPick(`【選擇】${text}`)?.picked;
    for (const [text, want] of [["cannot decide", undefined], ["B", 1], ["選Ｃ", 2], ["b.", 1], ["I'd pick a book: B", 1], ["A、陪你", 0]] as const) assert.equal(pick(text), want, text);
    const delta = (text: string) => parseEndingOutput(`【心動】${text}\n【結局】完\n【正文】就這樣\n【評語】好`)?.delta;
    for (const [text, want] of [["－５", -5], ["+3", 3], ["＋３", 3], ["− 4", -4], ["5 10", 5]] as const) assert.equal(delta(text), want, text);
});

const book = (entry: object) => parseWorldBookFromJson(JSON.stringify({ name: "b", entries: [{ content: "x", key: "雨", ...entry }] }))!.entries[0];
test("世界書匯入：編號 0、空白機率、全形排序都照意思讀", () => {
    assert.equal(book({ uid: 0 }).uid, "0");
    assert.equal(book({ uid: "a" }).uid, "a");
    assert.ok(book({}).uid);
    assert.deepEqual([book({ probability: "  " }).probability, book({ probability: 0 }).probability, book({ probability: "30" }).probability], [100, 0, 30]);
    assert.deepEqual([book({ insertion_order: "１" }).insertion_order, book({ insertion_order: "?" }).insertion_order, book({ order: -3 }).insertion_order], [1, 50, -3]);
});

test("世界書正規式：括號裡的逗號不拆，沒成對照舊；酒館的多行旗標匯入匯出都在", () => {
    assert.deepEqual(splitRegexKeys("^雨{1,3}$, 雪(a,b), [x,y], c\\,d"), ["^雨{1,3}$", "雪(a,b)", "[x,y]", "c\\,d"]);
    assert.deepEqual(splitRegexKeys("a(b,c"), ["a(b", "c"]);
    assert.ok(isWorldBookEntryActivated(book({ key: "^雨{1,3}$", use_regex: true }), "雨雨"));
    const make = (name: string) => ({ id: "b", name, entries: [] }) as never;
    const st = (key: string[]) => convertSillyTavernWorldBook({ entries: { 0: { uid: 0, key, content: "x" } } }, "b", make, () => "u")!;
    const multi = st(["/^雨$/m"]);
    assert.ok(isWorldBookEntryActivated(multi.entries[0], "今天\n雨\n明天"));
    assert.ok(!isWorldBookEntryActivated(st(["/^雨$/"]).entries[0], "今天\n雨\n明天"));
    assert.equal(st(["/^雨$/i"]).entries[0].key, "^雨$");
    const back = toSillyTavernWorldBook(multi) as { entries: Record<string, { key: string[] }> };
    assert.deepEqual(back.entries["0"].key, ["/^雨$/m"]);
});

test("專注：沒有角色就沒問模型，不占次數；有角色照算一次", async () => {
    const s = startFocusSession("missing", 5);
    await fireFocusMoment(s.id, "start");
    assert.equal(loadFocusSession()!.calls, 0);
    assert.ok(loadFocusSession()!.lines.start);
    const { id } = newChar();
    setModel(() => "開始吧");
    const real = startFocusSession(id, 5);
    await fireFocusMoment(real.id, "start");
    assert.deepEqual([loadFocusSession()!.calls, calls.length], [1, 1]);
});

test("背單字：日期讀不懂的今天就複習；補的編號不撞號", () => {
    kvSet(VOCAB_KEY, JSON.stringify([{ id: "vw_fix_1", word: "a", meaning: "a", due: "bad" }, { word: "b", meaning: "b", due: "2099-01-01" }, { word: "c", meaning: "c", due: "2026-02-30" }]));
    const words = loadVocab();
    assert.equal(new Set(words.map(w => w.id)).size, 3);
    assert.equal(words[0].id, "vw_fix_1");
    assert.deepEqual(dueWords(words).map(w => w.word), ["a", "c"]);
});

test("歌詞：翻譯配給最近的那一行，加號的偏移也認得", () => {
    const merged = (a: string, b: string) => mergeTranslation(parseLrc(a), b).map(l => l.trans);
    assert.deepEqual(merged("[00:01.24]a", "[00:01.26]甲"), ["甲"]);
    assert.deepEqual(merged("[00:01.01]a\n[00:01.10]b", "[00:01.01]甲\n[00:01.10]乙"), ["甲", "乙"]);
    assert.deepEqual(merged("[00:01.00]a\n[00:05.00]b", "[00:05.40]乙\n[00:09.00]丙"), [undefined, "乙"]);
    assert.equal(parseLrc("[offset:+200]\n[00:01.00]a")[0].time, 1.2);
    assert.equal(parseLrc("[offset:-200]\n[00:01.00]a")[0].time, 0.8);
});

test("查手機：「週一」跟「星期一」排在同一個時間", () => {
    const rank = localFn("components/checkphone/checkphone-chat-page.tsx", "parseCheckPhoneTimeRank");
    assert.ok(rank("週一 12:30") > 0);
    for (const day of ["一 12:30", "日"]) assert.equal(rank(`週${day}`), rank(`星期${day}`));
});

test("訪談：改了受訪的人，舊的人不再記得這期；別期不動；時間照實際先後", () => {
    const base = { issueId: "i", issueNumber: 1, title: "t", theme: "花", userName: "乙", characterNames: ["甲"], characterIds: ["A"], timestamp: "2025-01-01T00:01:00+08:00", summary: "雨傘" };
    interview.recordInterviewMagazineProjectionEvent(base);
    interview.recordInterviewMagazineProjectionEvent({ ...base, issueId: "j" });
    assert.equal(interview.loadInterviewMagazineProjectionEntries("A", { afterTimestamp: "2024-12-31T23:30:00Z" }).length, 0);
    interview.recordInterviewMagazineProjectionEvent({ ...base, characterIds: ["B"] });
    assert.deepEqual(interview.loadInterviewMagazineProjectionEntries("A").map(e => e.issueId), ["j"]);
    assert.equal(interview.loadInterviewMagazineProjectionEntries("B").length, 1);
});

test("閱讀斷行：表情不拆兩行，標點往回帶也不超出，字一個不少", () => {
    const count = (s: string) => Array.from(s).length;
    assert.deepEqual(wrapTextToLines("甲👍🏽", 2, count), ["甲", "👍🏽"]);
    assert.deepEqual(wrapTextToLines("甲乙丙。", 3, count), ["甲乙", "丙。"]);
    const wide = (s: string) => Array.from(s).reduce((n, c) => n + (c === "甲" ? 3 : c === "。" ? 2 : 1), 0);
    const lines = wrapTextToLines("a甲。a甲。", 4, wide);
    assert.ok(lines.every(l => wide(l) <= 4));
    assert.equal(lines.join(""), "a甲。a甲。");
});

const save = { hp: 10, director: { mainArc: { currentStage: 0, stageResults: [] }, keyItems: [], keyNpcsMet: [] }, mainQuestStage: 0, agents: ["a", "b"].map(characterId => ({ characterId, hp: 10, discoveredNodes: [], currentNodeId: "家" })), discoveredNodes: [], visitedNodes: [], journal: [], keyChoices: [], playerStats: {} };
const round = (event: object, over: object = {}) => settleRound(save as never, event as never, { mainQuestEvent: false, mainQuestStageCount: 2, nodes: [{ name: "城", id: "c", regionIdx: 1 }] as never, actionText: "", playerName: "我", nameOf: () => "月", ...over }).save;
test("冒險：支線不推主線、同名只扣一個、不在隊裡的人不開地圖、全隊移動一個不漏", () => {
    const side = round({ advanceMainQuest: true });
    assert.deepEqual([side.mainQuestStage, side.director.mainArc.currentStage], [0, 0]);
    const main = round({ advanceMainQuest: true }, { mainQuestEvent: true });
    assert.deepEqual([main.mainQuestStage, main.director.mainArc.currentStage], [1, 1]);
    assert.deepEqual(round({ lost: ["月:HP-3"] }).agents.map(a => a.hp), [7, 10]);
    assert.deepEqual(round({ moveTo: { 陌生人: "城" } }).discoveredNodes, []);
    assert.deepEqual(round({ moveTo: { 月: "城" } }).agents.map(a => a.currentNodeId), ["c", "家"]);
    assert.deepEqual(round({ moveTo: "城" }).agents.map(a => a.currentNodeId), ["c", "c"]);
});

test("共創：同一時間寫滿時留最新的；作品和章節編號湊起來一樣也各自留著", () => {
    const put = (characterId: string, sessionId: string, chapterId: string, memory = "x") => recordCoCreateProjectionEvent({ characterId, sessionId, chapterId, memory, timestamp: "2026-02-28T12:30:00Z", title: "書", partnerName: "甲", userName: "乙" });
    for (let i = 0; i < 41; i++) put("b", "1", String(i));
    const kept = loadCoCreateProjectionEntries("b").map(e => e.chapterId);
    assert.ok(kept.includes("40") && !kept.includes("0"));
    put("c", "a_b", "c"); put("c", "a", "b_c"); put("c", "a", "b_c", "新的");
    assert.deepEqual(loadCoCreateProjectionEntries("c").map(e => e.memory), ["x", "新的"]);
});

test("遊戲：中文的角色位置各有編號；不同遊戲、不同角色的同號事件不互蓋", () => {
    assert.deepEqual(parseGameRoleSlots(JSON.stringify([{ id: "甲", label: "甲" }, { id: "乙", label: "乙" }, { id: "a b", label: "c" }])).map(s => s.id), ["甲", "乙", "a_b"]);
    const add = (localGameId: string, characterId: string, summary = "x") => recordGameProjectionEvent({ localGameId, remoteTemplateId: "t", templateTitle: "t", characterId, characterName: "阿澈", playerName: "小晴", summary, eventId: "1" });
    add("g1", "A"); add("g2", "A"); add("g1", "B"); add("g1", "B", "新的");
    assert.equal(loadGameProjectionEntries("A").length, 2);
    assert.deepEqual(loadGameProjectionEntries("B").map(e => e.summary), ["新的"]);
});

test("特調：名字照原樣放進去", () => {
    assert.equal(applyMixMacros("嗨{{char}}、{{ User }}", "A$&", "乙"), "嗨A$&、乙");
    assert.equal(applyMixMacros("{{char}}", "甲{{user}}", "乙"), "甲{{user}}");
    assert.equal(applyMixMacros("{{char}}", "<b>", "乙", undefined, { escapeHtml: true }), "&lt;b&gt;");
});

test("熱點：整批不能用時留著舊的；比較舊的晚回來不蓋新的；真的沒新聞照存", async t => {
    const item = { title: "標題", link: "https://a.test/1" };
    let reply: object = { updatedAt: "2026-12-28T10:00:00Z", items: [item] };
    t.mock.method(globalThis, "fetch", async () => Response.json(reply));
    await fetchHotNewsDigest();
    reply = { updatedAt: "2026-12-28T11:00:00Z", items: [null, {}] };
    await assert.rejects(fetchHotNewsDigest());
    assert.equal(loadCachedDigest()!.items.length, 1);
    reply = { updatedAt: "2026-12-28T09:00:00Z", items: [{ ...item, title: "舊的" }] };
    assert.equal((await fetchHotNewsDigest()).items[0].title, "標題");
    reply = { updatedAt: "2026-12-28T12:00:00Z", items: [] };
    await fetchHotNewsDigest();
    assert.equal(loadCachedDigest()!.items.length, 0);
});

test("現實世界：空白的隱藏地點不變成零度；空白半徑用預設；真的 0 留著", () => {
    const normalize = localFn("lib/real-world/types.ts", "normalizeLocation", {
        defaultUserLocationSettings: () => ({ zones: [], share: {} }), MAX_PRIVACY_ZONES: 9, LOCATION_SHARE_ALL: {}, numberOf: localFn("lib/real-world/types.ts", "numberOf"),
    });
    const zones = normalize({ zones: [{ lat: " ", lng: null }, { lng: 1 }, { lat: 0, lng: 0, radiusM: "" }, { lat: "25.1", lng: 121, radiusM: 300 }] }).zones;
    assert.deepEqual(zones.map((z: { lat: number; radiusM: number }) => [z.lat, z.radiusM]), [[0, 500], [25.1, 300]]);
    assert.ok(loadRealWorldSettings());
});

test("現實橋：太長的物件還是讀得懂的 JSON，文字不切壞表情，剛好的不動", () => {
    const payload = (value: unknown) => parseBridgeItem("x", JSON.stringify({ type: "t", payload: value }))!.payload;
    const long = JSON.parse(payload({ note: "a".repeat(9000), step: 12 }));
    assert.equal(long.step, 12);
    assert.ok(payload({ note: "a".repeat(9000) }).length <= 8000);
    assert.equal(payload("a".repeat(7999) + "🙂"), "a".repeat(7999));
    assert.equal(payload("a".repeat(8000)).length, 8000);
    assert.equal(payload({ a: 1 }), '{"a":1}');
    assert.equal(payload(undefined), '""');
    assert.ok(payload(Array.from({ length: 5000 }, (_, i) => i)).length <= 8000);
});

test("築境：間距空白或 0 不生成、面板留著；有填照常", () => {
    const run = (spacingInput: string) => {
        let shown = true, made = 0, focused = 0;
        localFn("components/world-builder/PropertyPanel.tsx", { has: "onArray(id," }, { spacingInput, id: "a", arrayAxis: 0, arrayCount: 3, arraySpacing: 2, onArray: () => { made += 1; }, setShowArray: (v: boolean) => { shown = v; } })
            ({ currentTarget: { parentElement: { querySelector: () => ({ focus: () => { focused += 1; } }) } } });
        return [shown, made, focused];
    };
    assert.deepEqual([run(""), run("0"), run("0.5"), run("-2")], [[true, 0, 1], [true, 0, 1], [false, 1, 0], [false, 1, 0]]);
});

test("自訂應用寫行程：不存在的日期、結束比開始早都不收", () => {
    const file = "lib/custom-app-host-api.ts", cleanText = localFn(file, "cleanText");
    const item = localFn(file, "normalizeCalendarItem", { cleanText, ...cal }), week = localFn(file, "normalizeWeekStart", { cleanText, ...cal });
    const row = { date: "2028-02-29", title: "走走", start: "9:00", end: "10:00" };
    assert.equal(item(row).startTime, "09:00");
    for (const over of [{ date: "2026-02-29" }, { end: "08:00" }, { end: "09:00" }]) assert.throws(() => item({ ...row, ...over }));
    assert.equal(week({ date: "2026-12-30", weekStart: "2025-99-99" }), "2026-12-28");
    assert.equal(week({ weekStart: "2026-12-21" }), "2026-12-21");
});

test("經期設定：全形讀得到，看不懂的不存成最小值", () => {
    assert.equal(readNumber("２８"), 28);
    assert.ok(validateMenstrualSettings({ cycleLength: Number.NaN, periodLength: 5 }));
    assert.ok(validateMenstrualSettings({ cycleLength: 28, periodLength: Number.NaN }));
    assert.equal(validateMenstrualSettings({ cycleLength: 28, periodLength: 5 }), null);
});

test("送花：回來的不是確認就不算送過，可以再試", async t => {
    let reply = () => new Response("讀取中…");
    t.mock.method(globalThis, "fetch", async () => reply());
    assert.deepEqual([await sendFlower("https://hub.test", "x"), hasSentFlowerToday("x")], [false, false]);
    reply = () => Response.json({ ok: true });
    assert.deepEqual([await sendFlower("https://hub.test", "x"), hasSentFlowerToday("x")], [true, true]);
});

test("小紅書：全形的「等１２人」讀得到", () => {
    const file = "components/xiaohongshu/xiaohongshu-app.tsx";
    const parse = localFn(file, "parseNotificationCountFromText", { halfWidthDigits, parseCompactCountLabel: localFn(file, "parseCompactCountLabel") });
    assert.deepEqual(["等１２人", "等 1,200 人", "等 1.2 萬人", "小滿"].map(s => parse(s)), [12, 1200, 12000, 1]);
});

test("主題顏色：四位色碼、新寫法、全透明都讀對", () => {
    const file = "components/phone-theme-app.tsx";
    const parse = (value: string): { hex: string; alpha: number } => localFn(file, "parseColorAlpha", { parseColorAlpha: (v: string) => localFn(file, "parseColorAlpha")(v) })(value);
    assert.deepEqual(parse("#f000"), { hex: "#ff0000", alpha: 0 });
    assert.deepEqual(parse("rgb(255 0 0 / 50%)"), { hex: "#ff0000", alpha: 0.5 });
    assert.deepEqual(parse("rgba(1, 2, 3, 0.7)"), { hex: "#010203", alpha: 0.7 });
    assert.deepEqual(parse("rgb(1,2,3)"), { hex: "#010203", alpha: 1 });
    assert.deepEqual(parse("#abc"), { hex: "#aabbcc", alpha: 1 });
    const shell = { appendChild() {} }, span = { style: {}, remove() {} };
    const read = (color: string, pixel: number[]) => localFn(file, "readCurrentColors", {
        COLOR_ITEMS: [{ key: "--c-card" }], parseColorAlpha: parse, buildColor: localFn(file, "buildColor"),
        document: { querySelector: () => shell, createElement: (tag: string) => tag === "canvas" ? { getContext: () => ({ clearRect() {}, fillRect() {}, getImageData: () => ({ data: pixel }) }) } : span },
        getComputedStyle: () => ({ getPropertyValue: () => "x", color }),
    })()["--c-card"];
    assert.deepEqual(parse(read("rgba(255, 0, 0, 0)", [0, 0, 0, 0])), { hex: "#ff0000", alpha: 0 });
    assert.equal(parse(read("rgba(10, 20, 30, 1)", [10, 20, 30, 255])).hex, "#0a141e");
});
