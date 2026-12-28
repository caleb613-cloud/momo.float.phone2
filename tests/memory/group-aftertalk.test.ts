// 群聊告一段落，群裡某個角色私下來找：要不要傳在本機判斷，要傳才用 1 次；失敗不重送、兩個分頁不重複、別人的私聊和收回的都不外洩
import { setClock } from "./helpers/clock";
import { newChar } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { setAutoApiPaused } from "../../lib/auto-api-pause";
import { listAutoApiFeatures } from "../../lib/auto-api";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { addChatContact, deleteChatMessage, loadChatMessages, loadChatSessions, pushChatMessage, retractChatMessage, saveChatSessions, setActiveChatSessionId } from "../../lib/chat-storage";
import { createBackupBlob, importBackupBlob } from "../../lib/data-management/backup";
import { BACKUP_EXCLUDED_KV_KEYS, DATA_MODULES } from "../../lib/data-management/modules";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { runGroupAftertalk } from "../../lib/follow-up-service";
import { AFTERTALK_RULES, GROUP_AFTERTALK_KEY, aftertalkUses, buildAftertalkPrompt, getAftertalkCap, isAftertalkOn, markAftertalkUsed, planAftertalk, setAftertalkCap, setAftertalkOn } from "../../lib/group-aftertalk";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";
import { savePushQuietHours } from "../../lib/push-client";

const SHARED = "float_group_aftertalk_used_v1", MIN = 60_000;
// 中午：不會碰到跨日，也不在睡覺時間
const NOW = (() => { const d = new Date(); d.setHours(12, 30, 0, 0); return d.getTime(); })();
setClock(NOW);
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * MIN).toISOString();

type Answer = { content?: string; reasoning_content?: string } | { status: number };
const sent: string[] = [];
let answer: () => Answer | Promise<Answer> = () => ({ content: "剛才那個我忍了。" });
(globalThis as { fetch: unknown }).fetch = async (_url: string, init: { body: string }) => {
  sent.push(JSON.stringify(JSON.parse(init.body).messages));
  const got = await answer();
  if ("status" in got) return new Response("err", { status: got.status });
  return new Response(JSON.stringify({ choices: [{ message: { content: "", ...got }, finish_reason: "stop" }] }), { status: 200 });
};

