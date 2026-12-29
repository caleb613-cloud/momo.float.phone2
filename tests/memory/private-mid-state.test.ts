// 私聊中低：作息、此刻、心情、禁提、接續舊話題、目標、禮物、冷場、離線推送、外掛安全模式（都跑實際的函式）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as alive from "../../lib/chat-alive";
import { addCharGoal, loadCharGoals, suggestCharGoals } from "../../lib/char-goals";
import { getPresence, sleptForLabel } from "../../lib/char-presence";
import * as routine from "../../lib/char-routine";
import { buildChatPluginPromptFragments, isChatPluginSafeMode, saveChatPlugins, setChatPluginPromptFragment, setChatPluginSafeMode, validateChatPluginManifest } from "../../lib/chat-plugin-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadChatMessages, pushChatMessage, retractChatMessage, updateChatMessage, type ChatMessage } from "../../lib/chat-storage";
import { beginGenerationJournal, flushGenerationJournals } from "../../lib/generation-journal";
import { recoverInterruptedGenerations } from "../../lib/generation-recovery";
import { upsertIdleReconnectRule, loadIdleReconnectRules, markIdleReconnectFired } from "../../lib/idle-reconnect-storage";
import { kvSet } from "../../lib/kv-db";
import { MacroEngine } from "../../lib/macro-engine";
import * as mood from "../../lib/mood-tracker";
import { getLatestStateValues, NOW_CACHE_KEY, readNowCache, resolveAfterOffline, splitNowOutput } from "../../lib/now-moment";
import { buildPersonaAnchor } from "../../lib/persona-anchor";
import { characterRestingAt } from "../../lib/proactive-timing";
import { isWithinPushQuietHours, savePushQuietHours } from "../../lib/push-client";
import { dropLinesAlreadySent } from "../../lib/real-world/chat-hint";
import * as hold from "../../lib/reply-hold";
import { reopensTopic, updateRestedTopics } from "../../lib/rested-topics";
import { shoppingQuantityOf } from "../../lib/shopping-price-display";
import { localFn } from "./helpers/local-fn";

const MIN = 60_000, HOUR = 60 * MIN;
const now = new Date("2024-02-29T01:00:00+08:00"), ms = +now;
const line = (minutes: number, content = "嗨", role = "user", extra: object = {}) => ({ role, content, createdAt: new Date(ms + minutes * MIN).toISOString(), ...extra }) as ChatMessage;
function asleep() {
    const { sid, id } = newChar({ timeZone: "Asia/Taipei" });
    routine.saveCharRoutine(id, { ...routine.NO_ROUTINE, sleepStart: "23:00", sleepEnd: "07:00" });
    return { sid, id, hold: (rows: ChatMessage[], at = now) => hold.holdReplyIfNeeded(sid, id, rows, at) };
}

test("他在睡：沒看到就收回的不算傳過，還沒到的戳一戳叫不醒他", () => {
    const c = asleep();
    const hidden = { ...line(-3), isRetracted: true, retractedUnseen: true } as ChatMessage;
    assert.equal(c.hold([hidden, line(-1), line(0)]), true);
    assert.equal(c.hold([line(-3), line(-1), line(0)]), false);
    assert.equal(asleep().hold([line(10, "拍了拍", "user", { mediaType: "poke" })]), true);
});

test("睡醒了、或作息改掉了：先前的標記一起收掉，頂部不再說他在睡", () => {
    const c = asleep(), first = line(-1);
    assert.equal(c.hold([first]), true);
    assert.equal(c.hold([first, line(365)], new Date("2024-02-29T07:05:00+08:00")), false);
    assert.equal(hold.getReplyHold(c.sid), null);
    const d = asleep();
    d.hold([line(0)]);
    routine.saveCharRoutine(d.id, { ...routine.NO_ROUTINE, sleepStart: "03:00", sleepEnd: "07:00" });
    assert.equal(d.hold([line(0)]), false);
    assert.equal(getPresence(d.id, now)?.status, "online");
});

