// 「自動用 API」全部暫停：會自己發生的都不送、雲端掛好的一起撤；設定不動，恢復就照原本的。整理記憶不受影響
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isAutoApiPaused, setAutoApiPaused } from "../../lib/auto-api-pause";
import { saveCloudBackupConfig, DEFAULT_CLOUD_BACKUP_CONFIG } from "../../lib/cloud-backup/config";
import { addChatContact, loadAllFollowUpSchedules, loadChatSessions, pushChatMessage, saveChatSessions, saveFollowUpSchedule } from "../../lib/chat-storage";
import { formatIsoDate, getWeekStartIso } from "../../lib/calendar-utils";
import { saveCalendarWeekPlan } from "../../lib/calendar-storage";
import { kvSet } from "../../lib/kv-db";

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
afterEach(async () => { setAutoApiPaused(false); await wait(20); });
/** 暫停時跑一次要 0 次，恢復後同樣的設定跑一次要真的會送（不然測不出東西） */
async function pausedThenBack(run: () => Promise<unknown>, reply: string) {
  setModel(() => reply);
  setAutoApiPaused(true);
  await run(); assert.equal(calls.length, 0, "暫停中不送");
  setAutoApiPaused(false);
  await run(); assert.ok(calls.length > 0, "恢復後照原本的");
}
const say = (sid: string) => { for (const [role, content] of [["user", "今天好累"], ["assistant", "早點睡"]]) pushChatMessage({ sessionId: sid, role, content } as never); };

test("心情評估、錢包、定時日記、主動約你：暫停不送，恢復照舊", async () => {
  const { id, sid } = newChar(); say(sid);
  const mood = await import("../../lib/mood-tracker"); mood.setMoodTrackEnabled(id, true);
  await pausedThenBack(() => mood.assessMood(id, sid), "平靜");

  const wallet = await import("../../lib/char-wallet"), now = new Date(); now.setHours(23, 50, 0, 0);
  saveCalendarWeekPlan({ id: "p", ownerType: "character", ownerId: id, weekStart: getWeekStartIso(now), updatedAt: "", items: [{ id: "i0", date: formatIsoDate(now), weekday: "", startTime: "07:00", endTime: "07:30", title: "早餐", location: "", emoji: "", colorKey: "blue", source: "generated", availability: "free", detail: "", createdAt: "", updatedAt: "" }] } as never);
  kvSet(wallet.CHAR_WALLET_KEY, JSON.stringify({ [id]: { enabled: true, balance: 2000, entries: [], settledItemIds: [] } }));
  await pausedThenBack(() => wallet.settleCharWalletSchedule(id, now), "1|-45|早餐");

  const diary = await import("../../lib/diary-entry-storage"), timer = await import("../../lib/diary-entry-timer-service");
  const last = new Date(Date.now() - 86_400_000).toISOString();
  diary.saveDiaryEntryTimerSettings({ enabled: true, intervalHours: 1, characterIds: [id], lastRunAtByCharacter: { [id]: last } });
  setAutoApiPaused(true); await timer.runDiaryEntryTimerCheck();
  assert.equal(diary.loadDiaryEntryTimerSettings().lastRunAtByCharacter[id], last, "暫停時不把時間記成寫過");
  await pausedThenBack(() => timer.runDiaryEntryTimerCheck(), '{"title":"雨天","mood":"平靜","weather":"雨","tags":[],"body":"今天下雨。"}');

  const invites = await import("../../lib/float-invites"), random = Math.random;
  saveChatSessions(loadChatSessions().map(s => ({ ...s, updatedAt: new Date().toISOString() })));
  const noon = new Date(); noon.setHours(12, 0, 0, 0);
  Math.random = () => 0;
  try { await pausedThenBack(() => invites.maybeSendFloatInvite(noon), "不約"); } finally { Math.random = random; }
});

test("自動發朋友圈：暫停不發、排程留著，恢復才發", async () => {
  const { id } = newChar(); addChatContact(id);
  const moments = await import("../../lib/moments-engine"), store = await import("../../lib/moments-storage");
  store.saveAutoPostEnabled(id, true);
  store.saveAIMomentSchedule([{ characterId: id, nextPostAfter: 1 } as never]);
  const once = async () => { moments.startMomentsService(); await wait(150); moments.stopMomentsService(); };
  await pausedThenBack(once, "[朋友圈]\n今天下雨。\n[/朋友圈]");
});

