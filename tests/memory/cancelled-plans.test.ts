// 她取消約定：他排的行程和提醒都留著、標成已取消；她說沒取消、開玩笑、收回那句就一起恢復。她自己加的完全不動。
import { newChar } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage, saveChatSessions, retractChatMessage, updateChatMessage } from "../../lib/chat-storage";
import { buildCalendarScheduleMarker, cloneWeekPlanWithManualEdits, loadOwnerCalendarPlans, upsertCalendarScheduleItem } from "../../lib/calendar-storage";
import type { CalendarScheduleItem } from "../../lib/calendar-types";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { settleCancelledPlans } from "../../lib/cancelled-plans";
import { syncPlanWakes } from "../../lib/plan-wakes";
import { getScheduleNow } from "../../lib/schedule-now";
import { loadTodayItems } from "../../lib/char-routine";
import { getSystemTimeZone } from "../../lib/character-time";
import { loadTimedWakeSchedules, saveTimedWakeSchedule } from "../../lib/timed-wake-storage";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { createBackupBlob, importBackupBlob } from "../../lib/data-management/backup";
import { kvRemove } from "../../lib/kv-db";

(globalThis as { FileReader?: unknown }).FileReader ??= class {
    onload: ((event: { target: { result: ArrayBuffer } }) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then(result => this.onload?.({ target: { result } }), error => this.onerror?.(error)); }
};
(window as { location?: unknown }).location ??= { origin: "http://test" };

const DAY = 86_400_000;
let id = "", sid = "", tick = 0;
beforeEach(() => {
    ({ id, sid } = newChar());
    saveUserIdentities([{ id: "u1", name: "小滿", gender: "女" } as never]);
    const binding = loadBindingConfig(); binding.globalDefaults = { ...binding.globalDefaults, userIdentityId: "u1" }; saveBindingConfig(binding);
});
const say = (content: string, role: "user" | "assistant" = "user") => pushChatMessage({ sessionId: sid, role, content, createdAt: new Date(Date.now() - 60_000 + (tick += 10)).toISOString() } as never);
const dayOf = (days: number) => { const at = new Date(Date.now() + days * DAY); return { date: `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`, week: getWeekStartIso(at) }; };
const plan = (key: string, title: string, over: object = {}, days = 2) => { const { date, week } = dayOf(days); upsertCalendarScheduleItem("character", id, week, { id: `${id}_${key}`, date, startTime: "19:00", endTime: "21:00", location: "海邊", title, source: "generated", kind: "meetup", createdAt: new Date(Date.now() - DAY).toISOString(), ...over } as never); return week; };
const all = () => loadOwnerCalendarPlans("character", id).flatMap(item => item.items);
const find = (key: string) => all().find(item => item.id === `${id}_${key}`)!;
const wake = (key: string, over: object = {}) => saveTimedWakeSchedule({ id: `${id}_${key}`, sessionId: sid, characterId: id, fireAt: Date.now() + DAY, createdAt: Date.now() - DAY, delayMinutes: 60, intent: "提醒小滿要去看海", ...over } as never);
const wakes = () => loadTimedWakeSchedules().filter(item => item.characterId === id);
const ids = (list: Array<{ id: string }>) => list.map(item => item.id.replace(`${id}_`, ""));

test("取消：行程還在而且標了，提醒還在、不送；給他看的寫明已取消", () => {
    const week = plan("sea", "和小滿看海"); plan("gym", "自己健身", { kind: undefined });
    const gym = structuredClone(find("gym"));
    wake("remind");
    const said = say("看海取消了，那天要加班");
    const change = syncPlanWakes();
    assert.deepEqual([ids(change.held), ids(change.removed)], [["remind"], []]);
    assert.equal(find("sea").cancelled?.id, said.id); assert.equal(find("sea").title, "和小滿看海");
    assert.deepEqual(find("gym"), gym);
    assert.equal(wakes()[0].cancelled?.id, said.id);
    assert.match(buildCalendarScheduleMarker("character", id, week), /和小滿看海【已經說取消了，禁止再催或當成要去】/);
    assert.deepEqual(syncPlanWakes(), { removed: [], held: [], moved: [] }, "再對一次不會重做");
    assert.equal(settleCancelledPlans(id), false);
    // 同一個聊天室又設了別的提醒：取消的那個不會被蓋掉
    wake("again", { intent: "問小滿作業寫完沒" });
    assert.deepEqual(ids(wakes()).sort(), ["again", "remind"]);
});

const UNDO: Record<string, (said: { id: string }) => void> = {
    說沒取消: () => { say("看海沒有取消，照常去"); }, 開玩笑: () => { say("騙你的啦"); }, 收回: said => { retractChatMessage(said.id); }, 改掉那句: said => { updateChatMessage(said.id, { content: "那天要加班到六點" } as never); },
};
for (const [name, undo] of Object.entries(UNDO)) test(`${name}：行程和提醒一起恢復，跟原本一樣`, () => {
    const week = plan("sea", "和小滿看海"); wake("remind");
    const before = structuredClone(find("sea")), reminder = structuredClone(wakes()[0]);
    const said = say("看海取消了");
    syncPlanWakes(); assert.ok(find("sea").cancelled && wakes()[0].cancelled);
    undo(said);
    const change = syncPlanWakes();
    assert.deepEqual(ids(change.moved), ["remind"], "雲端那份要重掛");
    assert.deepEqual(find("sea"), before); assert.deepEqual(wakes(), [reminder]);
    assert.doesNotMatch(buildCalendarScheduleMarker("character", id, week), /取消/);
});

