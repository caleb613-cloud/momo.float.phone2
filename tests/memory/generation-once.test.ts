// 生成不中斷、不重複扣次數：同一件事只送一次、斷線留住收到的字、關掉再開接得回來（假模型）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createInitialSave } from "../../lib/map-storage";
import { generateAdventureSummary } from "../../lib/map-rpg-engine";
import assert from "node:assert/strict";
import { GenerationBusyError, beginGenerationRun, claimAcrossTabs, isAccidentalStop, isGenerationRunning, isOtherTabWriting, runGenerationOnce, setOtherTabPrompt, takeGenerationFailure } from "../../lib/generation-runs";
import { beginGenerationJournal, flushGenerationJournals, takeInterruptedGenerations, takeRecoveredInput, trimPartialReply } from "../../lib/generation-journal";
import { recoverInterruptedGenerations } from "../../lib/generation-recovery";
import { generateChatCompletion, generateOfflineChatCompletion, sendLLMStreamRequest } from "../../lib/chat-engine";
import { requestScheduleText } from "../../lib/calendar-engine";
import { loadCalendarWeekPlan, saveCalendarWeekPlan } from "../../lib/calendar-storage";
import { getWeekDates, getWeekStartIso } from "../../lib/calendar-utils";
import { cancelBackgroundGeneration, isBackgroundReplyGenerating, requestBackgroundChatReply } from "../../lib/follow-up-service";
import { isStreamingUnsupportedError } from "../../lib/provider-error-text";
import { hasAutoAttemptedToday, noteAutoAttempt } from "../../lib/calendar-auto-attempt";
import { loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions, type ChatSession } from "../../lib/chat-storage";
import { loadChatOfflineTurns } from "../../lib/chat-offline-storage";
import { loadApiConfigs } from "../../lib/settings-storage";

import { loadCharacters, saveCharacters } from "../../lib/character-storage";

const JOURNAL = "float_generation_journal_v1:";
const LONG = "河堤的風今天特別大，路燈一盞一盞亮著。".repeat(8);

