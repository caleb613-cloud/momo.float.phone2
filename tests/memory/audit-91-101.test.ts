// 查錯 91～101：手動行程、日記、同行、醒來續寫、查手機、回信日期、見面設定、真心話散場（假 API）
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TRUTH_OR_DARE_GAME_HTML as HTML } from "../../lib/game-builtin-html";

const item = (over: object) => ({ id: "x", date: "2026-12-27", weekday: "", startTime: "22:00", endTime: "22:30", title: "回診", location: "港口診所", colorKey: "blue", source: "manual", createdAt: "", updatedAt: "", ...over }) as never;
/** 兩個角色：newChar 會清掉前一個，第二個照第一個複製 */
async function twoChars(first = "甲", second = "乙") {
    const a = newChar();
    const chars = await import("../../lib/character-storage");
    const me = chars.loadCharacters().find(c => c.id === a.id)!;
    chars.saveCharacters([{ ...me, name: first }, { ...me, id: "second_char", name: second }]);
    return { a, b: { id: "second_char" } };
}
/** 攔下送出的提示詞 */
async function capture(run: () => Promise<unknown>): Promise<string> {
    let sent = ""; const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => { sent = JSON.parse(init.body).messages.map((m: { content: string }) => m.content).join("\n"); return (real as never as (u: string, i: unknown) => Promise<Response>)(url, init); }) as never;
    try { await run(); } finally { globalThis.fetch = real; }
    return sent;
}

test("94 日曆：手動的 ID、地點、來源都留著，同名的生成項略過，重排幾次都在", async () => {
    const { id } = newChar();
    const cal = await import("../../lib/calendar-storage");
    const week = "2026-12-21";
    cal.saveCalendarWeekPlan({ id: "p", ownerType: "character", ownerId: id, weekStart: week, updatedAt: "", items: [item({ id: "mine" })] } as never);
    const gen = (...items: object[]) => cal.cloneWeekPlanWithManualEdits("character", id, week, items.map((o, i) => item({ id: `g${i}`, source: "generated", location: "北城醫院", ...o })), ["2026-12-27"]).items;
    assert.deepEqual(gen({}, { startTime: "22:10", endTime: "22:40" }, { startTime: "08:00", endTime: "08:30", title: "早餐" }).map(i => [i.id, i.location, i.source]).sort(), [["g2", "北城醫院", "generated"], ["mine", "港口診所", "manual"]]);
    // 152：不同名但同一段時間的，也以手動的為準（以前兩個都留，同一個人會同時在兩個地方）
    assert.deepEqual(gen({ title: "讀小說" }).map(i => i.id), ["mine"]);
    assert.ok(gen({ startTime: "10:00", endTime: "10:30" }).some(i => i.id === "g0"), "同名但完全不同時間的不算同一件");
});

test("91 手記：只拿這個角色自己寫的，再取最近 12 篇", async () => {
    const { a, b } = await twoChars();
    const { generateDiaryEntryForCharacter } = await import("../../lib/diary-entry-engine");
    const entry = (id: string, characterId: string, n: number, body: string) => ({ id, characterId, characterName: characterId === a.id ? "甲" : "乙", title: `第${n}篇`, body, blocks: [], tags: [], mood: "", weather: "", dateLabel: "", createdAt: new Date(2026, 0, n).toISOString() });
    const entries = [entry("e0", b.id, 1, "乙自己的舊日記"), ...Array.from({ length: 14 }, (_, i) => entry(`e${i + 1}`, a.id, i + 2, "代號是海鹽松果"))] as never;
    setModel(() => '{"title":"書架旁","body":"今天讀了推理小說。"}');
    const forB = await capture(() => generateDiaryEntryForCharacter(b.id, entries, "timer"));
    assert.doesNotMatch(forB, /海鹽松果/); assert.match(forB, /乙自己的舊日記/);
    const forA = await capture(() => generateDiaryEntryForCharacter(a.id, entries));
    assert.equal(forA.match(/海鹽松果/g)?.length, 12); assert.doesNotMatch(forA, /乙自己的舊日記/);
});