test("手機時間往回調過：還沒發生的叫醒、還沒傳的訊息都不算", () => {
    const c = asleep();
    hold.bypassReplyHoldOnce(c.sid); c.hold([line(0)]);
    assert.equal(hold.getWakeStatusLine(c.sid, "Asia/Taipei", new Date(ms - HOUR)), null);
    assert.ok(hold.getWakeStatusLine(c.sid, "Asia/Taipei", now));
    assert.deepEqual([routine.resolveRoutineNowMode([line(30)], now), routine.resolveRoutineNowMode([line(0)], now)], ["proactive", "reply"]);
});

test("習慣裡的午休：回得了，但不主動找她；睡不到十分鐘不寫長度", () => {
    const { id } = newChar({ timeZone: "Asia/Taipei" });
    routine.saveCharRoutine(id, { ...routine.NO_ROUTINE, busy: [{ start: "12:00", end: "13:00", label: "午休", days: [] }] } as never);
    assert.equal(getPresence(id, new Date(ms + 11 * HOUR))?.status, "rest");
    assert.equal(characterRestingAt(id, ms + 11 * HOUR), true);
    assert.equal(characterRestingAt(id, ms + 14 * HOUR), false);
    assert.deepEqual([sleptForLabel(ms - 599_999, now), sleptForLabel(ms - 600_000, now)], ["", "睡了約 10 分鐘"]);
});

test("作息的起訖照整分算；換日光節約那天也對得上當地的鐘", () => {
    const r = { ...routine.NO_ROUTINE, sleepStart: "23:00", sleepEnd: "07:00" };
    assert.equal(routine.getRoutineState(r, new Date(ms + 59_999), "Asia/Taipei").endsAt?.getTime(), ms + 6 * HOUR);
    assert.equal(routine.todayAtClock("07:00", new Date("2024-03-10T01:30:00-05:00"), "America/New_York").toISOString(), "2024-03-10T11:00:00.000Z");
    assert.equal(routine.todayAtClock("07:00", now, "Asia/Taipei").toISOString(), "2024-02-28T23:00:00.000Z");
});

test("同一天凌晨聊過、晚上又來：不說成隔天；真的隔天照說", () => {
    const block = (gap: number, at: Date) => alive.buildNowBlock({ userName: "小晴", now: new Date(+at + gap), userTimeZone: "Asia/Taipei", aiSelf: false, gap: { prevAt: at, gapMs: gap } } as never);
    assert.doesNotMatch(block(21 * HOUR, now), /隔天/);
    assert.match(block(25 * HOUR, now), /隔天/);
});

test("接著問舊話題：別的事取消了不影響，便利貼只有「明天」一樣不算同一件", () => {
    const old = [line(-260, "我去面試"), line(-253, "晚餐取消了"), line(-250, "好", "assistant"), line(0, "回來了")];
    assert.match(alive.buildFollowUpLine(old, "小晴"), /面試/);
    assert.equal(alive.buildFollowUpLine([line(-260, "明天要去面試"), line(-253, "面試取消了"), line(-250, "好", "assistant"), line(0, "嗨")], "小晴"), "");
    const plan = [line(-251, "明天要去面試"), line(-250, "好", "assistant"), line(0, "嗨")];
    assert.match(alive.buildFollowUpLine(plan, "小晴", "明天買牛奶"), /面試/);
    assert.equal(alive.buildFollowUpLine(plan, "小晴", "週五面試"), "");
});

test("叫他別提的事：沒看到就收回的不算；想聊別的不算解禁；不同時區照先後", () => {
    const { id } = newChar(), item = line(-1, "不要再提搬家");
    assert.equal(updateRestedTopics([id], [item])[0]?.word, "搬家");
    assert.deepEqual(updateRestedTopics([id], [{ ...item, isRetracted: true, retractedUnseen: true } as never]), []);
    assert.deepEqual([reopensTopic("工作先放著，想聊旅行", "工作"), reopensTopic("我想聊工作", "工作")], [false, true]);
    const { id: other } = newChar();
    assert.deepEqual(updateRestedTopics([other], [{ ...line(0, "別再提搬家"), createdAt: "2025-01-01T00:30:00+08:00" }, { ...line(0, "我們來聊搬家"), createdAt: "2024-12-31T23:00:00Z" }]), []);
});

