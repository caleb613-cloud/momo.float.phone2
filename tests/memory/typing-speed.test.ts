// 打字速度：一則則出現的時間、他自己標的節奏、等到一半發生的各種事
import { newChar, setModel, calls } from "./helpers/memory-kit";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { estimateSeconds, guessPace, normalizeTypingSpeed, planTyping, showsAllAtOnce, simulatesTyping, TYPING_PRESETS, typedLength, typingSpeedOf } from "../../lib/typing-speed";
import { buildPaceRule, paceFor, readPaceMarks, stripPaceMarks, takePaceMarks } from "../../lib/pace-mark";
import { beginReveal, dropReveal, flushReveal, getRevealState, isRevealing } from "../../lib/reveal-queue";
import { clearOnlineChatMessages, loadFollowUpSchedule, loadChatAppSettings, loadChatMessages, loadChatSessions, pushChatMessage, saveChatAppSettings, saveChatSessions, setActiveChatSessionId, type ChatSession } from "../../lib/chat-storage";
import { parseAndSaveResponse, requestBackgroundChatReply, scheduleFollowUp } from "../../lib/follow-up-service";
import { recoverInterruptedGenerations } from "../../lib/generation-recovery";
import { buildChatPromptMessages, generateChatCompletion } from "../../lib/chat-engine";
import { generateGroupChatCompletion } from "../../lib/group-chat-engine";
import { cleanStreamText } from "../../lib/stream-preview";
import { parseAIResponse } from "../../lib/rich-message-parser";
import { searchHaystackOf } from "../../lib/chat-search-text";
import { CHAT_MESSAGE_NOTICE_EVENT } from "../../lib/chat-notification-events";
import { loadFollowUpConfig } from "../../lib/settings-storage";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";

const JOURNAL = "float_generation_journal_v1:";
const g = globalThis as unknown as { document?: unknown };
let page: EventTarget & { visibilityState: string };
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const GAP = { simulate: true, speed: "custom" as const, perChar: 0, gap: 0.12, max: 5 };
const setGlobal = (typingSpeed: unknown) => saveChatAppSettings({ ...loadChatAppSettings(), typingSpeed } as never);
const texts = (sid: string) => loadChatMessages(sid).filter(item => item.role === "assistant").map(item => item.content);
const journals = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter(key => key.startsWith(JOURNAL));
const patch = (sid: string, over: Partial<ChatSession>) => saveChatSessions(loadChatSessions().map(item => item.id === sid ? { ...item, ...over } : item));

beforeEach(() => {
    page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    g.document = page;
    setGlobal(GAP);
    setActiveChatSessionId(null);
});
afterEach(() => { delete g.document; });

test("每則照長度算，有上限和一點隨機；第一則扣掉已經等過的", () => {
    const speed = TYPING_PRESETS.natural;
    const total = (steps: ReturnType<typeof planTyping>) => steps.reduce((sum, step) => sum + step.ms, 0);
    const ten = { content: "十個字的訊息剛剛好耶" };
    assert.equal(typedLength(ten), 10);
    assert.equal(estimateSeconds(10, speed), 3);
    assert.equal(total(planTyping(ten, speed, { random: 0.5 })), 3000);
    assert.equal(total(planTyping(ten, speed, { random: 0 })), 2550);
    assert.equal(total(planTyping(ten, speed, { random: 1 })), 3450);
    assert.ok(total(planTyping({ content: "嗯" }, speed, { random: 0.5 })) < 1100, "短短一句就快");
    assert.equal(total(planTyping({ content: "長".repeat(400) }, speed, { random: 1 })), 8000, "不超過最多等多久");
    assert.equal(total(planTyping({ content: "長".repeat(400) }, speed, { random: 1, pace: "hesitate" })), 8000, "猶豫也受上限管");
    assert.equal(total(planTyping(ten, speed, { random: 0.5, elapsedMs: 1200 })), 1000, "第一則：打字 2.2 秒扣掉已經等的 1.2 秒");
    assert.deepEqual(planTyping(ten, speed, { elapsedMs: 9000 }), [], "模型想得比較久就馬上出現");
    assert.deepEqual(planTyping({ content: "" }, speed), [], "只馱面板的空訊息不等");
    for (const mediaType of ["audio", "image", "sticker", "location"]) {
        const ms = total(planTyping({ content: "", mediaType, mediaData: { label: "我剛剛到家了" } }, speed, { random: 0.5 }));
        assert.ok(ms > 800 && ms < 4000, `${mediaType} ${ms}`);
    }
    assert.ok(typedLength({ content: "https://example.com/a/very/long/path?with=things" }) < 8, "網址不照字數打");
});