test("93 日曆：明確一起的才同步；瞞著的、只提到名字的只給忙碌時段", async () => {
    const { isTogetherItem, buildRelatedScheduleLines } = await import("../../lib/schedule-relations");
    for (const yes of ["和林澄約好一起買花", "跟林澄吃晚餐", "林澄約好碰面", "陪林澄回診", "一起吃飯（林澄）"]) assert.equal(isTogetherItem(yes, "林澄"), true, yes);
    for (const no of ["瞞著林澄，獨自去買給他的驚喜花束", "買林澄的生日禮物", "想林澄", "不告訴林澄的計畫", "和林澄的禮物有關的採買", "跟別人吃飯"]) assert.equal(isTogetherItem(no, "林澄"), false, no);
    const { a, b } = await twoChars("林澄", "周遠");
    const cal = await import("../../lib/calendar-storage");
    const put = (...items: object[]) => cal.saveCalendarWeekPlan({ id: "q", ownerType: "character", ownerId: b.id, weekStart: "2026-12-21", updatedAt: "", items: items.map((o, i) => item({ id: `b${i}`, source: "generated", ...o })) } as never);
    put({ title: "瞞著林澄，獨自去買給他的驚喜花束", location: "月光花店" });
    const secret = buildRelatedScheduleLines(a.id, "2026-12-21", ["2026-12-27"]).join("\n");
    assert.match(secret, /22:00-22:30 周遠：忙/); assert.doesNotMatch(secret, /花|驚喜|瞞|一起的事/);
    put({ title: "和林澄約好一起買花", location: "月光花店" });
    assert.match(buildRelatedScheduleLines(a.id, "2026-12-21", ["2026-12-27"]).join("\n"), /有林澄一起的事[\s\S]*買花 @月光花店[\s\S]*保留固定的那件/);
});

test("92 101 夢境：醒來接著寫沿用當時的現實和字數；只補標點就留著斷點", async () => {
    const { id } = newChar();
    const ds = await import("../../lib/dream-story");
    const wake = { role: "wake", text: "他睜開眼，伸手摸向", at: Date.parse("2026-12-27T13:00:00Z"), cut: "length", reality: "### 你醒來的此刻\n- 河堤公寓，21 時線上會議" };
    const story = { ...ds.newDreamStory(id, "列車"), turns: [{ role: "char", text: "他把票遞給了窗外的鯨魚。", at: 1 }, wake] } as never;
    ds.saveDreamStory(story);
    setModel(() => "床頭的眼鏡。");
    let next: { turns: { text: string; cut?: string; reality?: string }[] } | undefined;
    const sent = await capture(async () => { next = await ds.generateDreamStoryTurn(story, { kind: "resume" }) as never; });
    assert.doesNotMatch(sent, /繼續這場夢/);
    assert.match(sent, /鯨魚。\n這場夢到這裡結束了[\s\S]*河堤公寓，21 時線上會議[\s\S]*300～500 字[\s\S]*伸手摸向/);
    assert.deepEqual([next?.turns[1].text, next?.turns[1].cut, next?.turns[1].reality], ["他睜開眼，伸手摸向床頭的眼鏡。", undefined, wake.reality]);
    for (const only of ["。", "他睜開眼，伸手摸向……", "\n」"]) {
        ds.saveDreamStory(story);
        setModel(() => only);
        await assert.rejects(ds.generateDreamStoryTurn(story, { kind: "resume" }), /只補了標點/, only);
    }
    const old = { ...(story as object), turns: [{ role: "char", text: "鯨魚。", at: 1 }, { ...wake, reality: undefined }] } as never;
    ds.saveDreamStory(old);
    setModel(() => "床頭的眼鏡。");
    assert.match(await capture(() => ds.generateDreamStoryTurn(old, { kind: "resume" })), /你醒來的時間：2026年12月27日/);
});

