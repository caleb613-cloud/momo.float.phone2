// 聊天裡的動作：刪對行程、改期寫失敗原本的還在、記憶確認卡會出現也只記一次
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { approveMemoryWriteRequest, executeToolCalls } from "../../lib/tool-executor";
import { loadOwnerCalendarPlans, upsertCalendarScheduleItem } from "../../lib/calendar-storage";
import { formatIsoDate, getWeekStartIso, parseIsoDate } from "../../lib/calendar-utils";
import { loadScheduleChanges } from "../../lib/schedule-changes";
import { CALENDAR_MANAGEMENT_CAPABILITY_ID, MEMORY_WRITE_CAPABILITY_ID, loadInternalCapabilities, saveInternalCapabilities } from "../../lib/internal-capability-storage";
import { loadMemoryEntriesByType } from "../../lib/memory-storage";
import { pendingMemoryRequests } from "../../lib/memory-request-cards";
import { createCompositeTool, createCompositeToolPackage, loadCompositeToolPackages, loadCompositeTools, saveCompositeToolPackages, saveCompositeTools } from "../../lib/tool-storage";
import { mountFile } from "./helpers/mount-file";

const allow = (mode: "auto" | "confirm" | "visible") => saveInternalCapabilities(loadInternalCapabilities().map(c => c.id === CALENDAR_MANAGEMENT_CAPABILITY_ID || c.id === MEMORY_WRITE_CAPABILITY_ID ? { ...c, enabled: true, mode: c.id === MEMORY_WRITE_CAPABILITY_ID ? mode : "visible" } as never : c));
const day = (n: number) => formatIsoDate(new Date(Date.now() + n * 86_400_000));
function setup() {
    const { id, sid } = newChar();
    const run = async (name: string, args: object) => (await executeToolCalls([{ name, args } as never], { characterId: id, appId: "chat", sourceEngine: "chat", sessionId: sid } as never))[0];
    const put = (itemId: string, date: string) => upsertCalendarScheduleItem("character", id, getWeekStartIso(parseIsoDate(date)), { id: itemId, date, startTime: "10:00", endTime: "11:00", location: "", title: "會議", source: "generated", createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString() } as never);
    const items = () => loadOwnerCalendarPlans("character", id).flatMap(p => p.items);
    return { id, sid, run, put, items };
}

test("取消行程：編號找不到、日期不存在就說找不到，不刪別的；對的照樣刪", async () => {
    allow("auto");
    const { run, put, items } = setup(); put("a", day(1)); put("b", day(2));
    for (const args of [{ itemId: "不見了", keyword: "會議" }, { date: "2025-02-29", keyword: "會議" }]) assert.equal((await run("取消日程", args)).success, false);
    assert.equal(items().length, 2);
    assert.equal((await run("取消日程", { date: day(2), keyword: "會議" })).success, true);
    assert.deepEqual(items().map(i => i.id), ["a"]);
});

test("改期到別週：只留新的一筆，紀錄寫成改到哪天，不寫成取消", async () => {
    allow("auto");
    const { id, run, put, items } = setup(); put("a", day(1));
    assert.equal((await run("修改日程", { itemId: "a", date: day(10) })).success, true);
    assert.deepEqual(items().map(i => [i.id, i.date]), [["a", day(10)]]);
    assert.equal(loadScheduleChanges(id, day(0), items())[0]?.to?.date, day(10));
});

test("改期寫失敗：原本的不刪", async () => {
    const removed: string[] = [], old = { id: "a", title: "會議", date: "2026-12-31", startTime: "10:00", endTime: "11:00", location: "無" };
    const calendarUtils = await import("../../lib/calendar-utils");
    const tool = mountFile("lib/tool-executor.ts", "", {
        "./abort-utils": await import("../../lib/abort-utils"), "./calendar-utils": calendarUtils, "./char-routine": { scheduleTimeZoneOf: () => "Asia/Taipei" }, "./schedule-user-plan": { loadUserPlanContext: () => ({}), CALENDAR_AGREED_LABEL: "約好" },
        "./calendar-storage": { zonedWallClock: (d: Date) => d, loadOwnerCalendarPlans: () => [{ weekStart: "2026-12-28", items: [old] }], carryScheduleExtras: () => ({}), upsertCalendarScheduleItem: () => { throw new Error("寫入失敗"); }, deleteCalendarScheduleItem: (...args: string[]) => { removed.push(args[3]); } },
        "./internal-capability-storage": { getInternalCapability: () => ({ enabled: true, mode: "visible" }) }, "./character-storage": { loadCharacters: () => [{ id: "c", name: "阿澈" }] },
        "./tool-storage": Object.fromEntries(["loadRestTools", "loadCompositeTools", "loadMcpServers", "loadRestToolPackages", "loadCompositeToolPackages"].map(k => [k, () => []]).concat([["expandToolNameMacros", ((s: string) => s) as never], ["toolNameMatches", ((a: string, b: string) => a === b) as never]])),
        "./reality-bridge/storage": { loadBridgeDataItems: () => [], loadBridgeShortcutActions: () => [] }, "./media-cache-storage": { extractBase64Blocks: () => [] },
    }).out;
    const [result] = await tool.executeToolCalls([{ name: "修改日程", args: { itemId: "a", date: "2027-01-07" } }], { characterId: "c", sessionId: "s", appId: "chat", sourceEngine: "chat" });
    assert.match(result.error, /寫入失敗/);
    assert.deepEqual(removed, []);
});

test("記憶：1.5 和 15 是兩件事；標點不同還是同一件；同一張確認卡連按兩次只記一條", async () => {
    allow("auto");
    const { id, run } = setup(), all = async () => (await loadMemoryEntriesByType(id, "long_term")).map(e => e.content);
    for (const content of ["每天跑 1.5 公里", "每天跑 15 公里", "每天跑15公里。", "10:30 起床", "1030 起床"]) await run("寫入記憶", { content });
    assert.equal((await all()).length, 4);
    allow("confirm");
    const [request] = pendingMemoryRequests([await run("寫入記憶", { content: "生日五月一日" })]);
    const both = await Promise.all([approveMemoryWriteRequest(request), approveMemoryWriteRequest(request)]);
    assert.ok(both.every(r => r.success));
    assert.equal((await all()).filter(x => x === "生日五月一日").length, 1);
});

test("組合動作裡要記的事：每一筆確認卡都要出現", async () => {
    allow("confirm");
    const { run } = setup(), pkg = createCompositeToolPackage("套件");
    saveCompositeToolPackages([...loadCompositeToolPackages(), { ...pkg, enabled: true }]);
    const step = (content: string) => ({ id: content, toolType: "internal", toolName: "寫入記憶", argsTemplate: JSON.stringify({ content }) });
    saveCompositeTools([...loadCompositeTools(), { ...createCompositeTool("記下兩件", pkg.id), enabled: true, steps: [step("喜歡海"), step("怕打雷")] } as never]);
    const result = await run("記下兩件", {});
    assert.equal(result.success, true, result.error);
    assert.deepEqual(pendingMemoryRequests([result]).map(r => r.content), ["喜歡海", "怕打雷"]);
});
