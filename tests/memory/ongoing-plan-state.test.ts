// 日程這時排了事、又沒標忙碌：此刻不再寫「空閒」，跟「當前正在進行的日程」說同一件；沒排事時一個字都不變
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { buildGroupNowBlock, loadGroupNowMembers } from "../../lib/group-now";
import { buildMomentsNowBlock } from "../../lib/moments-now";
import { buildRoutineNowLines, loadCharRoutine, loadScheduleHints } from "../../lib/char-routine";
import { loadCalendarWeekPlan, saveCalendarWeekPlan, zonedWallClock } from "../../lib/calendar-storage";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { getPresence } from "../../lib/char-presence";
import "./helpers/fake-idb";
import { HOUR, MIN, XIA, herHistory, installFakeNetwork, setupHer, textOf } from "./helpers/her-setup";

const NOW = Date.parse("2026-12-22T13:30:00Z"), TZ = "Asia/Taipei"; // 21:30，作息上空閒
let env: Awaited<ReturnType<typeof setupHer>>;
before(async () => { installFakeNetwork([]); env = await setupHer(NOW); });

const weekStart = getWeekStartIso(zonedWallClock(new Date(NOW), TZ));
const plan = (...items: object[]) => {
    const old = loadCalendarWeekPlan("character", XIA, weekStart);
    saveCalendarWeekPlan({ id: old?.id ?? "p", ownerType: "character", ownerId: XIA, weekStart, updatedAt: "", items: items.map((item, i) => ({ id: `i${i}`, date: "2026-12-22", weekday: "", location: "書房", colorKey: "blue", source: "manual", createdAt: "", updatedAt: "", ...item })) } as never);
};
const READING = { startTime: "21:00", endTime: "22:30", title: "看報告" };
const TO = "正在進行「看報告」（到約 22:30）";
async function build(options: object, replying = true) {
    const history = herHistory(env.priv.id, NOW).slice(0, -2);
    history.push({ id: "a", sessionId: env.priv.id, role: "assistant", content: "晚點說。", status: "sent", createdAt: new Date(NOW - 5 * HOUR).toISOString() });
    if (replying) history.push({ id: "u", sessionId: env.priv.id, role: "user", content: "我回來了", status: "sent", createdAt: new Date(NOW - MIN).toISOString() });
    return (await buildChatPromptMessages(env.priv as never, history as never, { now: NOW, ...options } as never)).llmMessages.map(textOf).join("\n");
}
const REQUESTS: Record<string, [object, boolean]> = {
    一般回覆: [{ appTags: ["chat", "text"] }, true], 語音: [{ appTags: ["chat", "voice"] }, true], 晚點送出的快照: [{ appTags: ["chat", "text"], snapshotForLater: true }, true],
    冷場重連: [{ appTags: ["chat", "text", "idle_wake"], timedWakeElapsedMinutes: 300 }, false], 冷場重連雲端: [{ appTags: ["chat", "text", "idle_wake"], timedWakeElapsedMinutes: 300, noLiveLocation: true, now: NOW + MIN }, false],
    固定時間: [{ appTags: ["chat", "text", "user_timed_wake"], timedWakeElapsedMinutes: 300 }, false], 稍後聯絡: [{ appTags: ["chat", "text", "timed_wake"], timedWakeElapsedMinutes: 60, timedWakeIntent: "聊聊" }, false],
    追發: [{ appTags: ["chat", "text", "followup"], followUpCount: 1, followUpDelay: 60 }, false], 經期關心: [{ appTags: ["chat", "text", "period_care"], periodCareContext: "第 1 天" }, false],
};