test("95 96 查手機：帶關係和能不能見面；見不到面改成分享畫面；被搶回只存播過的", async () => {
    const { id } = newChar();
    const { kvSet } = await import("../../lib/kv-db");
    const rw = await import("../../lib/real-world/types"), pp = await import("../../lib/peek-phone");
    const cfg = (over: object) => { const s = rw.loadRealWorldSettings(); rw.saveRealWorldSettings({ ...s, characters: { ...s.characters, [id]: { city: "", virtualName: "", worldView: "same", eraName: "", eraYear: 0, eraAnchor: 0, ancientHours: false, relations: ["同事"], relationNote: "只稱對方林組長", meetMode: "no", meetNote: "", ...over } } } as never); };
    kvSet("float_threads_auth_v1", JSON.stringify({ token: "stub", username: "tester", savedAt: Date.now() })); kvSet("float_threads_posts_v1", JSON.stringify([{ id: "p1", text: "下班要搭船" }])); kvSet("float_music_recent_v1", JSON.stringify([{ title: "夜航" }]));
    pp.setPeekPrefs(id, { enabled: true, sources: ["threads", "music"] });
    setModel(() => JSON.stringify({ steps: [{ app: "threads", saw: "搭船", says: "小心風。" }, { app: "music", saw: "夜航", says: "好聽。" }], closing: "記得帶外套。" }));
    cfg({});
    const far = await capture(() => pp.generatePeek(id));
    assert.match(far, /同事；只稱對方林組長/); assert.match(far, /隔著螢幕把手機畫面分享給你看/); assert.doesNotMatch(far, /讓你拿著 TA 的手機/);
    pp.finishPeek(id, [{ app: "threads", saw: "搭船", says: "" }], "記得帶外套。", true);
    assert.deepEqual([pp.loadPeekHistory(id)[0].closing, pp.loadPeekHistory(id)[0].remote, pp.loadPeekHistory(id)[0].steps], ["", true, [{ app: "threads", saw: "搭船", says: "" }]]);
    cfg({ meetMode: "yes" });
    assert.match(await capture(() => pp.generatePeek(id)), /讓你拿著 TA 的手機翻看/);
    pp.finishPeek(id, [], "還妳。", false);
    assert.deepEqual([pp.loadPeekHistory(id)[0].closing, pp.loadPeekHistory(id)[0].remote], ["還妳。", undefined]);
});

test("97 時光信：收到的那天照實際送達，另外寫今天", async () => {
    const { replyMomentRule } = await import("../../lib/letter-post");
    const zone = "Asia/Taipei", at = (hour: number) => new Date(Date.UTC(2026, 11, 27, hour - 8));
    const rule = replyMomentRule({ receivedAt: at(10), writtenAt: at(11), arrival: at(13), writerZone: zone, userZone: zone, userName: "小滿" });
    assert.match(rule, /你在你那邊的 2026-12-27（[^）]+）早上收到這封信。你寫回信的當下，你那邊是 2026-12-27（[^）]+）中午。回信會在小滿那邊的當天下午送到/);
});

test("98 現實世界：世界觀只說住哪裡，見面照她選的；不能轉錢照舊擋", async () => {
    const { buildRealWorldPromptParts } = await import("../../lib/real-world/prompt");
    const rw = await import("../../lib/real-world/types"), money = await import("../../lib/real-world/money");
    const { id } = newChar();
    const text = (worldView: string, meetMode: string) => {
        const s = rw.loadRealWorldSettings();
        rw.saveRealWorldSettings({ ...s, characters: { ...s.characters, [id]: { city: "", virtualName: "", worldView, eraName: "", eraYear: 0, eraAnchor: 0, ancientHours: false, relations: [], relationNote: "", meetMode, meetNote: "" } } } as never);
        return buildRealWorldPromptParts({ characterId: id, characterName: "周遠", userName: "小晴" } as never).stable.join("\n");
    };
    const no = text("same", "no");
    assert.match(no, /同一個現實世界，各住各的地方/); assert.match(no, /不能實際見面/); assert.match(no, /錢：你們見不到面，你沒辦法真的把錢轉給小晴.*\[轉賬\]/); assert.doesNotMatch(no, /可以見面|隔著世界/);
    assert.equal(money.canSendRealMoney(id), false);
    assert.match(text("same", ""), /可以見面，只是各住各的地方/); assert.match(text("same", "yes"), /可以見面/);
    assert.match(text("same_far", "yes"), /可以實際見面/); assert.doesNotMatch(text("same_far", "yes"), /通常見不到/);
    assert.match(text("parallel", ""), /無法真的見面[\s\S]*隔著世界/); assert.doesNotMatch(text("parallel", "yes"), /無法真的見面/);
});