test("信、經期、行程、追問：暫停時不排、不請他寫", async () => {
  const { id, sid } = newChar(); say(sid);
  const letters = await import("../../lib/his-letters");
  const offer = () => letters.hisLetterOffer(id, "小滿", { his: "", hers: "" });
  assert.ok(offer()); setAutoApiPaused(true); assert.equal(offer(), "");
  assert.equal(letters.isHisLettersOn(id), true, "設定沒動");
  const follow = await import("../../lib/follow-up-service");
  follow.scheduleFollowUp(sid, 0, [{ name: "焦慮值", value: 100 }] as never);
  assert.equal(loadAllFollowUpSchedules().length, 0);
  // 按下暫停之前就排好的：作廢，恢復後不補
  saveFollowUpSchedule({ sessionId: sid, fireAt: Date.now() - 1, count: 0, delaySec: 1 });
  setModel(() => "在嗎");
  const g = globalThis as { document?: unknown };
  g.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
  try { follow.startFollowUpService(); await wait(3300); follow.stopFollowUpService(); } finally { delete g.document; }
  assert.equal(calls.length, 0); assert.equal(loadAllFollowUpSchedules().length, 0);
});

test("雲端：按下暫停就撤掉四種單、不再掛；回覆的保險單不撤；恢復會重新掛", async () => {
  const { id, sid } = newChar(); say(sid);
  const url = "https://abcd.supabase.co", real = globalThis.fetch;
  (globalThis as { location?: unknown }).location ??= { origin: "http://local.test" };
  saveCloudBackupConfig({ ...DEFAULT_CLOUD_BACKUP_CONFIG, url, key: "test-key" });
  kvSet("personal_push_cloud_state_v1", JSON.stringify({ enabled: true, url, projectRef: "abcd", schemaVersion: 99 }));
  kvSet("push_account_subscribed_v1", JSON.stringify({ subscribed: true, checkedAt: Date.now() }));
  const jobs: Array<{ method: string; key: string }> = [];
  let hold: Promise<void> | null = null;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).startsWith(url)) return real(input, init);
    if (/action=jobs/.test(String(input))) { const body = JSON.parse(String(init?.body)); jobs.push({ method: init!.method!, key: body.triggerKey ?? body.triggerPrefix }); if (init!.method === "POST") await hold; }
    return new Response(JSON.stringify({ ok: true, entries: [] }), { status: 200 });
  }) as typeof fetch;
  try {
    const wakes = await import("../../lib/timed-wake-storage"), push = await import("../../lib/push-bailout-client");
    const wake = { id: "w1", sessionId: sid, characterId: id, fireAt: Date.now() + 3_600_000, createdAt: Date.now(), delayMinutes: 60, intent: "叫她起床", source: "user" as const };
    wakes.saveTimedWakeSchedule(wake);
    setAutoApiPaused(true); for (let i = 0; i < 100 && jobs.length < 4; i++) await wait(30);
    assert.deepEqual(jobs.map(j => `${j.method} ${j.key}`).sort(), ["DELETE followup:", "DELETE idle:", "DELETE periodcare:", "DELETE timedwake:"]);
    jobs.length = 0;
    assert.equal((await push.armTimedWakeBailout(wake)).ok, false);
    assert.equal(jobs.length, 0); assert.equal(wakes.loadTimedWakeSchedules().length, 1, "她設的提醒留著");
    setAutoApiPaused(false);
    for (let i = 0; i < 100 && !jobs.some(j => j.method === "POST"); i++) await wait(30);
    assert.ok(jobs.some(j => j.method === "POST" && j.key === "timedwake:w1"), "恢復會重新掛");
    // 正在上傳時按暫停：傳完要再撤掉
    let release = () => {}; hold = new Promise(resolve => { release = resolve; });
    await wait(100); jobs.length = 0;
    const arming = push.armTimedWakeBailout(wake);
    for (let i = 0; i < 100 && !jobs.length; i++) await wait(20);
    setAutoApiPaused(true); await wait(50); release();
    assert.equal((await arming).ok, false);
    assert.ok(jobs.some(j => j.method === "DELETE" && j.key === "timedwake:w1"));
  } finally { globalThis.fetch = real; }
});