test("聊了很久才說沒取消，也恢復；整個聊天清掉不算恢復", () => {
    plan("sea", "和小滿看海"); say("看海取消了"); settleCancelledPlans(id);
    for (let i = 0; i < 400; i++) say(`閒聊第${i}句`, i % 2 ? "assistant" : "user");
    settleCancelledPlans(id); assert.ok(find("sea").cancelled, "捲很遠了還算取消");
    say("看海沒有取消喔"); settleCancelledPlans(id); assert.equal(find("sea").cancelled, undefined);
    say("看海取消了"); settleCancelledPlans(id); saveChatSessions([]); settleCancelledPlans(id);
    assert.ok(find("sea").cancelled);
});

test("恢復時提醒的時間已經過了：約定還沒開始就補送，過很久的不送", () => {
    plan("sea", "和小滿看海"); const { date } = dayOf(2);
    say("看海取消了");
    wake("bound", { fireAt: Date.now() - DAY / 2, plan: { id: `${id}_sea`, date, startTime: "19:00", location: "海邊" } });
    saveTimedWakeSchedule({ ...wakes()[0], id: `${id}_old`, sessionId: `${sid}_x`, plan: undefined } as never);
    syncPlanWakes(); assert.equal(wakes().filter(item => item.cancelled).length, 2);
    say("騙你的");
    const change = syncPlanWakes();
    assert.deepEqual([ids(change.moved), ids(change.removed)], [["bound"], ["old"]]);
});

test("取消的不當成現在要做的事", () => {
    plan("now", "和小滿看海", { startTime: "00:00", endTime: "23:59" }, 0);
    const zone = getSystemTimeZone();
    assert.equal(getScheduleNow(id, new Date(), zone).current?.title, "和小滿看海");
    say("看海取消了"); settleCancelledPlans(id);
    assert.equal(getScheduleNow(id, new Date(), zone).current, null);
    assert.deepEqual(loadTodayItems(id, new Date(), zone), []);
});

test("重排那天：取消的留著、不占時段，也不會重複一份；改到別的時間就是重新約了", () => {
    const week = plan("sea", "和小滿看海"), { date } = dayOf(2);
    say("看海取消了"); settleCancelledPlans(id);
    const fresh = (title: string): CalendarScheduleItem => ({ ...find("sea"), id: `new_${title}`, title, cancelled: undefined, kind: undefined });
    cloneWeekPlanWithManualEdits("character", id, week, [fresh("和小滿看海"), fresh("在家看書")], [date]);
    const day = all().filter(item => item.date === date);
    assert.deepEqual(day.map(item => [item.title, Boolean(item.cancelled), item.startTime]).sort(), [["和小滿看海", true, "19:00"], ["在家看書", false, "19:00"]].sort());
    upsertCalendarScheduleItem("character", id, week, { ...find("sea"), startTime: "15:00", endTime: "17:00" });
    assert.equal(find("sea").cancelled, undefined);
});

test("她自己加的日曆、自己預約的提醒：取消前後存的東西一模一樣", () => {
    const week = plan("hers", "跟小滿看海拍照", { source: "manual" }), { date } = dayOf(3);
    upsertCalendarScheduleItem("user", "self", dayOf(3).week, { id: `u_${id}`, date, startTime: "09:00", endTime: "10:00", location: "海邊", title: "看海", source: "manual", createdAt: new Date(Date.now() - DAY).toISOString() } as never);
    wake("hers", { source: "user" });
    const snap = () => JSON.stringify([all(), loadOwnerCalendarPlans("user", "self"), wakes()]);
    const before = snap();
    say("看海取消了"); syncPlanWakes(); settleCancelledPlans(id);
    assert.equal(snap(), before);
    assert.match(buildCalendarScheduleMarker("character", id, week), /看海拍照【已經說取消了/);
});

test("備份再還原：取消的標記帶得到，之後說沒取消照樣恢復", async () => {
    plan("sea", "和小滿看海"); say("看海取消了"); settleCancelledPlans(id);
    const mark = structuredClone(find("sea").cancelled); assert.ok(mark);
    const modules = DATA_MODULES.filter(item => item.sources.some(source => source.type === "kv" && "keys" in source && (source.keys as string[] | undefined)?.includes("ai_phone_calendar_plans_v1"))).map(item => item.id);
    const { blob } = await createBackupBlob(modules as never);
    kvRemove("ai_phone_calendar_plans_v1"); assert.equal(all().length, 0);
    await importBackupBlob(blob, modules as never);
    assert.deepEqual(find("sea").cancelled, mark);
    say("看海沒有取消"); settleCancelledPlans(id); assert.equal(find("sea").cancelled, undefined);
});
