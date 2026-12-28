// 長測 B：約定改了提醒跟著改、原文改了舊記憶先不帶、刪訊息可以一起忘掉只來自它的記憶（假模型、假資料庫）
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { chatDb } from "../../lib/chat-db";
import { createOrGetSession, editChatMessage, loadChatMessages, pushChatMessage } from "../../lib/chat-storage";
import { deleteCalendarScheduleItem, upsertCalendarScheduleItem } from "../../lib/calendar-storage";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { getSystemTimeZone } from "../../lib/character-time";
import { nextDay, zonedDay, zonedInstant } from "../../lib/letter-post";
import { planForWake, syncPlanWakes, wakeIntentText } from "../../lib/plan-wakes";
import { loadTimedWakeSchedules, saveTimedWakeSchedule, type TimedWakeSchedule } from "../../lib/timed-wake-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { loadMemoryConfig, loadMemoryEntriesByType, saveMemoryEntry, setLastSummarizedTimestamp } from "../../lib/memory-storage";
import { changedMessages, settleChangedMessages } from "../../lib/changed-messages";
import { forgetWithMessages, memoriesOnlyFromMessages } from "../../lib/forget-with-messages";
import { loadDeleteRecords, restoreDeleted } from "../../lib/memory-delete-backup";
import { withoutRetracted } from "../../lib/memory-revise";
import { deleteMemoryEntry } from "../../lib/memory-storage";
import { kvSet } from "../../lib/kv-db";

for (const table of [chatDb.messages, chatDb.sessions, chatDb.contacts]) Object.assign(table, { bulkDelete: async () => undefined, where: () => ({ equals: () => ({ delete: async () => 0 }) }) });
const zone = getSystemTimeZone(), HOUR = 3_600_000;
const day = nextDay(zonedDay(new Date(), zone), 1), later = nextDay(day, 1);
const at = (date: string, time: string) => zonedInstant(date, Number(time.slice(0, 2)) * 60 + Number(time.slice(3)), zone).getTime();
const week = (date: string) => getWeekStartIso(new Date(`${date}T12:00:00`));
function plan(id: string, over: Record<string, unknown> = {}) {
  const item = { id: `p_${id}`, date: day, startTime: "18:00", endTime: "19:00", location: "川島月台", title: "見面", source: "manual", kind: "meetup", ...over };
  upsertCalendarScheduleItem("character", id, week(item.date as string), item as never);
  return item;
}
function wake(id: string, intent = "18點在川島月台見面，記得提醒", fireAt = at(day, "17:00")) {
  const schedule: TimedWakeSchedule = { id: `w_${id}_${Math.random()}`, sessionId: `s_${id}`, characterId: id, createdAt: Date.now(), fireAt, delayMinutes: 1, intent, plan: planForWake(id, intent, fireAt) };
  saveTimedWakeSchedule(schedule);
  return schedule;
}
const mine = (id: string) => loadTimedWakeSchedules().filter(item => item.characterId === id);

test("304 改期：提醒一起往後移、目的寫明現在的時間地點；只改一次", () => {
  const { id } = newChar(); plan(id); const before = wake(id);
  assert.equal(before.plan?.id, `p_${id}`);
  assert.deepEqual(syncPlanWakes(), { removed: [], held: [], moved: [] });
  plan(id, { startTime: "20:00", endTime: "21:00", location: "岬角廣場" });
  assert.equal(syncPlanWakes().moved.length, 1);
  assert.equal(mine(id)[0].fireAt, before.fireAt + 2 * HOUR);
  assert.match(wakeIntentText(mine(id)[0]), /現在是 \d+\/\d+ 20:00，岬角廣場；以這個為準/);
  assert.deepEqual(syncPlanWakes(), { removed: [], held: [], moved: [] });
});

test("304 取消：提醒拿掉，不會送、不花請求；沒對應到約定的照常", () => {
  const { id } = newChar(); plan(id); wake(id);
  const alone = newChar().id; const single = wake(alone, "問她晚餐吃什麼"); assert.equal(single.plan, undefined);
  setModel(() => "不該有請求");
  deleteCalendarScheduleItem("character", id, week(day), `p_${id}`);
  assert.equal(syncPlanWakes().removed.length, 1);
  assert.equal(mine(id).length, 0); assert.equal(mine(alone).length, 1); assert.equal(calls.length, 0);
});

test("304 認不出是哪一筆就不綁：兩筆都像、時間差太遠、不是約好的、以前設的沒有這一欄", () => {
  const { id } = newChar(); plan(id); plan(id, { id: "p2", startTime: "17:30", endTime: "18:00" });
  assert.equal(planForWake(id, "在川島月台等她", at(day, "17:00")), undefined);
  const far = newChar().id; plan(far); assert.equal(planForWake(far, "川島月台", at(nextDay(day, 5), "10:00")), undefined);
  const own = newChar().id; plan(own, { kind: undefined }); assert.equal(planForWake(own, "川島月台", at(day, "17:00")), undefined);
  const old = newChar().id; plan(old); saveTimedWakeSchedule({ ...wake(old), plan: undefined });
  deleteCalendarScheduleItem("character", old, week(day), `p_${old}`);
  assert.equal(syncPlanWakes().removed.length, 0); assert.equal(mine(old).length, 1);
});