/** 遊戲裡的幾個函式單獨跑 */
const game = (log: unknown[]) => {
    const pick = (from: string, to: string) => HTML.slice(HTML.indexOf(from), HTML.indexOf(to));
    const code = `${pick("  const NEUTRAL_PROMPTS", "  function showPrompt(")}${pick("  function trim(s,n)", "  /* ============ 存檔")}${pick("  const CLARIFY_RE", "  // 用真實名字構造")}${pick("  function buildSummary", "  /* ============ 再來一局")}return {neutralPrompt,buildSummary,answerNote};`;
    return new Function("S", code)({ log, player: { name: "小晴" }, chosen: [{ name: "周遠" }] }) as { neutralPrompt: (t: string) => string; buildSummary: () => string; answerNote: (a: string, n: number) => string };
};

test("99 真心話：沒出成題就抽沒用過的中性題，不固定表白", () => {
    for (const type of ["truth", "dare"]) {
        const log: { prompt: string }[] = [];
        for (let i = 0; i < 10; i++) log.push({ prompt: game(log).neutralPrompt(type) });
        assert.equal(new Set(log.map(e => e.prompt)).size, 10);
        assert.doesNotMatch(log.map(e => e.prompt).join(""), /表白|喜歡|心動|暗戀|親|抱/);
        assert.ok(game(log).neutralPrompt(type));
    }
    assert.doesNotMatch(HTML, /用一句話向在座某個人表白，可以是認真的/);
});

test("100 真心話：放不下就只寫玩了什麼挑戰，當場澄清的留著，不留半句告白", () => {
    const e = (answer: string, more = {}) => ({ targetName: "小晴", isPlayer: true, type: "dare", prompt: "念一段告白台詞", answer, reactorName: "", reaction: "", ...more });
    const love = "我很喜歡你，想和你一起去看海，以後每年的第一場雪都要和你一起去看。";
    const clear = `我說『${love}』說完我把手上的台詞卡還給了主持人，當著大家的面解釋，這只是照著卡片念的戲，沒有表白，我們仍然只是同事。`;
    const s = game([e(clear)]).buildSummary();
    assert.match(s, /玩了大冒險挑戰「念一段告白台詞」，當場說明：.*沒有表白，我們仍然只是同事。$/); assert.doesNotMatch(s, /喜歡你|看海/);
    assert.match(game([e(love)]).buildSummary(), /玩了大冒險挑戰「念一段告白台詞」。$/);
    assert.match(game([e("學了一聲貓叫。")]).buildSummary(), /回應是「學了一聲貓叫。」/);
    assert.match(game([e(love, { reactorName: "周遠", reaction: "知道啦，只是在演戲。" })]).buildSummary(), /周遠說「知道啦，只是在演戲。」/);
    assert.match(game([]).answerNote(clear, 60), /沒有表白，我們仍然只是同事/); assert.equal(game([]).answerNote(love.repeat(3), 60), "（回答較長，不引用）");
});

test("沒編號的三個：棲所時間照當地、圖示換圖的位置、音樂寫裝置上", async () => {
    const { formatDwellingContext } = await import("../../lib/dwelling-engine");
    const at = new Date(2026, 11, 28, 1, 5);
    assert.match(formatDwellingContext({ rooms: [] }, at.toISOString()), /房屋佈局 2026-12-28 01:05 更新/);
    assert.match(readFileSync("lib/mascot-feature-knowledge.ts", "utf8"), /主題 App → 圖示 → 換圖/);
    for (const file of ["music-player", "music-app"]) assert.doesNotMatch(readFileSync(`components/music/${file}.tsx`, "utf8").replace(/\/\/.*$/gm, ""), /本地/);
});