type Step = { sse?: string[]; drop?: boolean; json?: string; status?: number; plain?: string };
let steps: Step[] = [];
let calls = 0;
(globalThis as { fetch: unknown }).fetch = async () => {
    calls += 1;
    const step = steps.shift() ?? { json: "好" };
    if (step.status) return new Response("壞了", { status: step.status });
    if (step.json !== undefined) return new Response(JSON.stringify({ choices: [{ message: { content: step.json }, finish_reason: "stop" }] }), { status: 200 });
    if (step.plain !== undefined) return new Response(step.plain, { status: 200 });
    const encoder = new TextEncoder();
    const queue = [...(step.sse ?? [])];
    return new Response(new ReadableStream({
        pull(controller) {
            const next = queue.shift();
            if (next !== undefined) controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: next } }] })}\n\n`));
            else if (step.drop) controller.error(new TypeError("Load failed"));
            else controller.close();
        },
    }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
};
const script = (...next: Step[]) => { steps = next; calls = 0; };

function room(patch: Partial<ChatSession> = {}): ChatSession {
    const others = loadChatSessions();
    const { id } = newChar();
    const session = { id: `s_${Math.random().toString(36).slice(2)}`, contactId: id, unreadCount: 0, isPinned: false, updatedAt: new Date().toISOString(), ...patch } as ChatSession;
    saveChatSessions([...others, session]); // newChar 會換掉整份會話
    pushChatMessage({ sessionId: session.id, role: "user", content: "在嗎" });
    return session;
}

test("同一件事在跑時再按不會再送；失敗原因留給回來的畫面看一次", async () => {
    let sent = 0;
    let finish: () => void = () => undefined;
    const first = runGenerationOnce("k", () => { sent += 1; return new Promise<string>(resolve => { finish = () => resolve("好"); }); });
    await Promise.resolve();
    await assert.rejects(runGenerationOnce("k", async () => { sent += 1; return ""; }), GenerationBusyError);
    assert.equal(isGenerationRunning("k"), true);
    await new Promise(resolve => setTimeout(resolve, 0));
    finish();
    assert.equal(await first, "好");
    assert.equal(sent, 1);
    assert.equal(isGenerationRunning("k"), false);
    assert.equal(takeGenerationFailure("k"), null);
    await assert.rejects(runGenerationOnce("k", async () => { throw new Error("壞了"); }));
    assert.equal(takeGenerationFailure("k"), "壞了");
    assert.equal(takeGenerationFailure("k"), null);
});

test("兩個分頁：別的分頁拿著鎖就不送；再按幾次、等多久都不放行，明確選再送一次才放行；自己的鎖不擋自己", async () => {
    const locked = new Set<string>();
    const locks = {
        request: async (name: string, _options: unknown, callback: (lock: unknown) => Promise<void> | void) => {
            if (locked.has(name)) return callback(null);
            locked.add(name);
            try { return await callback({}); } finally { locked.delete(name); }
        },
    };
    Object.defineProperty(globalThis.navigator, "locks", { value: locks, configurable: true });
    try {
        const mine = await claimAcrossTabs("a");
        assert.ok(mine);
        const again = await claimAcrossTabs("a");
        assert.ok(again, "停止後馬上重送：自己的鎖還沒放也能送");
        mine!();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(locked.size, 1, "第二次還在跑，不能先放掉");
        again!();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(locked.size, 0);
        locked.add("float-generation:b");
        const realNow = Date.now;
        for (const later of [0, 300, 1_200, 30_000, 90_000]) {
            Date.now = () => realNow() + later;
            assert.equal(await claimAcrossTabs("b", { ask: true }), null, `過了 ${later} 毫秒再按`);
        }
        Date.now = realNow;
        assert.equal(await isOtherTabWriting("b"), true);
        assert.equal(await isOtherTabWriting("c"), false);
        let asked = 0;
        let answer = false;
        let whileAsking = () => {};
        setOtherTabPrompt(async () => { asked += 1; whileAsking(); return answer; });
        let sent = 0;
        const press = (ask = true) => runGenerationOnce("b", async () => { sent += 1; }, undefined, { ask });
        await assert.rejects(press(), GenerationBusyError);
        assert.deepEqual([asked, sent], [1, 0], "選等它寫完：不送");
        answer = true;
        await assert.rejects(press(false), GenerationBusyError);
        assert.deepEqual([asked, sent], [1, 0], "背景自己跑的不問也不送");
        await press();
        assert.deepEqual([asked, sent], [2, 1], "明確選再送一次才送，而且只送一次");
        await assert.rejects(press(false), GenerationBusyError, "放行只管那一次");
        // 問的時候那邊寫完了：照常拿著鎖送
        whileAsking = () => locked.delete("float-generation:b");
        const release = await claimAcrossTabs("b", { ask: true });
        assert.equal(locked.has("float-generation:b"), true);
        release!();
    } finally {
        setOtherTabPrompt(null);
        Object.defineProperty(globalThis.navigator, "locks", { value: undefined, configurable: true });
    }
});

test("連點傳送的第二下不算停止；真的要停照樣停", () => {
    assert.equal(isAccidentalStop(1_000, 1_200), true);
    assert.equal(isAccidentalStop(1_000, 1_700), false);
    assert.equal(isAccidentalStop(undefined, 1_000), false);
});

test("斷在半路的尾巴：沒寫完的標籤去掉，前面照留", () => {
    assert.equal(trimPartialReply("我到了。\n\n[語音:剛"), "我到了。");
    assert.equal(trimPartialReply("我到了<sum"), "我到了");
    assert.equal(trimPartialReply("好\n<thinking>我想想"), "好");
    assert.equal(trimPartialReply("<thinking>想完</thinking>好"), "<thinking>想完</thinking>好");
    assert.equal(trimPartialReply("好\n<心聲>還沒", "心聲"), "好");
});

test("串流收到一半斷線：留下收到的字、只送一次、說明是斷線", async () => {
    const session = room({ streamOnline: true });
    script({ sse: [LONG, "第二段也收到了一點。"], drop: true });
    const got: string[] = [];
    let interrupted = 0;
    await generateChatCompletion(session, loadChatMessages(session.id), { appTags: ["chat", "text"] }, {
        onInterrupted: () => { interrupted += 1; },
        onTextPart: text => { got.push(text); },
    });
    assert.equal(calls, 1);
    assert.equal(interrupted, 1);
    assert.equal(got.length, 1);
    assert.ok(got[0].includes("第二段也收到了"));
});

test("一個字都還沒收到就斷線：照一般失敗處理，不自動重送", async () => {
    const session = room({ streamOnline: true });
    script({ sse: [], drop: true }, { json: "不該有第二次" });
    await assert.rejects(generateChatCompletion(session, loadChatMessages(session.id), { appTags: ["chat", "text"] }));
    assert.equal(calls, 1);
});

test("按了停止：不把半截留成回覆", async () => {
    const session = room({ streamOnline: true });
    script({ sse: [LONG, "尾巴"], drop: true });
    const controller = new AbortController();
    const got: string[] = [];
    await assert.rejects(generateChatCompletion(session, loadChatMessages(session.id), { signal: controller.signal }, {
        onStreamDelta: () => controller.abort(),
        onTextPart: text => { got.push(text); },
    }));
    assert.deepEqual(got, []);
});

test("要求串流卻回一整份 JSON：直接用，不再送一次", async () => {
    newChar();
    script({ json: "整份回來的" });
    const result = await sendLLMStreamRequest(loadApiConfigs()[0], null, [{ role: "user", content: "嗨" }], []);
    assert.equal(result.content, "整份回來的");
    assert.equal(calls, 1);
});

test("線下：補摘要失敗時正文照存；斷線的那段不再補摘要", async () => {
    const session = room({ streamOffline: true });
    const history = loadChatMessages(session.id);
    script({ json: "<content>他把門打開。</content>" }, { status: 500 }, { status: 500 });
    const kept = await generateOfflineChatCompletion(session, history);
    assert.equal(kept.content, "他把門打開。");
    assert.equal(calls, 2, "補一次失敗就停，不連補兩次");
    script({ sse: [`<content>${LONG}`, "風灌進來。"], drop: true }, { json: "<summary>不該補</summary>" });
    const partial = await generateOfflineChatCompletion(session, history, { onStreamDelta: () => undefined });
    assert.equal(partial.interrupted, true);
    assert.ok(partial.content.startsWith("河堤的風") && !partial.content.includes("<content>"));
    assert.equal(calls, 1);
});

test("日曆：只有對方不收串流才改用一般請求；空回覆、429、斷線都不自動再送", async () => {
    newChar();
    const resolved = { apiConfig: loadApiConfigs()[0], preset: null, regexes: [], ownerName: "他" };
    const messages = [{ role: "user" as const, content: "排" }];
    for (const step of [{ sse: [] }, { status: 429 }, { status: 503 }, { sse: [], drop: true }] as Step[]) {
        script(step, { json: "不該有第二次" });
        await assert.rejects(requestScheduleText(resolved, messages, true));
        assert.equal(calls, 1, JSON.stringify(step));
    }
    script({ status: 400 }, { json: "一般請求" });
    assert.equal((await requestScheduleText(resolved, messages, true)).text, "一般請求");
    assert.equal(calls, 2);
    assert.equal(isStreamingUnsupportedError(new Error("API Tool Stream Error 404: no")), true);
    assert.equal(isStreamingUnsupportedError(new Error("Stream Network Error connecting to AI Provider: Load failed")), false);
});

test("被關掉再打開：收到一半的字接回來並說明；沒收到的只說明；都不重送", async () => {
    calls = 0;
    const partial = room();
    const empty = room();
    const startedAt = Date.now();
    const put = (id: string, entry: object) => localStorage.setItem(`${JOURNAL}chat:${id}`, JSON.stringify({ key: `chat:${id}`, kind: "chat", ownerId: id, startedAt, text: "", ...entry }));
    put(partial.id, { text: "我到家了。\n\n剛剛經過河堤[語" });
    put(empty.id, {});
    assert.equal(await recoverInterruptedGenerations(), 2);
    const shown = loadChatMessages(partial.id).filter(item => item.role !== "user");
    assert.deepEqual(shown.map(item => item.content.slice(0, 6)), ["⚠️ 上次收", "我到家了。", "剛剛經過河堤"]);
    assert.equal(shown[0].mediaType, "tool_notice", "說明不進提示詞");
    const only = loadChatMessages(empty.id).filter(item => item.role !== "user");
    assert.equal(only.length, 1);
    assert.match(only[0].content, /還沒收到.*再算一次/);
    assert.equal(calls, 0);
    assert.equal(await recoverInterruptedGenerations(), 0, "只接一次");
});

test("整則收到、存到一半才被關掉：只補還沒存的，不重複", async () => {
    const session = room();
    const receivedAt = Date.now();
    pushChatMessage({ sessionId: session.id, role: "assistant", content: "第一句。", responseBatchId: "b1" });
    localStorage.setItem(`${JOURNAL}chat:${session.id}`, JSON.stringify({ key: `chat:${session.id}`, kind: "chat", ownerId: session.id, startedAt: receivedAt - 5_000, receivedAt, text: "第一句。\n\n第二句。\n\n第三句。" }));
    await recoverInterruptedGenerations();
    const replies = loadChatMessages(session.id).filter(item => item.role !== "user");
    assert.deepEqual(replies.map(item => item.content), ["第一句。", "第二句。", "第三句。"]);
    assert.ok(replies.every(item => item.responseBatchId === "b1"));
});

test("線下被關掉：有字存成一段，沒字把她寫的還給輸入框", async () => {
    const a = room();
    const b = room();
    const put = (id: string, text: string) => localStorage.setItem(`${JOURNAL}offline:${id}`, JSON.stringify({ key: `offline:${id}`, kind: "offline", ownerId: id, startedAt: Date.now(), text, input: "我推開門" }));
    put(a.id, "<content>他抬頭看妳。");
    put(b.id, "");
    await recoverInterruptedGenerations();
    assert.deepEqual(loadChatOfflineTurns(a.id).map(turn => [turn.userContent, turn.assistantContent]), [["我推開門", "他抬頭看妳。"]]);
    assert.equal(takeRecoveredInput(`offline:${b.id}`), "我推開門");
    assert.equal(loadChatOfflineTurns(b.id).length, 0);
});

test("底稿：收完就刪；正在寫的、放超過一天的不接", async () => {
    const journal = beginGenerationJournal("dream", "c1", "海邊");
    assert.ok(localStorage.getItem(`${JOURNAL}dream:c1`)?.includes("海邊"));
    assert.deepEqual(await takeInterruptedGenerations(), []);
    journal.end();
    assert.equal(localStorage.getItem(`${JOURNAL}dream:c1`), null);
    localStorage.setItem(`${JOURNAL}dream:c2`, JSON.stringify({ kind: "dream", ownerId: "c2", startedAt: Date.now() - 2 * 86_400_000, text: "", input: "舊的" }));
    assert.deepEqual(await takeInterruptedGenerations(), []);
    assert.equal(localStorage.getItem(`${JOURNAL}dream:c2`), null);
});

test("每週自動排：同一週一天只自動送一次，隔天才再試", () => {
    const today = new Date(2026, 11, 25, 9);
    assert.equal(hasAutoAttemptedToday("w1", today), false);
    noteAutoAttempt("w1", today);
    assert.equal(hasAutoAttemptedToday("w1", today), true);
    assert.equal(hasAutoAttemptedToday("w2", today), false);
    assert.equal(hasAutoAttemptedToday("w1", new Date(2026, 11, 26, 9)), false);
});

test("聊天室正在回時，背景不同時再送一次；按過停止的背景那次不擋她重新生成", async () => {
    const session = room();
    const end = beginGenerationRun(`chat:${session.id}`);
    calls = 0;
    assert.deepEqual(await requestBackgroundChatReply(session.id), { ok: false, skipped: "already_running" });
    assert.equal(calls, 0);
    end();
    script({ json: "我在。" });
    const running = requestBackgroundChatReply(session.id);
    assert.equal(isBackgroundReplyGenerating(session.id), true);
    cancelBackgroundGeneration(session.id);
    assert.equal(isBackgroundReplyGenerating(session.id), false);
    await running;
});

for (const tail of ["殘缺的下一列", "沒有換行就停"]) test(`日程寫到一半被關掉（${tail}）：寫完的那幾天存起來，沒寫到的留原本的，不重送`, async () => {
    const { id } = newChar();
    const next = new Date();
    next.setDate(next.getDate() + 7);
    const weekStart = getWeekStartIso(next);
    const dates = getWeekDates(weekStart).slice(0, 3);
    const line = (date: string, time: string, title: string) => `${date}|週一|${time}:00|${time}:50|家裡|📋|${title}|空閒|細節`;
    saveCalendarWeekPlan({ id: "p", ownerType: "character", ownerId: id, weekStart, updatedAt: "", items: [
        { id: "old", date: dates[2], weekday: "", startTime: "09:00", endTime: "10:00", location: "", title: "舊的", colorKey: "blue", source: "generated", createdAt: "", updatedAt: "" },
    ] } as never);
    const text = `${["07", "09", "12", "15", "19", "22"].map(time => line(dates[0], time, "新的")).join("\n")}${tail === "沒有換行就停" ? "" : `\n${dates[1]}|週二|07:0`}`;
    localStorage.setItem(`${JOURNAL}calendar:${id}`, JSON.stringify({ kind: "calendar", ownerId: id, startedAt: Date.now(), text, input: JSON.stringify({ weekStart, dates }) }));
    calls = 0;
    assert.equal(await recoverInterruptedGenerations(), 1);
    const items = loadCalendarWeekPlan("character", id, weekStart)?.items ?? [];
    assert.equal(items.filter(item => item.date === dates[0] && item.title === "新的").length, 6);
    assert.deepEqual(items.filter(item => item.date !== dates[0]).map(item => item.title), ["舊的"]);
    assert.equal(calls, 0);
});

test("冒險總結：自己跑的遇到別的分頁在寫不問也不送，手動按的才問", async () => {
    newChar();
    const save = createInitialSave("w-tab", "l1_0");
    Object.defineProperty(globalThis.navigator, "locks", { value: { request: async (_name: string, _options: unknown, callback: (lock: unknown) => unknown) => callback(null) }, configurable: true });
    let asked = 0;
    setOtherTabPrompt(async () => { asked += 1; return false; });
    script();
    try {
        await assert.rejects(generateAdventureSummary(save, "霧鎮", loadApiConfigs()[0]), GenerationBusyError);
        assert.deepEqual([asked, calls], [0, 0]);
        await assert.rejects(generateAdventureSummary(save, "霧鎮", loadApiConfigs()[0], undefined, { ask: true }), GenerationBusyError);
        assert.deepEqual([asked, calls], [1, 0]);
    } finally {
        setOtherTabPrompt(null);
        Object.defineProperty(globalThis.navigator, "locks", { value: undefined, configurable: true });
    }
    // 畫面上：只有手動那顆按鈕要問；自己跑的回覆都帶 source
    const view = readFileSync("components/map/map-view.tsx", "utf8");
    assert.equal(view.match(/generateAdventureSummary\([^;]*ask: true/g)?.length, 1);
    const room = readFileSync("components/chat/chat-room.tsx", "utf8");
    assert.match(room, /void triggerAIResponse\(!detail\?\.source\)/);
    for (const file of ["lib/custom-app-host-api.ts", "lib/reality-bridge/engine.ts"]) assert.match(readFileSync(file, "utf8"), /source: "(?:custom_app|reality_bridge)"/);
});

test("104 群聊存到一半被關掉：同一個人後面又說一樣的，照樣補，順序不變", async () => {
    const a = newChar().id, first = loadCharacters();
    const b = newChar().id; saveCharacters([...first.map(c => ({ ...c, name: "阿澈" })), ...loadCharacters().map(c => ({ ...c, name: "小嵐" }))]);
    const id = "g104"; saveChatSessions([{ id, contactId: `group:${id}`, isGroup: true, groupName: "群", participantIds: [a, b], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
    const receivedAt = Date.now() - 500, text = "[阿澈]: 好的。\n[小嵐]: 你也幫我拿傘。\n[阿澈]: 好的。";
    pushChatMessage({ sessionId: id, role: "assistant", content: "好的。", senderCharacterId: a, senderName: "阿澈", createdAt: new Date(receivedAt).toISOString() } as never);
    localStorage.setItem(`${JOURNAL}chat:${id}`, JSON.stringify({ key: `chat:${id}`, kind: "chat", ownerId: id, startedAt: receivedAt - 1000, receivedAt, text }));
    calls = 0; await recoverInterruptedGenerations();
    const lines = () => loadChatMessages(id).filter(m => m.role === "assistant").map(m => [m.senderName, m.content]);
    assert.deepEqual(lines(), [["阿澈", "好的。"], ["小嵐", "你也幫我拿傘。"], ["阿澈", "好的。"]]);
    await recoverInterruptedGenerations(); assert.equal(lines().length, 3); assert.equal(calls, 0);
});

test("105 底稿寫不進去一次：空間恢復後再存，會補上最後那段", () => {
    const real = localStorage.setItem, journal = beginGenerationJournal("chat", "j105");
    journal.append("想喝紅茶"); flushGenerationJournals();
    localStorage.setItem = () => { throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); };
    journal.append("，半糖少冰"); flushGenerationJournals();
    localStorage.setItem = real; flushGenerationJournals();
    assert.equal(JSON.parse(localStorage.getItem(`${JOURNAL}chat:j105`)!).text, "想喝紅茶，半糖少冰");
    journal.end();
});