test("名字裡有特殊符號照原樣；同名的別人還是別人；關掉時間感不帶他那邊的時區", () => {
    newChar({ persona: "一直記得{{user}}的約定" });
    assert.match(buildPersonaAnchor({ character: loadCharacters()[0], userName: "$&", aiSelf: false } as never), /一直記得\$&的約定/);
    const me = loadCharacters()[0];
    saveCharacters([me, { ...me, id: "another" }, { ...me, id: "third", name: "許和" }]);
    assert.deepEqual(new MacroEngine(me.name, "我").expand("{{realCharacterList}}").split("、"), [me.name, "許和"]);
    const blind = new MacroEngine(me.name, "我");
    blind.timeAware = false;
    assert.equal(blind.expand("{{characterTimeZone}}"), blind.expand("{{characterTime}}"));
});

test("此刻：線下時間在未來不算剛見過；來自未來的那句過期；收回的狀態值不拿；心情不切壞表情", () => {
    const { id, sid } = newChar();
    assert.equal(resolveAfterOffline({ characterId: id, texting: false, offlineAt: 2000, lastAt: 0, nowMs: 1000 }), null);
    assert.ok(resolveAfterOffline({ characterId: id, texting: false, offlineAt: 900, lastAt: 0, nowMs: 1000 }));
    kvSet(NOW_CACHE_KEY, JSON.stringify({ [id]: { line: "他在看書", schedule: "", fetchedAt: 90_000_000 } }));
    assert.equal(readNowCache(id, 0), null);
    assert.equal(readNowCache(id, 90_000_001)?.line, "他在看書");
    pushChatMessage({ sessionId: sid, role: "assistant", content: "嗯", stateValues: [{ name: "焦慮值", value: 20 }] } as never);
    const bad = pushChatMessage({ sessionId: sid, role: "assistant", content: "哼", stateValues: [{ name: "焦慮值", value: 90 }] } as never);
    updateChatMessage(bad.id, { isRetracted: true } as never);
    assert.deepEqual(getLatestStateValues(id).map(v => v.value), [20]);
    assert.equal(splitNowOutput(`此刻：在家\n心情：${"好".repeat(39)}😀`).mood, "好".repeat(39));
});

test("心情評估：兩位數收在範圍內；來自未來的不算", () => {
    assert.equal(mood.parseMoodOutput("基調：12")?.baseline, 3);
    assert.equal(mood.parseMoodOutput("基調：－2\n冷淡：有")?.baseline, -2);
    const { id } = newChar();
    const at = (updatedAt: number) => { kvSet(mood.MOOD_TRACK_KEY, JSON.stringify({ [id]: { enabled: true, baseline: 2, updatedAt } })); return mood.buildMoodPromptLine(id, ms); };
    assert.equal(at(ms + HOUR), "");
    assert.match(at(ms - HOUR), /心情基調/);
});

test("心情評估：等的時候那則被收回就不記；只回了冷淡不動基調", async () => {
    const { id, sid } = newChar();
    mood.setMoodTrackEnabled(id, true);
    pushChatMessage({ sessionId: sid, role: "user", content: "嗨" });
    const m = pushChatMessage({ sessionId: sid, role: "assistant", content: "謝謝妳" });
    setModel(() => { retractChatMessage(m.id); return "基調：3\n冷淡：無"; });
    await mood.assessMood(id, sid);
    assert.equal(calls.length, 1);
    assert.equal(mood.getMoodState(id).lastMsgId, undefined);
    kvSet(mood.MOOD_TRACK_KEY, JSON.stringify({ [id]: { enabled: true, baseline: 0.4 } }));
    pushChatMessage({ sessionId: sid, role: "assistant", content: "到家了" });
    setModel(() => "冷淡：無");
    await mood.assessMood(id, sid);
    assert.equal(mood.getMoodState(id).baseline, 0.4);
    setModel(() => "[]");
});