let g = 0;
/** 兩個人的群：聊了 14 則，15 分鐘前停的 */
function scene({ endedAgo = 15, lines = 14 } = {}) {
  const a = newChar({ name: "阿澈" }), b = `y${++g}`, bs = `ys${g}`, gid = `g${g}`;
  const first = loadCharacters().find(c => c.id === a.id)!;
  saveCharacters([first, { ...first, id: b, name: "小北" }]);
  saveChatSessions([
    ...loadChatSessions(),
    { id: bs, contactId: b, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" } as never,
    { id: gid, contactId: gid, isGroup: true, groupName: "週末吃飯團", participantIds: [a.id, b], unreadCount: 0, isPinned: false, updatedAt: "" } as never,
  ]);
  addChatContact(a.id); addChatContact(b);
  pushChatMessage({ sessionId: a.sid, role: "user", content: "明天帶傘", createdAt: at(300) } as never);
  pushChatMessage({ sessionId: a.sid, role: "assistant", content: "好", createdAt: at(299) } as never);
  pushChatMessage({ sessionId: bs, role: "user", content: "只跟你說的秘密餐廳", createdAt: at(300) } as never);
  pushChatMessage({ sessionId: bs, role: "assistant", content: "我不會說出去", createdAt: at(299) } as never);
  for (let i = 0; i < lines; i += 1) {
    const who = i % 3;
    pushChatMessage({ sessionId: gid, createdAt: at(endedAgo + lines - 1 - i), ...(who === 0 ? { role: "user", content: `群裡第${i}句` } : { role: "assistant", content: `群裡第${i}句`, senderCharacterId: who === 1 ? a.id : b, senderName: who === 1 ? "阿澈" : "小北" }) } as never);
  }
  return { a: a.id, as: a.sid, b, bs, gid };
}
const said = (sid: string) => loadChatMessages(sid).filter(m => m.role === "assistant" && m.content.trim() && Date.parse(m.createdAt) > NOW - 200 * MIN && m.content !== "好");

/** 把剛傳的那則拿掉，不然下一次是被「剛私聊過」擋下來，測不到真正要測的 */
const forget = (sid: string) => { for (const m of loadChatMessages(sid)) if (Date.parse(m.createdAt) > NOW - 200 * MIN || m.role === "system") deleteChatMessage(m.id); };

beforeEach(() => {
  kvSet(GROUP_AFTERTALK_KEY, "{}"); window.localStorage.removeItem(SHARED); savePushQuietHours("");
  setAutoApiPaused(false); setActiveChatSessionId(null); sent.length = 0; answer = () => ({ content: "剛才那個我忍了。" });
});

test("預設關：什麼都不送；只有開著的那個人會來，只用 1 次", async () => {
  const s = scene();
  assert.equal(isAftertalkOn(s.a), false);
  assert.equal(await runGroupAftertalk(NOW), false); assert.equal(sent.length, 0);
  setAftertalkOn(s.a, true);
  assert.equal(await runGroupAftertalk(NOW), true);
  assert.equal(sent.length, 1); assert.equal(said(s.as).length, 1); assert.equal(said(s.bs).length, 0);
  // 同一個群今天傳過了：再看幾次都不送
  setAftertalkOn(s.b, true); forget(s.as);
  assert.equal(await runGroupAftertalk(NOW + 2 * MIN), false); assert.equal(sent.length, 1);
});

test("全部暫停時不送，恢復照原本的", async () => {
  const s = scene(); setAftertalkOn(s.a, true);
  setAutoApiPaused(true); await runGroupAftertalk(NOW); assert.equal(sent.length, 0); assert.equal(isAftertalkOn(s.a), true);
  setAutoApiPaused(false); await runGroupAftertalk(NOW); assert.equal(sent.length, 1);
});

test("一天的上限：用滿就不送；調高才會再有", async () => {
  const s = scene(); setAftertalkOn(s.a, true);
  assert.equal(getAftertalkCap(), 2);
  markAftertalkUsed({ groupId: "別的群1", characterId: s.a, at: NOW - 60 * MIN });
  markAftertalkUsed({ groupId: "別的群2", characterId: s.a, at: NOW - 50 * MIN });
  await runGroupAftertalk(NOW); assert.equal(sent.length, 0);
  setAftertalkCap(99); assert.equal(getAftertalkCap(), 2, "超過範圍的不收");
  setAftertalkCap(3); await runGroupAftertalk(NOW); assert.equal(sent.length, 1);
});

test("不值得就不送：太短、還在聊、停太久、她沒說話、他沒參與、圍觀群", () => {
  const on = (over: Parameters<typeof scene>[0]) => { const s = scene(over); setAftertalkOn(s.a, true); return s; };
  on({ lines: 9 }); assert.equal(planAftertalk(NOW), null);
  on({ endedAgo: 3 }); assert.equal(planAftertalk(NOW), null);
  on({ endedAgo: 400 }); assert.equal(planAftertalk(NOW), null);
  const quiet = on({}); for (const m of loadChatMessages(quiet.gid)) if (m.role === "user") retractChatMessage(m.id);
  assert.equal(planAftertalk(NOW), null);
  const absent = on({}); for (const m of loadChatMessages(absent.gid)) if (m.senderCharacterId === absent.a) retractChatMessage(m.id);
  assert.equal(planAftertalk(NOW), null);
  const watch = on({}); saveChatSessions(loadChatSessions().map(x => x.id === watch.gid ? { ...x, isSpectator: true } : x));
  assert.equal(planAftertalk(NOW), null);
  const good = on({}); assert.equal(planAftertalk(NOW)?.characterId, good.a);
});

test("她正在跟他私聊、開著他的聊天室、勿擾時段：不送", () => {
  const s = scene(); setAftertalkOn(s.a, true); assert.ok(planAftertalk(NOW));
  setActiveChatSessionId(s.as); assert.equal(planAftertalk(NOW), null); setActiveChatSessionId(null);
  savePushQuietHours("12:00-13:00"); assert.equal(planAftertalk(NOW), null); savePushQuietHours("");
  pushChatMessage({ sessionId: s.as, role: "assistant", content: "在呀", createdAt: at(5) } as never);
  assert.equal(planAftertalk(NOW), null, "剛剛還在私聊");
  assert.ok(planAftertalk(NOW + 40 * MIN));
  pushChatMessage({ sessionId: s.as, role: "user", content: "在嗎", createdAt: at(4) } as never);
  assert.equal(planAftertalk(NOW + 40 * MIN), null, "她的話還沒回");
});

test("他在睡覺、在忙：不送", async () => {
  const { formatIsoDate, getWeekStartIso } = await import("../../lib/calendar-utils"), { saveCalendarWeekPlan } = await import("../../lib/calendar-storage");
  for (const availability of ["busy", "sleep", "free"] as const) {
    const s = scene(); setAftertalkOn(s.a, true); const day = new Date(NOW);
    saveCalendarWeekPlan({ id: `p${s.a}`, ownerType: "character", ownerId: s.a, weekStart: getWeekStartIso(day), updatedAt: "", items: [{ id: "i", date: formatIsoDate(day), weekday: "", startTime: "12:00", endTime: "14:00", title: availability, location: "", emoji: "", colorKey: "blue", source: "generated", availability, detail: "", createdAt: "", updatedAt: "" }] } as never);
    assert.equal(Boolean(planAftertalk(NOW)), availability === "free", availability);
  }
});

test("送出去的內容：有群裡的話和他自己的私聊；沒有別人的私聊、別人的內心、收回的話", async () => {
  const s = scene(); setAftertalkOn(s.a, true);
  pushChatMessage({ sessionId: s.gid, role: "assistant", senderCharacterId: s.b, senderName: "小北", content: "我先走[內心]其實不想走[/內心]", innerMonologue: "其實不想走", createdAt: at(14) } as never);
  const gone = pushChatMessage({ sessionId: s.gid, role: "user", content: "這句我不該說", createdAt: at(13) } as never);
  pushChatMessage({ sessionId: s.gid, role: "assistant", senderCharacterId: s.b, senderName: "小北", content: "嗯", mediaType: "quote", mediaData: { quoteMessageId: gone.id, quoteRole: "user", quotePreview: "這句我不該說" }, createdAt: at(12) } as never);
  retractChatMessage(gone.id);
  const mine = pushChatMessage({ sessionId: s.as, role: "user", content: "私下收回的那句", createdAt: at(298) } as never);
  retractChatMessage(mine.id);
  pushChatMessage({ sessionId: s.as, role: "assistant", content: "早點睡", createdAt: at(297) } as never);
  assert.equal(await runGroupAftertalk(NOW), true);
  const prompt = sent[0];
  for (const text of ["群裡第13句", "我先走", "明天帶傘", "週末吃飯團", AFTERTALK_RULES[0]]) assert.ok(prompt.includes(text), text);
  for (const text of ["只跟你說的秘密餐廳", "我不會說出去", "其實不想走", "這句我不該說", "私下收回的那句"]) assert.ok(!prompt.includes(text), text);
});

test("中途才進群、已經離開的人，不會拿沒看到的來說", () => {
  const s = scene(); setAftertalkOn(s.a, true);
  pushChatMessage({ sessionId: s.gid, role: "system", content: "小北將阿澈移出群聊", mediaType: "group_admin_notice", mediaData: { adminAction: "kick", adminActorName: "小北", adminTargetName: "阿澈" }, createdAt: at(12) } as never);
  saveChatSessions(loadChatSessions().map(x => x.id === s.gid ? { ...x, participantIds: [s.b] } : x));
  assert.equal(planAftertalk(NOW), null);
});

test("失敗算用過，不重送；空白時不把思考當成他的話", async () => {
  const s = scene(); setAftertalkOn(s.a, true);
  answer = () => ({ status: 500 });
  assert.equal(await runGroupAftertalk(NOW), false); assert.equal(sent.length, 1);
  forget(s.as);
  assert.equal(await runGroupAftertalk(NOW + MIN), false); assert.equal(sent.length, 1);
  assert.equal(aftertalkUses().length, 1); assert.equal(said(s.as).length, 0);

  const t = scene(); setAftertalkOn(t.a, true);
  answer = () => ({ content: "", reasoning_content: "使用者想聽我吐槽" });
  await runGroupAftertalk(NOW); assert.equal(sent.length, 2);
  assert.ok(!loadChatMessages(t.as).some(m => m.role === "assistant" && m.content.includes("使用者想聽我吐槽")));
  assert.equal(said(t.as).length, 0);
});

test("等的時候她先來私聊：這則就不傳", async () => {
  const s = scene(); setAftertalkOn(s.a, true);
  answer = () => { pushChatMessage({ sessionId: s.as, role: "user", content: "你在嗎" } as never); return { content: "剛才那個我忍了。" }; };
  assert.equal(await runGroupAftertalk(NOW), false); assert.equal(said(s.as).length, 0);
});

test("兩個分頁：另一邊拿著鎖就不送；另一邊傳過了，這邊的存檔沒看到也不送", async () => {
  const s = scene(); setAftertalkOn(s.a, true);
  const old = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: true, locks: { request: async (_n: string, _o: unknown, run: (lock: unknown) => unknown) => run(null) } } });
  try { assert.equal(await runGroupAftertalk(NOW), false); } finally { if (old) Object.defineProperty(globalThis, "navigator", old); }
  assert.equal(sent.length, 0); assert.equal(aftertalkUses().length, 0, "沒送出不算用過");

  const before = kvGet(GROUP_AFTERTALK_KEY)!;
  await runGroupAftertalk(NOW); assert.equal(sent.length, 1);
  forget(s.as); kvSet(GROUP_AFTERTALK_KEY, before); // 另一個分頁自己的那份還是舊的
  await runGroupAftertalk(NOW + MIN); assert.equal(sent.length, 1);
});

