// 推理強度選自動：模型思考的字也算在輸出上限裡，要另外留位置，正文才不會寫到一半被切斷（假模型：思考用 1400）
import { newChar } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { simpleLLMCall } from "../../lib/api-helpers";
import { loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { formatIsoDate, getWeekStartIso } from "../../lib/calendar-utils";
import { saveCalendarWeekPlan, upsertCalendarScheduleItem } from "../../lib/calendar-storage";
import { loadFutureLetters, saveFutureLetters, sendSlowLetter, writeSlowLetterReply } from "../../lib/future-letters";
import { kvSet } from "../../lib/kv-db";
import type { ApiConfig } from "../../lib/settings-types";

const THOUGHT = 1400;
type Sent = { url: string; body: any; cap?: number };
let sent: Sent[] = [], answer: string | ((body: string) => string) = "", refuse = "";
/** 上限不夠想完和寫完：只剩前面幾個字，跟真的模型一樣（一個字當一個 token） */
const model = async (input: unknown, init: { body: string }) => {
    const url = String(input), body = JSON.parse(init.body), gemini = url.includes(":streamGenerateContent") || url.includes(":generateContent"), claude = url.endsWith("/messages");
    const cap = body.generationConfig?.maxOutputTokens ?? body.max_completion_tokens ?? body.max_tokens;
    sent.push({ url, body, cap });
    if (refuse) return new Response(refuse, { status: 400 });
    const full = typeof answer === "string" ? answer : answer(init.body), left = Math.max(0, (cap ?? 1e9) - THOUGHT), text = full.slice(0, left), cut = text.length < full.length;
    return Response.json(gemini ? { candidates: [{ content: { parts: [{ text: "想", thought: true }, { text }] }, finishReason: cut ? "MAX_TOKENS" : "STOP" }] }
        : claude ? { content: [{ type: "thinking", thinking: "想" }, { type: "text", text }], stop_reason: cut ? "max_tokens" : "end_turn" }
        : { choices: [{ message: { content: text }, finish_reason: cut ? "length" : "stop" }] });
};
beforeEach(() => { sent = []; refuse = ""; answer = ""; globalThis.fetch = model as never; });

const LONG = "今".repeat(599) + "。";
const api = (over: Partial<ApiConfig>) => ({ id: "a", name: "a", apiKey: "k", defaultModel: "m", ...over }) as ApiConfig;
const GEMINI = api({ provider: "Google", defaultModel: "gemini-3.1-pro-preview" }), CLAUDE = api({ provider: "Anthropic", defaultModel: "claude-opus-4-7" }), OPENAI = api({ provider: "OpenAI", defaultModel: "gpt-5" });
const RELAY = api({ provider: "Custom", baseUrl: "http://relay.test/v1", defaultModel: "whatever-pro" });
const ask = (config: ApiConfig, max_tokens?: number) => simpleLLMCall(config, [{ role: "user", content: "寫信" }], { max_tokens });

test("自動：三種格式都另外留 8192 給思考，600 字寫得完；不送推理強度的欄位，一次只呼叫一次", async () => {
    answer = LONG;
    for (const config of [GEMINI, CLAUDE, OPENAI, RELAY]) {
        sent = [];
        const result = await ask(config, 1500);
        assert.deepEqual([result.content, result.wasTruncated], [LONG, false], config.provider);
        assert.deepEqual(sent.map(item => item.cap), [1500 + 8192]);
        assert.doesNotMatch(JSON.stringify(sent[0].body), /thinkingConfig|reasoning|output_config|max_completion_tokens/);
    }
    // 選了「中」但這個模型沒有中、或這家還沒確認過：等於沒送，一樣要留
    sent = []; await ask({ ...GEMINI, defaultModel: "gemini-3-pro-preview", thinkingLevel: "medium" }, 1500);
    await ask({ ...RELAY, provider: "Groq", thinkingLevel: "low" }, 1500);
    assert.deepEqual(sent.map(item => item.cap), [9692, 9692]);
    assert.doesNotMatch(JSON.stringify(sent.map(item => item.body)), /thinkingConfig|reasoning/);
});

test("低、中、高照原本的留，不加兩次；不會思考的模型不加；沒給上限、已經很大的不動，加完最多 64000", async () => {
    answer = LONG;
    for (const config of [GEMINI, CLAUDE, OPENAI, RELAY]) for (const [thinkingLevel, room] of [["low", 1024], ["medium", 8192], ["high", 24576]] as const) {
        sent = [];
        const result = await ask({ ...config, thinkingLevel }, 1500);
        assert.deepEqual([result.content, sent.map(item => item.cap)], [LONG, [1500 + room]], `${config.provider} ${thinkingLevel}`);
    }
    sent = [];
    for (const defaultModel of ["gpt-4o", "gemini-2.0-flash", "claude-3-5-sonnet-20241022"]) await ask({ ...RELAY, defaultModel }, 1500);
    assert.deepEqual(sent.map(item => item.cap), [1500, 1500, 1500]);
    sent = [];
    for (const cap of [undefined, 60_000, 64_000, 80_000]) await ask(RELAY, cap);
    assert.deepEqual(sent.map(item => item.cap), [undefined, 64_000, 64_000, 80_000]);
    sent = []; await ask(CLAUDE);
    const alone = sent[0].cap; sent = []; await ask({ ...CLAUDE, defaultModel: "claude-3-5-sonnet-20241022" });
    assert.equal(alone, sent[0].cap, "沒給上限時 Claude 用原本那個預設");
});

test("服務商嫌上限太大：照原本的方式說，不自動重送", async () => {
    refuse = JSON.stringify({ error: { message: "max_tokens is too large: 9692. This model supports at most 4096 completion tokens" } });
    for (const config of [GEMINI, CLAUDE, OPENAI, RELAY]) {
        sent = [];
        const result = await ask(config, 1500);
        assert.equal(sent.length, 1, config.provider);
        assert.equal(result.content, null);
        assert.match(result.error ?? "", /（400）.*max_tokens is too large/);
    }
});

test("原本上限特別小的十一個：都拿得到完整內容，一次只呼叫一次", async () => {
    const run = async (name: string, reply: string, go: () => Promise<unknown>, want: unknown) => {
        sent = []; answer = reply;
        assert.deepEqual(await go(), want, name);
        assert.equal(sent.length, 1, name);
    };
    const { id, sid } = newChar();
    pushChatMessage({ sessionId: sid, role: "user", content: "今天好累" }); pushChatMessage({ sessionId: sid, role: "assistant", content: "早點睡" });

    const mood = await import("../../lib/mood-tracker"); mood.setMoodTrackEnabled(id, true);
    await run("心情 60", "基調：3\n冷淡：有", async () => { await mood.assessMood(id, sid); const { baseline, cooling } = mood.getMoodState(id); return [baseline, cooling]; }, [1.2, true]);

    const now = await import("../../lib/now-moment"), today = new Date();
    upsertCalendarScheduleItem("character", id, getWeekStartIso(today), { date: formatIsoDate(today), startTime: "00:00", endTime: "23:59", title: "在家", location: "", source: "generated", createdAt: today.toISOString() } as never);
    const scene = "他把傘收好，站在門口抖了抖水，袖口濕了一截。";
    await run("此刻 280", `此刻：${scene}\n心情：有點累`, async () => { const seen = await now.getNowMoment(id, true); return [seen.line, seen.mood]; }, [scene, "有點累"]);

    const focus = await import("../../lib/focus");
    await run("專注 120", "辛苦了，去喝口水再回來。", () => focus.sayFocusEnd({ ...focus.startFocusSession(id, 25), calls: 0 }), "辛苦了，去喝口水再回來。");

    const goals = await import("../../lib/char-goals");
    await run("目標 300", "長期：開一間小店\n中期：把船修好\n短期：學會煮湯", async () => { await goals.suggestCharGoals(id); return goals.loadCharGoals(id).goals.map(goal => goal.text); }, ["開一間小店", "把船修好", "學會煮湯"]);

    const wallet = await import("../../lib/char-wallet"), night = new Date(); night.setHours(23, 50, 0, 0);
    saveCalendarWeekPlan({ id: "p", ownerType: "character", ownerId: id, weekStart: getWeekStartIso(night), updatedAt: "", items: ["早餐", "晚餐"].map((title, i) => ({ id: `i${i}`, date: formatIsoDate(night), weekday: "", startTime: `0${7 + i}:00`, endTime: `0${7 + i}:30`, title, location: "", emoji: "", colorKey: "blue", source: "generated", availability: "free", detail: "", createdAt: "", updatedAt: "" })) } as never);
    kvSet(wallet.CHAR_WALLET_KEY, JSON.stringify({ [id]: { enabled: true, balance: 2000, entries: [], settledItemIds: [] } }));
    await run("錢包 400", "1|-45|早餐\n2|-120|晚餐", async () => { await wallet.settleCharWalletSchedule(id, night); return [wallet.loadCharWallet(id).balance, wallet.loadCharWallet(id).settledItemIds]; }, [1835, ["i0", "i1"]]);

    const invites = await import("../../lib/float-invites"), random = Math.random, noon = new Date(); noon.setHours(12, 0, 0, 0);
    saveChatSessions(loadChatSessions().map(session => ({ ...session, updatedAt: new Date().toISOString() })));
    const when = formatIsoDate(new Date(noon.getTime() + 2 * 86_400_000));
    await run("邀約 300", JSON.stringify({ place: "碼頭", when: `${when} 15:30`, message: "後天下午三點半，碼頭見。" }), async () => {
        Math.random = () => 0;
        try { await invites.maybeSendFloatInvite(noon); } finally { Math.random = random; }
        return invites.loadFloatInvites().filter(item => item.characterId === id).map(item => [item.place, item.time, item.message]);
    }, [["碼頭", "15:30", "後天下午三點半，碼頭見。"]]);

    const rpg = await import("../../lib/map-rpg-engine");
    const decision = { action: { type: "move", target: "n2" }, reasoning: "去碼頭看看" };
    await run("地圖 500", JSON.stringify(decision), () => rpg.runAgentDecision({ hp: 10, maxHp: 10, currentNodeId: "n1" } as never, { characterName: "阿澈", characterPersonality: "", worldLore: "", currentLocationName: "燈塔", nearbyNodeNames: [], availableQuests: [], nearbyNpcs: [], userLocationName: "燈塔", userNodeId: "n1", gameTime: "", recentAgentJournal: [] }, RELAY), decision);

    const peek = await import("../../lib/peek-phone");
    kvSet("float_threads_auth_v1", JSON.stringify({ token: "stub", username: "tester", savedAt: Date.now() })); kvSet("float_threads_posts_v1", JSON.stringify([{ id: "p1", text: "下班要搭船" }])); kvSet("float_music_recent_v1", JSON.stringify([{ title: "夜航" }]));
    peek.setPeekPrefs(id, { enabled: true, sources: ["threads", "music"] });
    const steps = [{ app: "threads", saw: "搭船", says: "小心風。" }, { app: "music", saw: "夜航", says: "好聽。" }];
    await run("查手機 600", JSON.stringify({ steps, closing: "記得帶外套。" }), async () => { const seen = await peek.generatePeek(id); return seen.ok ? [seen.steps, seen.closing] : seen; }, [steps, "記得帶外套。"]);

    const cc = await import("../../lib/cocreate-engine");
    const session = { id: "c", title: "海邊", partnerCharacterId: id, chapters: [], messages: [1, 2, 3].map(i => ({ id: `m${i}`, role: i % 2 ? "user" : "assistant", mode: "discuss", content: `第${i}句`, createdAt: `2026-01-0${i}` })) } as never;
    const chapter = { id: "ch", num: "01", title: "起點", titleEn: "", content: "雨停了，他們沿著碼頭走。".repeat(20), words: 240 } as never;
    const summary = "他們走到碼頭，說好星期天再來。".repeat(20);
    await run("共創歸檔 1800", `<chapter_summary>${summary}</chapter_summary><archive_note>看得很開心。</archive_note>`, async () => { const saved = await cc.generateCoCreateChapterAutoArchive(session, chapter); return saved?.summary; }, summary);
    await run("共創記憶 800", summary, async () => (await cc.generateCoCreateSessionMemory(session))?.memory, summary);

    const book = await import("../../lib/strategy-book");
    await run("攻略本出題 800", "【題目】颱風天\n【A】在家\n【B】出門\n【C】睡覺", async () => (await book.draftStrategyQuiz(id)).options, ["在家", "出門", "睡覺"]);
    const game = await book.startStrategyGame({ characterId: id, mode: "quiz", totalRounds: 5 });
    const reason = "想陪你走慢一點，把話說完再回去。";
    await run("攻略本作答 600", `【選擇】B\n【理由】${reason}`, async () => (await book.answerStrategyQuiz(game, { question: "下雨了", options: [{ text: "撐傘", delta: 10 }, { text: "淋雨", delta: 0 }, { text: "叫車", delta: -5 }] })).rounds.map(round => [round.picked, round.reason]), [[1, reason]]);

    const slow = sendSlowLetter(id, "今天的雲很好看", 1, new Date(Date.now() - 10 * 86_400_000));
    const letterId = slow.ok ? slow.letter.id : "";
    saveFutureLetters(loadFutureLetters().map(letter => letter.id === letterId ? { ...letter, delivered: true, deliveredAt: new Date(Date.now() - 9 * 86_400_000).toISOString(), replyPending: true, replyTries: 0 } : letter));
    await run("慢信回信 1200", LONG, async () => { await writeSlowLetterReply(letterId); const letter = loadFutureLetters().find(item => item.id === letterId)!; return [letter.reply ?? letter.replyDraft, letter.replyCut ?? letter.replyDraftCut]; }, [LONG, undefined]);
});

test("此刻只看心情的那句（原本 80）也拿得到", async () => {
    const { id, sid } = newChar();
    pushChatMessage({ sessionId: sid, role: "user", content: "在忙嗎" });
    const real = await import("../../lib/real-world/types"), settings = real.loadRealWorldSettings();
    real.saveRealWorldSettings({ ...settings, characters: { ...settings.characters, [id]: { worldView: "ai_self" } as never } });
    const now = await import("../../lib/now-moment");
    assert.equal(now.isNowMoodOnly(id), true);
    answer = "他有點累，但還想再聊一下。";
    assert.equal((await now.getNowMoment(id, true)).mood, answer);
    assert.equal(sent.length, 1);
});