test("304 改到別的日子、提前到提醒時間已過", () => {
  const { id } = newChar(); plan(id); const before = wake(id);
  deleteCalendarScheduleItem("character", id, week(day), `p_${id}`); plan(id, { date: later });
  syncPlanWakes(); assert.equal(mine(id)[0].fireAt, before.fireAt + 24 * HOUR);
  const soon = newChar().id; plan(soon); wake(soon);
  plan(soon, { startTime: "12:00", endTime: "13:00" });
  assert.equal(syncPlanWakes(at(day, "11:30")).moved[0].fireAt, at(day, "11:30"), "還沒開始就馬上提醒");
  const over = newChar().id; plan(over); wake(over); plan(over, { startTime: "12:00", endTime: "13:00" });
  assert.equal(syncPlanWakes(at(day, "12:30")).removed.length, 1, "已經開始就不用了");
});

/** 一則已經整理過的訊息和從它來的記憶 */
async function remembered(over: Record<string, unknown> = {}) {
  const { id } = newChar(); const sid = createOrGetSession(id).id;
  kvSet("float_changed_messages_v1", "{}");
  const [one, two] = ["約在銀葉舊站，請帶傘。", "好，我會帶點心。"].map((content, i) => pushChatMessage({ sessionId: sid, role: "user", content, createdAt: new Date(Date.now() - (10 - i) * HOUR).toISOString() } as never).id);
  setLastSummarizedTimestamp(id, new Date(Date.now() - HOUR).toISOString());
  const from = (ids: string[], more: Record<string, unknown> = {}) => ({ metadata: { sourceMessageIds: ids, ...more } });
  await put(id, `${id}a`, "我們約在銀葉舊站，要帶傘", from([one], over));
  await put(id, `${id}b`, "她說會帶點心去銀葉舊站", from([one, two]));
  await put(id, `${id}c`, "銀葉舊站的長椅是我們的", from([one], { origin: "user_manual" }));
  await put(id, `${id}d`, "以前去過銀葉舊站", {});
  return { id, sid, one, two };
}
const recalled = async (id: string) => (await retrieveMemoriesForPrompt(id, "銀葉舊站", loadMemoryConfig())).map(entry => entry.id.slice(-1)).sort().join("");

test("303 改了原文、還沒重新整理：只來自那則的舊記憶先不帶；手寫、還有別的來源、沒記來源的照帶；整理完恢復", async () => {
  const { id, one } = await remembered();
  assert.equal(await recalled(id), "abcd");
  editChatMessage(one, "改在金果新站。");
  assert.equal(changedMessages(id).length, 1);
  assert.equal(await recalled(id), "bcd");
  settleChangedMessages(id, changedMessages(id));
  assert.equal(await recalled(id), "abcd");
});

test("303 釘著的便利貼也一樣；核心整理和消化照舊讀得到，不會漏掉", async () => {
  const { id, one } = await remembered({ pinnedUntil: new Date(Date.now() + 72 * HOUR).toISOString() });
  const pins = async () => (await retrieveCoreMemoriesForPrompt(id, loadMemoryConfig())).map(entry => entry.content).join("");
  assert.match(await pins(), /要帶傘/);
  editChatMessage(one, "改在金果新站。");
  assert.doesNotMatch(await pins(), /要帶傘/);
  const all = await loadMemoryEntriesByType(id, "long_term");
  assert.equal(withoutRetracted(all, changedMessages(id)).length, all.length);
});

test("302 一起忘掉：只處理完全來自這幾則的自動記憶；備份可復原；沒有相關的就是零", async () => {
  const { id, one, two } = await remembered();
  assert.deepEqual((await memoriesOnlyFromMessages([id], [one])).map(item => item.entries.map(entry => entry.id.slice(-1))), [["a"]]);
  assert.deepEqual((await memoriesOnlyFromMessages([id], [one, two])).flatMap(item => item.entries.map(entry => entry.id.slice(-1))).sort(), ["a", "b"]);
  assert.deepEqual(await memoriesOnlyFromMessages([id], [two]), []);
  assert.deepEqual(await memoriesOnlyFromMessages([id], []), []);
  setModel(() => "不該有請求");
  assert.equal(await forgetWithMessages([id], [one]), 1); assert.equal(calls.length, 0);
  assert.deepEqual((await loadMemoryEntriesByType(id, "long_term")).map(entry => entry.id.slice(-1)).sort(), ["b", "c", "d"]);
  assert.equal(loadDeleteRecords(id).length, 1);
  await restoreDeleted(id, { remove: deleteMemoryEntry, save: saveMemoryEntry });
  assert.equal((await loadMemoryEntriesByType(id, "long_term")).length, 4);
  assert.equal(loadChatMessages(createOrGetSession(id).id).length, 2, "只動記憶，訊息由刪訊息那邊刪");
});