test("設定頁那一項：開關、上限、最近用了幾次；備份帶得到，存壞了當沒設過", async () => {
  const s = scene(), item = () => listAutoApiFeatures().find(f => f.id === "aftertalk")!;
  assert.equal(item().on, false); assert.match(item().cost, /最近 7 天用了 0 次/);
  item().setPerson!(s.a, 1); item().number!.set(4);
  markAftertalkUsed({ groupId: "g", characterId: s.a, at: Date.now() - 1000 });
  assert.equal(item().on, true); assert.match(item().cost, /一天最多 4 次.*用了 1 次/);
  assert.ok(DATA_MODULES.some(m => m.sources.some(x => x.type === "kv" && x.keys?.includes(GROUP_AFTERTALK_KEY))));
  assert.ok(!BACKUP_EXCLUDED_KV_KEYS.includes(GROUP_AFTERTALK_KEY));
  const saved = kvGet(GROUP_AFTERTALK_KEY)!;
  kvSet(GROUP_AFTERTALK_KEY, "[壞"); assert.equal(isAftertalkOn(s.a), false); assert.equal(getAftertalkCap(), 2);
  kvSet(GROUP_AFTERTALK_KEY, JSON.stringify({ on: "x", used: [null, 3], cap: "7" })); assert.equal(planAftertalk(NOW), null);
  kvSet(GROUP_AFTERTALK_KEY, saved); assert.equal(isAftertalkOn(s.a), true); assert.equal(getAftertalkCap(), 4); assert.equal(aftertalkUses().length, 1);
});