test("節奏：脫口而出快、猶豫久而且中間停一下；沒標的看字面", () => {
    const part = { content: "我也不知道該怎麼講" }, speed = TYPING_PRESETS.natural;
    const ms = (pace: "blurt" | "normal" | "hesitate") => planTyping(part, speed, { pace, random: 0.5 }).reduce((sum, step) => sum + step.ms, 0);
    assert.ok(ms("blurt") < ms("normal") && ms("normal") < ms("hesitate"));
    assert.deepEqual(planTyping(part, speed, { pace: "hesitate" }).map(step => step.typing), [true, false, true]);
    assert.equal(guessPace({ content: "……算了" }), "hesitate");
    assert.equal(guessPace({ content: "我…我沒有" }), "hesitate");
    assert.equal(guessPace({ content: "真的！" }), "blurt");
    assert.equal(guessPace({ content: "晚上要吃什麼" }), "normal");
});

test("設定：沒存過是關著、速度先放自然；寫壞的不會壞；單獨改的只管那個聊天；備份還原照舊", () => {
    const { sid } = newChar();
    const session = () => loadChatSessions().find(item => item.id === sid)!;
    setGlobal(undefined);
    assert.deepEqual(typingSpeedOf(session()), { simulate: false, allAtOnce: false, speed: "natural", ...TYPING_PRESETS.natural });
    assert.deepEqual(normalizeTypingSpeed({ speed: "toString", perChar: "x" }), { simulate: false, allAtOnce: false, speed: "natural", ...TYPING_PRESETS.natural });
    assert.deepEqual(normalizeTypingSpeed({ speed: "custom", perChar: 99, gap: -3, max: NaN }), { simulate: false, allAtOnce: false, speed: "custom", perChar: 1, gap: 0, max: 8 });
    setGlobal({ speed: "slow" });
    assert.equal(typingSpeedOf(session()).speed, "slow");
    patch(sid, { typingSpeed: { allAtOnce: true } });
    assert.equal(showsAllAtOnce(sid), true);
    const saved = JSON.parse(JSON.stringify([loadChatAppSettings(), loadChatSessions()]));
    setGlobal(undefined); patch(sid, { typingSpeed: undefined });
    assert.equal(typingSpeedOf(session()).speed, "natural");
    saveChatAppSettings(saved[0]); saveChatSessions(saved[1]);
    assert.equal(showsAllAtOnce(sid), true);
    assert.equal(typingSpeedOf({ typingSpeed: undefined }).speed, "slow");
    patch(sid, { typingSpeed: undefined, streamOnline: true });
    assert.equal(showsAllAtOnce(sid), true, "串流打開照現在的樣子");
});