test("還沒接暫停的自動功能不能漏：每一個都看同一個開關；整理記憶不看", () => {
  const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
  for (const file of ["lib/float-invites.ts", "lib/his-letters.ts", "lib/follow-up-service.ts", "lib/push-bailout-client.ts", "lib/moments-engine.ts", "lib/diary-entry-timer-service.ts", "lib/auto-schedule.ts", "components/calendar-app.tsx", "lib/custom-app-host-api.ts", "lib/mood-tracker.ts", "lib/char-wallet.ts"])
    assert.match(read(file), /isAutoApiPaused\(\)/, file);
  for (const file of ["lib/memory-summarizer.ts", "lib/memory-digest.ts"]) assert.doesNotMatch(read(file), /isAutoApiPaused/, file);
  assert.equal(isAutoApiPaused(), false);
});

test("108 現實橋：暫停時自動收到的先留著，不送 AI；恢復後同一筆只處理一次；她按同步的照常", async () => {
  newChar();
  const { saveBridgeRules, loadBridgeWaiting, takeBridgeWaiting, loadBridgeFeed } = await import("../../lib/reality-bridge/storage"), { processBridgeItem } = await import("../../lib/reality-bridge/engine");
  saveBridgeRules([{ id: "ai", name: "加工", enabled: true, matchType: "*", process: { mode: "ai", prompt: "寫成一句" }, actions: {} }, { id: "raw", name: "原樣", enabled: true, matchType: "*", process: { mode: "raw" }, actions: {} }] as never);
  const item = { id: "b1", type: "位置", payload: "抵達公園", createdAt: new Date().toISOString() };
  setModel(() => "到公園了"); setAutoApiPaused(true);
  await processBridgeItem(item, { auto: true }); await processBridgeItem(item, { auto: true });
  assert.equal(calls.length, 0); assert.deepEqual(loadBridgeWaiting(), [{ item, ruleIds: ["ai"] }]); assert.match(loadBridgeFeed()[0].actions.join(), /恢復後再處理/);
  await processBridgeItem({ ...item, id: "b2" }); assert.equal(calls.length, 1, "她自己按的照常"); calls.length = 0;
  setAutoApiPaused(false);
  for (let next = takeBridgeWaiting(); next; next = takeBridgeWaiting()) await processBridgeItem(next.item, { auto: true, only: next.ruleIds });
  assert.equal(calls.length, 1); assert.equal(takeBridgeWaiting(), null);
});

test("109 朋友圈：暫停時他自己貼文底下排好的互動先等；回她貼文的照常；恢復後只跑一次", async () => {
  const { id } = newChar(); addChatContact(id);
  const moments = await import("../../lib/moments-engine"), store = await import("../../lib/moments-storage");
  const at = new Date().toISOString(), once = async (left: number) => { moments.startMomentsService(); await wait(100); for (let i = 0; i < 200 && store.loadPendingReactions().length > left; i++) await wait(20); moments.stopMomentsService(); };
  store.saveMomentPosts([{ id: "his", authorType: "character", authorId: id, content: "藍莓花開了", images: [], visibility: [id], likes: [], createdAt: at }, { id: "hers", authorType: "user", authorId: "u", content: "我的貼文", images: [], visibility: [id], likes: [], createdAt: at }] as never);
  for (const task of store.loadPendingReactions()) store.removePendingReaction(task.id);
  store.addPendingReaction({ type: "npc_reaction", postId: "his", characterId: id, fireAt: 0 });
  setModel(() => "[NPC評論]\n路人: 好看\n[/NPC評論]"); setAutoApiPaused(true);
  await once(1); assert.equal(calls.length, 0); assert.equal(store.loadPendingReactions().length, 1);
  store.addPendingReaction({ type: "ai_comment", postId: "hers", characterId: id, fireAt: 0 });
  await once(1); assert.equal(calls.length, 1, "回她的照常"); calls.length = 0;
  const waiting = () => store.loadPendingReactions().filter(task => task.type === "npc_reaction").length;
  setAutoApiPaused(false); await once(0); assert.equal(waiting(), 0); assert.equal(calls.length, 1);
  // 路人留言引出的那則回覆也是他們自己之間的：暫停時一樣等
  for (const task of store.loadPendingReactions()) { store.removePendingReaction(task.id); store.addPendingReaction({ ...task, fireAt: 0 }); }
  const left = store.loadPendingReactions().length; calls.length = 0;
  setAutoApiPaused(true); await once(left); assert.equal(calls.length, 0); assert.equal(store.loadPendingReactions().length, left);
});