test("備份再還原：開著的人、上限、用過的都回來", async () => {
  (globalThis as { FileReader?: unknown }).FileReader ??= class {
    onload: ((event: { target: { result: ArrayBuffer } }) => void) | null = null;
    readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then(result => this.onload?.({ target: { result } })); }
  };
  (window as { location?: unknown }).location ??= { origin: "http://test" };
  const s = scene(); setAftertalkOn(s.a, true); setAftertalkCap(5); markAftertalkUsed({ groupId: "g", characterId: s.a, at: NOW });
  const { blob } = await createBackupBlob(["chat"]);
  kvRemove(GROUP_AFTERTALK_KEY); window.localStorage.removeItem(SHARED); assert.equal(isAftertalkOn(s.a), false);
  await importBackupBlob(blob, ["chat"], { overwrite: true });
  assert.equal(isAftertalkOn(s.a), true); assert.equal(getAftertalkCap(), 5); assert.equal(aftertalkUses().length, 1);
});

test("提示詞只有規則：沒有可以照抄的例句", () => {
  const text = buildAftertalkPrompt({ groupName: "群", userName: "小滿", lines: [] });
  assert.ok(!/例如|比如|像是「|例：/.test(text));
  assert.deepEqual(text.match(/「[^」]*」/g), ["「群」"]);
});

test("這一輪不叫他從上次私聊沒下文的事開口；一般主動訊息照舊", async () => {
  const s = scene(), session = loadChatSessions().find(item => item.id === s.as)!;
  const ago = (hours: number) => new Date(Date.now() - hours * 60 * MIN).toISOString();
  const history = [{ id: "u", sessionId: s.as, role: "user", content: "明天帶傘", createdAt: ago(5) }, { id: "c", sessionId: s.as, role: "assistant", content: "好", createdAt: ago(4.9) }] as never;
  const text = async (options: object) => JSON.stringify((await buildChatPromptMessages(session, history, { appTags: ["chat", "text"], ...options } as never)).llmMessages);
  const line = /主動找[^。]{1,12}時可以從這裡開口/;
  assert.match(await text({ appTags: ["chat", "text", "followup"], followUpCount: 1 }), line);
  const group = await text({ appTags: ["chat", "text", "group_aftertalk"], groupAftertalk: "群裡剛聊完" });
  assert.doesNotMatch(group, line);
  assert.ok(group.includes("群裡剛聊完") && group.includes("明天帶傘"), "私聊紀錄本身還在");
});