test("標記：怎麼寫、寫壞、只寫一半都清得乾淨，換行和其他內容不動", () => {
    const clean: [string, string][] = [
        ["〔猶豫〕我想想", "我想想"],
        ["〔 脫口而出 〕真的假的！\n\n好啊", "真的假的！\n\n好啊"],
        ["好\n\n〔猶豫〕\n\n那我去", "好\n\n那我去"],
        ["〔犹豫〕那個", "那個"],
        ["〔猶豫一下〕那個", "那個"],
        ["〔節奏：猶豫〕那個", "那個"],
        ["〔普通〕那個", "那個"],
        ["〔猶豫那個", "那個"],
        ["猶豫〕那個", "那個"],
        ["〔猶豫]那個", "那個"],
        ["[猶豫]那個\n【脫口而出】好", "那個\n好"],
        ["（猶豫）那個", "那個"],
        ["<猶豫>那個</猶豫>", "那個"],
        ["那個〔猶豫〕", "那個"],
        ["〔猶豫〕〔脫口而出〕那個", "那個"],
        ["那個\n\n〔猶", "那個\n\n"],
        ["那個\n\n〔", "那個\n\n"],
        ["[阿澈]: 〔猶豫〕那個\n〔脫口而出〕[小滿]: 好", "[阿澈]: 那個\n[小滿]: 好"],
        ["〔猶豫〕[語音條:我到了]", "[語音條:我到了]"],
        ["[狀態列]\n心情：猶豫\n[/狀態列]\n[內心]我很猶豫[/內心]\n〔猶豫〕好", "[狀態列]\n心情：猶豫\n[/狀態列]\n[內心]我很猶豫[/內心]\n好"],
    ];
    for (const [raw, want] of clean) assert.equal(stripPaceMarks(raw, true), want, raw);
    // 沒請他標的時候：不是自己格式的括號、使用者自己的標籤一律不動
    for (const text of ["[猶豫]那個", "（猶豫）那個", "〔旁白〕他走了", "〔猶豫了一下〕好", "【心情】猶豫", "她很猶豫，脫口而出的話", "〔他很猶豫〕好"]) assert.equal(stripPaceMarks(text), text);
    assert.equal(cleanStreamText("好\n\n〔猶"), "好", "串流寫到一半");
    assert.deepEqual(parseAIResponse("〔猶豫〕好", []).parts.map(part => part.content), ["好"]);
});

test("標記跟著後面那則走，用過就清掉", () => {
    takePaceMarks("〔脫口而出〕真的假的\n\n今天好累\n\n〔猶豫〕\n我想跟你說一件事", "pace1", true);
    assert.equal(paceFor("pace1", { content: "今天好累" }), undefined);
    assert.equal(paceFor("pace1", { content: "真的假的" }), "blurt");
    assert.equal(paceFor("pace1", { content: "真的假的" }), undefined);
    assert.equal(paceFor("pace1", { content: "我想跟你說一件事" }), "hesitate");
    takePaceMarks("[阿澈]: 〔猶豫〕嗯\n[小滿]: 〔脫口而出〕[語音條:快點過來]", "pace2", true);
    assert.equal(paceFor("pace2", { content: "嗯" }), "hesitate");
    assert.equal(paceFor("pace2", { content: "", mediaData: { label: "快點過來" } }), "blurt");
});

test("提示詞：只多那一段；一次全部出來、串流、線下、通話、沒說要的呼叫都跟現在逐字一樣", async () => {
    const { sid, id } = newChar();
    pushChatMessage({ sessionId: sid, role: "user", content: "你在嗎" });
    const session = () => loadChatSessions().find(item => item.id === sid)!;
    const now = Date.now();
    const build = async (options: object) => (await buildChatPromptMessages(session(), loadChatMessages(sid), { now, noLiveLocation: true, ...options } as never)).llmMessages.map(item => ({ role: item.role, content: item.content }));
    const plain = await build({ appTags: ["chat", "text"] });
    const asked = await build({ appTags: ["chat", "text"], paceMarks: true });
    const name = loadCharacters().find(item => item.id === id)!.name;
    assert.deepEqual(asked.filter(item => item.content !== buildPaceRule(name)), plain, "只多一段");
    assert.equal(asked.length, plain.length + 1);
    for (const tag of ["offline", "voice", "video"]) assert.deepEqual(await build({ appTags: ["chat", tag], paceMarks: true }), await build({ appTags: ["chat", tag] }), tag);
    patch(sid, { streamOnline: true });
    assert.deepEqual(await build({ appTags: ["chat", "text"], paceMarks: true }), plain, "串流");
    patch(sid, { streamOnline: false, typingSpeed: { allAtOnce: true } });
    assert.deepEqual(await build({ appTags: ["chat", "text"], paceMarks: true }), plain, "一次全部出來");
    patch(sid, { typingSpeed: undefined }); setGlobal(undefined);
    assert.deepEqual(await build({ appTags: ["chat", "text"], paceMarks: true }), plain, "預設關：一字不差");
    assert.doesNotMatch(plain.map(item => JSON.stringify(item)).join(""), /脫口而出|傳訊息的節奏/);
});