test("生成目標：空的算失敗、一樣的只收一條、她先填的那期不再補", async () => {
    const goals = async (reply: string, meanwhile?: (id: string) => void) => {
        const { id } = newChar();
        setModel(() => { meanwhile?.(id); return reply; });
        const n = await suggestCharGoals(id);
        return [n, loadCharGoals(id).goals.map(g => g.text)] as const;
    };
    assert.deepEqual(await goals("  \n 🙃 "), [-1, []]);
    assert.deepEqual((await goals("長期：學畫\n長期：學畫 "))[1], ["學畫"]);
    assert.deepEqual((await goals("長期：寫詩", id => { addCharGoal(id, "long", "作畫"); }))[1], ["作畫"]);
    setModel(() => "[]");
});

test("寫 0 件的商品不會變成一份禮物；全形件數讀得出來", () => {
    const count = localFn("lib/shopping-gift-utils.ts", "parseGiftQuantity", { shoppingQuantityOf });
    assert.deepEqual([count("x 0"), count("×３"), count("×3"), count("x 60"), count("x 5000")], [0, 3, 3, 60, 999]);
});

test("冷場規則：同一個時間重送不多算一次", () => {
    const { id, sid } = newChar();
    upsertIdleReconnectRule({ id: "r1", characterId: id, sessionId: sid, intervalMinutes: 5, intent: "", consecutiveCount: 0, createdAt: 1 });
    markIdleReconnectFired("r1", 0); markIdleReconnectFired("r1", 0);
    assert.ok(loadIdleReconnectRules().find(r => r.id === "r1")!.consecutiveCount <= 1);
});

test("安靜時段寫錯的時間不生效；去重要整句一樣", () => {
    savePushQuietHours("22:75-08:00");
    assert.equal(isWithinPushQuietHours(new Date(2024, 11, 31, 23, 45).getTime()), false);
    savePushQuietHours("22:30-08:00");
    assert.equal(isWithinPushQuietHours(new Date(2024, 11, 31, 23, 45).getTime()), true);
    savePushQuietHours("");
    assert.deepEqual(dropLinesAlreadySent(["可以見面。"], [{ role: "system", content: "今天不可以見面。" }]), ["可以見面。"]);
    assert.deepEqual(dropLinesAlreadySent(["可以見面。"], [{ role: "system", content: "今天下雨。可以見面。" }]), []);
});

test("外掛：安全模式不帶外掛的提示詞；版本號要是支援的整數", () => {
    const manifest = { id: "abc", name: "試試", version: "1.0.0", apiVersion: 1, entry: "main.js" };
    saveChatPlugins([{ manifest, enabled: true, code: "", installedAt: 1 } as never]);
    setChatPluginPromptFragment("abc", "改用古文");
    assert.match(buildChatPluginPromptFragments("s"), /改用古文/);
    setChatPluginSafeMode(true);
    assert.deepEqual([isChatPluginSafeMode(), buildChatPluginPromptFragments("s")], [true, ""]);
    setChatPluginSafeMode(false);
    assert.equal(isChatPluginSafeMode(), false);
    for (const apiVersion of [0, -1, 0.5, Number.NaN]) assert.ok(validateChatPluginManifest({ ...manifest, apiVersion }).error, String(apiVersion));
});

test("斷線補回：換下一輪後不再標成斷線；下一輪剛好一樣的話不抵掉缺的那則", async () => {
    const { sid } = newChar();
    const j = beginGenerationJournal("chat", sid);
    j.append("半句"); j.markPartial(); j.reset(); j.received("第二輪完整");
    flushGenerationJournals();
    const stored = JSON.parse(localStorage.getItem(`float_generation_journal_v1:chat:${sid}`)!);
    j.end();
    assert.equal(!!stored.partial, false);
    const { sid: other } = newChar();
    localStorage.setItem(`float_generation_journal_v1:chat:${other}`, JSON.stringify({ ...stored, ownerId: other, content: "收到", text: "收到", startedAt: Date.now() - 6000, receivedAt: Date.now() - 5000 }));
    pushChatMessage({ sessionId: other, role: "user", content: "下一個問題", createdAt: new Date(Date.now() - 2000).toISOString() } as never);
    pushChatMessage({ sessionId: other, role: "assistant", content: "收到", responseBatchId: "another" } as never);
    await recoverInterruptedGenerations();
    assert.equal(loadChatMessages(other).filter(m => m.content === "收到").length, 2);
});