test("私聊、語音、主動、雲端：有正在進行的日程就寫那件事；其他一個字都不變", async () => {
    for (const [name, [options, replying]] of Object.entries(REQUESTS)) {
        plan(READING);
        const all = await build(options, replying);
        if (name !== "語音") assert.ok(all.includes("當前正在進行的日程：21:00-22:30 @書房 看報告"), name); // 通話的格式沒有這一行，只有本週日程
        assert.ok(all.includes(`- 狀態：${TO}，看得到訊息\n`), name);
        assert.ok(!all.includes("狀態：空閒"), name);
        plan();
        assert.ok((await build(options, replying)).includes("- 狀態：空閒\n"), `${name}：沒排事照舊`);
    }
    plan(READING);
    const offline = await build({ appTags: ["chat", "offline"] });
    assert.ok(!offline.includes("狀態：空閒") && !offline.includes("正在進行「"), "線下本來就沒有這一行");
});

test("她標的優先：忙碌、繁忙、午休照她標的寫；標空閒的照樣看得到訊息", () => {
    const line = (item: object, mode?: "observe") => { plan(item); return buildRoutineNowLines(loadCharRoutine(XIA)!, [], new Date(NOW), TZ, loadScheduleHints(XIA, new Date(NOW), TZ), mode).find(text => text.startsWith("狀態："))!; };
    assert.equal(line({ ...READING, availability: "busy" }), "狀態：正在忙（看報告，到約 22:30），抽空看手機");
    assert.equal(line({ ...READING, availability: "dnd" }), "狀態：正在忙（看報告，到約 22:30），抽空看手機");
    assert.equal(line({ ...READING, title: "休息" }), "狀態：休息中（休息，到約 22:30）");
    assert.equal(line({ ...READING, availability: "free" }), `狀態：${TO}，看得到訊息`);
    assert.equal(line(READING, "observe"), `狀態：${TO}`);
    assert.equal(getPresence(XIA, new Date(NOW))?.status, "online", "畫面上的狀態不變");
    assert.equal(line({ ...READING, cancelled: { at: "" } }), "狀態：空閒");
    assert.equal(line({ ...READING, startTime: "19:00", endTime: "21:30" }), "狀態：空閒", "剛結束");
    assert.equal(line({ ...READING, startTime: "22:00" }), "狀態：空閒", "還沒開始");
});

test("沒約好的寫明；日程排了睡覺但還在聊：不寫空閒", () => {
    const state = (item: object, history: object[] = []) => { plan(item); return buildRoutineNowLines(loadCharRoutine(XIA)!, history as never, new Date(NOW), TZ, loadScheduleHints(XIA, new Date(NOW), TZ)).find(text => text.startsWith("狀態："))!; };
    assert.equal(state({ ...READING, title: "和小美吃飯", source: "generated" }), "狀態：正在進行「和小美吃飯」【只是他的打算，沒約好】（到約 22:30），看得到訊息");
    const talking = [20, 10, 2].map((ago, i) => ({ role: i === 1 ? "user" : "assistant", content: "嗯", createdAt: new Date(NOW - ago * MIN).toISOString() }));
    assert.doesNotMatch(state({ ...READING, title: "睡覺", endTime: "23:59" }, talking), /空閒/);
});

test("群聊、朋友圈的此刻同一套；沒排事照舊", () => {
    const now = new Date(NOW);
    const group = () => buildGroupNowBlock({ now, history: [], members: loadGroupNowMembers([{ id: XIA, name: "周遠", timeZone: TZ }], TZ, now, "小美") });
    const moments = () => buildMomentsNowBlock({ characterId: XIA, timeZone: TZ, now });
    plan(READING);
    assert.ok(group().includes(`- 周遠：${TO}，看得到訊息\n`));
    assert.ok(moments().includes(`- 你${TO}\n`) && !moments().includes("空閒"));
    plan({ ...READING, title: "和小美吃飯", source: "generated" });
    assert.ok(!group().includes("小美") && !group().includes("吃飯"), "跟她的私事不給全群看");
    plan();
    assert.ok(group().includes("- 周遠：空閒\n") && moments().includes("- 你現在空閒\n"));
});