test("引擎：標記在正則、存檔、下一輪之前就拿掉，不多打 API", async () => {
    const { sid } = newChar();
    pushChatMessage({ sessionId: sid, role: "user", content: "你在嗎" });
    setModel(() => "〔脫口而出〕在\n\n[猶豫]你怎麼了");
    const session = loadChatSessions().find(item => item.id === sid)!;
    const got: string[] = [];
    await generateChatCompletion(session, loadChatMessages(sid), { appTags: ["chat", "text"], paceMarks: true }, { onTextPart: text => { got.push(text); } });
    assert.deepEqual(got, ["在\n\n你怎麼了"]);
    assert.equal(calls.length, 1);
    assert.equal(paceFor(sid, { content: "你怎麼了" }), "hesitate");
});

test("群聊：每位成員各自標，誰在打字看得出來", async () => {
    const { id } = newChar();
    const other = `${id}b`;
    saveCharacters([...loadCharacters(), { ...createCharacter({ name: "小滿", persona: "店長", avatar: null, tags: [] } as never), id: other } as never]);
    const sid = `${id}-group`;
    saveChatSessions([...loadChatSessions(), { id: sid, contactId: sid, isGroup: true, groupName: "晚餐", participantIds: [id, other], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
    pushChatMessage({ sessionId: sid, role: "user", content: "吃什麼" });
    let prompt = "";
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => { prompt = init.body; return realFetch(url, init); }) as never;
    setModel(() => "[阿澈]: 〔脫口而出〕火鍋\n\n[小滿]: 〔猶豫〕我都可以啦");
    const results = await generateGroupChatCompletion(loadChatSessions().find(item => item.id === sid)!, loadChatMessages(sid), undefined, { paceMarks: true, skipMemorySummarization: true });
    globalThis.fetch = realFetch;
    assert.match(prompt, /每位成員照自己的個性/);
    assert.deepEqual(results.map(item => [item.characterName, item.responseText]), [["阿澈", "火鍋"], ["小滿", "我都可以啦"]]);
    const reveal = beginReveal(sid);
    await reveal.wait({ content: "火鍋" }, "阿澈");
    const second = reveal.wait({ content: "我都可以啦" }, "小滿");
    assert.deepEqual(getRevealState(sid), { typing: true, who: "小滿" });
    await second;
    reveal.end();
    assert.equal(getRevealState(sid), undefined);
});

test("猶豫打到一半會停一下再繼續", async () => {
    const { sid } = newChar();
    setGlobal({ ...GAP, gap: 1 });
    takePaceMarks("〔猶豫〕我想跟你說", sid, true);
    const reveal = beginReveal(sid);
    const seen: boolean[] = [];
    const watch = setInterval(() => { const typing = getRevealState(sid)?.typing; if (typing !== undefined && seen.at(-1) !== typing) seen.push(typing); }, 10);
    await reveal.wait({ content: "我想跟你說" });
    clearInterval(watch); reveal.end();
    assert.deepEqual(seen, [true, false, true]);
});

test("追發、主動傳：還沒出現的不存，清單、搜尋、未讀、通知都不會先洩漏", async () => {
    const { sid } = newChar();
    const notices: string[] = [];
    const listen = (event: Event) => notices.push((event as CustomEvent).detail.body);
    window.addEventListener(CHAT_MESSAGE_NOTICE_EVENT, listen);
    const saving = parseAndSaveResponse("第一句\n\n第二句\n\n第三句", sid, 0, undefined, []);
    await sleep(60);
    assert.deepEqual(texts(sid), [], "還在打字");
    assert.equal(journals().length, 1, "整輪先寫下來了");
    while (texts(sid).length < 1) await sleep(5);
    const session = loadChatSessions().find(item => item.id === sid)!;
    assert.deepEqual([texts(sid), session.lastMessagePreview, session.unreadCount, notices], [["第一句"], "第一句", 1, ["第一句"]]);
    assert.ok(!loadChatMessages(sid).some(item => searchHaystackOf(item).includes("第二句")));
    await saving;
    window.removeEventListener(CHAT_MESSAGE_NOTICE_EVENT, listen);
    assert.deepEqual([texts(sid), loadChatSessions().find(item => item.id === sid)!.unreadCount, notices.length], [["第一句", "第二句", "第三句"], 3, 3]);
    assert.deepEqual(journals(), []);
});

test("等到一半切到背景：剩下的馬上存好", async () => {
    const { sid } = newChar();
    setGlobal({ ...GAP, gap: 5 });
    const saving = parseAndSaveResponse("第一句\n\n第二句\n\n第三句", sid, 0, undefined, []);
    await sleep(30);
    assert.deepEqual(texts(sid), []);
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    await sleep(20);
    assert.deepEqual(texts(sid), ["第一句", "第二句", "第三句"]);
    await saving;
});

test("等到一半傳新訊息：先把剩下的放完，順序不反過來，也不會再追問", async () => {
    const { sid } = newChar();
    setGlobal({ ...GAP, gap: 5 });
    const saving = parseAndSaveResponse("第一句\n\n第二句", sid, 0, undefined, []);
    await sleep(20);
    assert.equal(isRevealing(sid), true);
    await flushReveal(sid);
    pushChatMessage({ sessionId: sid, role: "user", content: "等等我先說" });
    await saving;
    assert.deepEqual(loadChatMessages(sid).map(item => item.content), ["第一句", "第二句", "等等我先說"]);
    const upset = [{ name: loadFollowUpConfig().anxietyFieldName, value: 100 }];
    scheduleFollowUp(sid, 0, upset);
    assert.equal(loadFollowUpSchedule(sid), null, "她已經回了就不追問");
    pushChatMessage({ sessionId: sid, role: "assistant", content: "好" });
    scheduleFollowUp(sid, 0, upset);
    assert.ok(loadFollowUpSchedule(sid));
});

test("等到一半打開「一次全部出來」、清空紀錄、刪掉聊天室", async () => {
    const a = newChar();
    setGlobal({ ...GAP, gap: 5 });
    const first = parseAndSaveResponse("第一句\n\n第二句", a.sid, 0, undefined, []);
    await sleep(20);
    setGlobal({ ...GAP, gap: 5, simulate: false, allAtOnce: true });
    await first;
    assert.deepEqual(texts(a.sid), ["第一句", "第二句"]);
    setGlobal({ ...GAP, gap: 5 });
    const second = parseAndSaveResponse("第三句\n\n第四句", a.sid, 0, undefined, []);
    await sleep(20);
    dropReveal(a.sid);
    clearOnlineChatMessages(a.sid);
    await second;
    assert.deepEqual([texts(a.sid), journals()], [[], []], "清空之後不會又冒出來");
});

test("等到一半被關掉：回來只補沒出現的，接在後面，不重複；同一個聊天室好幾批也分得清", async () => {
    const { sid } = newChar();
    const at = Date.now() - 20_000;
    const put = (id: string, text: string, offset: number) => localStorage.setItem(`${JOURNAL}chat:${sid}#${id}`, JSON.stringify({ kind: "chat", ownerId: sid, startedAt: at + offset, receivedAt: at + offset, text, background: true, batch: { id, followUpIndex: 1 } }));
    pushChatMessage({ sessionId: sid, role: "assistant", content: "第一句", responseBatchId: "b1", createdAt: new Date(at + 3_000).toISOString() });
    pushChatMessage({ sessionId: sid, role: "assistant", content: "第二句", responseBatchId: "b1", createdAt: new Date(at + 9_000).toISOString() });
    put("b1", "第一句\n\n第二句\n\n[阿澈拍了拍使用者]\n\n第三句\n\n〔猶豫〕第二句", 0);
    put("b2", "另一批", 15_000);
    await recoverInterruptedGenerations();
    const all = loadChatMessages(sid).filter(item => item.role !== "system");
    assert.deepEqual(all.map(item => item.content).filter(text => !text.includes("拍了拍")), ["第一句", "第二句", "第三句", "第二句", "另一批"]);
    assert.equal(all.filter(item => item.mediaType === "poke").length, 1);
    assert.deepEqual(all.map(item => item.createdAt), all.map(item => item.createdAt).sort());
    await recoverInterruptedGenerations();
    assert.equal(loadChatMessages(sid).filter(item => item.role !== "system").length, all.length);
});

test("沒存成底稿就不慢慢出現；重新生成、舊訊息照常", async () => {
    const { sid } = newChar();
    setGlobal({ ...GAP, gap: 5 });
    const real = localStorage.setItem;
    localStorage.setItem = () => { throw new Error("full"); };
    try { await parseAndSaveResponse("第一句\n\n第二句", sid, 0, undefined, []); } finally { localStorage.setItem = real; }
    assert.deepEqual(texts(sid), ["第一句", "第二句"]);
});

test("背景回覆整條跑一次：一次呼叫、字乾淨、存進去的原文也乾淨", async () => {
    const { sid } = newChar();
    pushChatMessage({ sessionId: sid, role: "user", content: "你在嗎" });
    setModel(() => "〔脫口而出〕在\n\n〔猶豫〕\n\n你還好嗎");
    assert.deepEqual(await requestBackgroundChatReply(sid), { ok: true });
    assert.equal(calls.length, 1);
    const replies = loadChatMessages(sid).filter(item => item.role === "assistant");
    assert.deepEqual(replies.map(item => item.content), ["在", "你還好嗎"]);
    assert.doesNotMatch(JSON.stringify(replies), /[〔〕]|脫口而出|猶豫/);
});

test("預設關：第一則馬上出現、之後固定 0.8 秒，長短都一樣；不請他標節奏，也不看字面猜", async () => {
    const { sid } = newChar();
    for (const saved of [undefined, {}, { speed: "slow" }, { simulate: "yes" }]) { setGlobal(saved); assert.equal(simulatesTyping(sid), false); }
    setGlobal({ speed: "slow" });
    const reveal = beginReveal(sid, { startedAt: Date.now() }), took: number[] = [];
    for (const content of ["……這是一段打起來要很久很久很久很久的話，照慢的速度會等到上限", "嗯", "長".repeat(300)]) { const at = Date.now(); await reveal.wait({ content }); took.push(Date.now() - at); }
    reveal.end();
    assert.ok(took[0] < 60, `第一則 ${took[0]}`);
    for (const ms of took.slice(1)) assert.ok(ms >= 780 && ms < 1000, String(ms));
});

test("單獨改的蓋過全域；模擬和一次全部出來不會同時開", () => {
    const { sid } = newChar();
    setGlobal({ simulate: true }); assert.equal(simulatesTyping(sid), true);
    patch(sid, { typingSpeed: { simulate: false } }); assert.equal(simulatesTyping(sid), false);
    setGlobal({}); patch(sid, { typingSpeed: { simulate: true, speed: "fast" } }); assert.equal(simulatesTyping(sid), true);
    patch(sid, { typingSpeed: { simulate: true }, streamOnline: true }); assert.equal(simulatesTyping(sid), false, "開了串流照串流的樣子");
    const both = normalizeTypingSpeed({ simulate: true, allAtOnce: true }); assert.deepEqual([both.simulate, both.allAtOnce], [true, false]);
    const kept = JSON.parse(JSON.stringify(loadChatAppSettings())); setGlobal({ simulate: true, speed: "slow" });
    saveChatAppSettings({ ...kept, typingSpeed: JSON.parse(JSON.stringify(loadChatAppSettings().typingSpeed)) }); assert.deepEqual(loadChatAppSettings().typingSpeed, { simulate: true, speed: "slow" });
});
