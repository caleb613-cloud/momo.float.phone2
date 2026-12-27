// 等模型的時候角色、群聊或來源訊息被刪了：結果丟掉，不寫入、不通知、不重建私聊、不自動重試（假模型）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { cleanupDeletedCharacter } from "../../lib/character-delete";
import { clearDeletedCharacterRules } from "../../lib/character-delete-links";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { createOrGetSession, deleteChatMessagesByIds, deleteChatSession, loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions, upsertImportedChatMessage } from "../../lib/chat-storage";
import { chatDb } from "../../lib/chat-db";
import { runGroupTopicBoxes } from "../../lib/group-chat-engine";
import { GROUP_TOPICS_KEY, loadGroupTopics } from "../../lib/group-topic-boxes";
import { isCharacterGone, markCharacterDeleting, unmarkCharacterDeleting } from "../../lib/gone";
import { loadMemoryConfig, loadMemoryEntriesByType, saveMemoryConfig } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { SUMMARY_BACKOFF_KEY, loadBackoff } from "../../lib/memory-backoff";
import { runDiaryEntryTimerCheck } from "../../lib/diary-entry-timer-service";
import { createDiaryEntry, loadDiaryEntries, loadDiaryEntryTimerSettings, saveDiaryEntryTimerSettings } from "../../lib/diary-entry-storage";
import { resolveDiaryTimerIds } from "../../lib/diary-entry-timer-plan";
import { loadIdleReconnectRules, upsertIdleReconnectRule } from "../../lib/idle-reconnect-storage";
import { loadMenstrualConfig, saveMenstrualConfig } from "../../lib/menstrual-storage";
import { loadBindingConfig, saveBindingConfig } from "../../lib/settings-storage";
import { deliverDueFutureLetters, letterArrivesAt, loadFutureLetters, postDueReplies, sendSlowLetter } from "../../lib/future-letters";
import { isGenerationRunning } from "../../lib/generation-runs";
import { saveScheduleText } from "../../lib/calendar-engine";
import { loadCalendarWeekPlan } from "../../lib/calendar-storage";
import { getLastSummarizedTimestamp } from "../../lib/memory-storage";
import { kvGet, kvSet } from "../../lib/kv-db";

// 測試環境沒有資料庫：刪除當作成功，看的是記憶體裡那份
for (const table of [chatDb.messages, chatDb.sessions, chatDb.contacts]) Object.assign(table, { bulkDelete: async () => undefined, delete: async () => undefined, clear: async () => undefined, bulkPut: async () => undefined, where: () => ({ equals: () => ({ delete: async () => 0 }) }) });

const DAY = 86_400_000;
/** 模型停在半路：等到送出、做完中間那件事，再放回答 */
function pause(answer: string) {
  let release: () => void = () => undefined, arrived: () => void = () => undefined;
  const asked = new Promise<void>((resolve, reject) => { arrived = resolve; setTimeout(() => reject(new Error("沒有送出請求")), 3000).unref?.(); });
  const gate = new Promise<void>(resolve => { release = resolve; });
  let first = true;
  setModel(async () => { if (first) { first = false; arrived(); await gate; } return answer; });
  return { asked, release: () => release() };
}
/** 跟畫面一樣：清掉資料，再把他從名單拿掉 */
async function remove(id: string) {
  await cleanupDeletedCharacter({ id, name: "阿澈" }, false);
  saveCharacters(loadCharacters().filter(c => c.id !== id));
}
const other = (id: string, name: string) => ({ ...createCharacter({ name, persona: "", avatar: null, tags: [] } as never), id });
const notices: string[] = [];
window.addEventListener("global-notice", event => { notices.push(String((event as CustomEvent).detail)); });

function group(count = 120) {
  const { id } = newChar();
  const [b, c] = [`${id}b`, `${id}c`], gid = `g_${id}`;
  saveCharacters([...loadCharacters(), other(b, "林澄"), other(c, "許和")] as never);
  saveMemoryConfig({ ...loadMemoryConfig(), autoSummarizeEnabled: true, memorySummaryApiConfigId: "api1", shortTermAllowedSources: undefined } as never);
  kvSet(GROUP_TOPICS_KEY, "{}");
  const session = { id: gid, contactId: `group:${gid}`, isGroup: true, groupName: "山友", participantIds: [id, b, c], unreadCount: 0, isPinned: false, updatedAt: "" } as never as ReturnType<typeof createOrGetSession>;
  saveChatSessions([...loadChatSessions(), session]);
  for (let i = 0; i < count; i += 1) pushChatMessage({ sessionId: gid, role: "user", content: `第 ${i} 句關於爬山`, createdAt: new Date(Date.now() - (count - i) * 60_000).toISOString() } as never);
  return { ids: [id, b, c], session, gid };
}
const TOPIC = '[{"title":"山林","summary":"一起去紅楓山。","tags":["紅楓山"]}]';
const maple = async (id: string) => (await loadMemoryEntriesByType(id, "long_term")).filter(entry => entry.content.includes("紅楓山")).length;

test("301 群聊整理到一半：刪群、清空訊息都不寫、不分發、不留失敗紀錄；回空白也一樣", async () => {
  for (const [name, act, answer] of [
    ["刪群", (g: ReturnType<typeof group>) => deleteChatSession(g.gid), TOPIC],
    ["刪群後回空白", (g: ReturnType<typeof group>) => deleteChatSession(g.gid), ""],
    ["清空訊息", (g: ReturnType<typeof group>) => deleteChatMessagesByIds(g.gid, loadChatMessages(g.gid).map(m => m.id)), TOPIC],
  ] as const) {
    const g = group();
    const model = pause(answer);
    const running = runGroupTopicBoxes(g.session, "小滿", { manual: true });
    await model.asked; act(g); model.release();
    assert.equal((await running).added, 0, name);
    assert.equal(JSON.parse(kvGet(GROUP_TOPICS_KEY) ?? "{}")[g.gid], undefined, name);
    for (const id of g.ids) assert.equal(await maple(id), 0, name);
    assert.equal(calls.length, 1, name);
  }
});

test("301 只刪一位：群和其他人照常收到，他不收；都還在就人人有", async () => {
  const g = group();
  let model = pause(TOPIC);
  let running = runGroupTopicBoxes(g.session, "小滿", { manual: true });
  await model.asked; await remove(g.ids[0]); model.release(); await running;
  assert.equal(loadGroupTopics(g.gid).boxes.length, 1);
  assert.deepEqual(await Promise.all(g.ids.map(maple)), [0, 1, 1]);
  const all = group(); model = pause(TOPIC); running = runGroupTopicBoxes(all.session, "小滿", { manual: true }); await model.asked; model.release(); await running;
  assert.deepEqual(await Promise.all(all.ids.map(maple)), [1, 1, 1]);
});

function chat() {
  const { id } = newChar();
  saveMemoryConfig({ ...loadMemoryConfig(), memorySummaryApiConfigId: "api1" } as never);
  const sid = createOrGetSession(id).id;
  for (let i = 0; i < 8; i += 1) pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content: i === 2 ? "約在銀葉舊站帶傘見面" : `平常聊聊第 ${i} 件小事情`, createdAt: new Date(Date.now() - (20 - i) * 60_000).toISOString() } as never);
  return { id, sid };
}
const SUMMARY = '[{"content":"約在銀葉舊站帶傘見面","importance":4},{"content":"平常聊聊第 4 件小事情","importance":3}]';

test("私聊整理到一半刪角色：不存記憶、進度不動、不留失敗紀錄", async () => {
  const { id } = chat();
  const model = pause(SUMMARY);
  const running = runSummarizationPipeline(id, "阿澈");
  await model.asked; await remove(id); model.release();
  assert.equal((await running).success, false);
  assert.equal((await loadMemoryEntriesByType(id, "long_term")).length, 0);
  assert.equal(loadBackoff(SUMMARY_BACKOFF_KEY, id)?.failures ?? 0, 0);
  assert.equal(calls.length, 1);
});

test("私聊整理到一半刪掉幾則：只丟完全來自那幾則的；整段刪光就都不存、進度不動", async () => {
  const some = chat();
  let model = pause(SUMMARY);
  let running = runSummarizationPipeline(some.id, "阿澈");
  await model.asked; deleteChatMessagesByIds(some.sid, loadChatMessages(some.sid).filter(m => m.content.includes("銀葉")).map(m => m.id)); model.release();
  assert.equal((await running).success, true);
  assert.deepEqual((await loadMemoryEntriesByType(some.id, "long_term")).map(entry => entry.content), ["平常聊聊第 4 件小事情"]);
  const all = chat();
  model = pause(SUMMARY); running = runSummarizationPipeline(all.id, "阿澈");
  await model.asked; deleteChatMessagesByIds(all.sid, loadChatMessages(all.sid).map(m => m.id)); model.release();
  assert.equal((await running).success, false);
  assert.equal((await loadMemoryEntriesByType(all.id, "long_term")).length, 0);
  assert.equal(getLastSummarizedTimestamp(all.id) ?? "", "");
});

const DIARY = '{"title":"雨天","mood":"平靜","weather":"雨","tags":[],"body":"今天下雨，書看完了。"}';
test("305 定時日記寫到一半刪角色：不寫、不通知；原本的日記留著；沒刪的照常", async () => {
  const { id } = newChar();
  createDiaryEntry({ characterId: id, characterName: "阿澈", title: "舊的", body: "以前寫的", trigger: "manual" } as never);
  const due = () => saveDiaryEntryTimerSettings({ enabled: true, intervalHours: 1, characterIds: [id], lastRunAtByCharacter: { [id]: new Date(Date.now() - DAY).toISOString() } });
  const count = () => loadDiaryEntries().filter(entry => entry.characterId === id).length;
  due(); setModel(() => DIARY); notices.length = 0;
  await runDiaryEntryTimerCheck();
  assert.equal(count(), 2); assert.equal(notices.length, 1);
  due(); notices.length = 0;
  const model = pause(DIARY);
  const running = runDiaryEntryTimerCheck();
  await model.asked; await remove(id); model.release(); await running;
  assert.equal(count(), 2, "舊的都在，沒有多一篇"); assert.deepEqual(notices, []); assert.equal(calls.length, 1);
});

test("306 回信在路上時刪角色：到點不送、不重建私聊和未讀；信箱的信留著；還在的照常收到", async () => {
  const settle = async (letterId: string) => { for (let i = 0; i < 300 && isGenerationRunning(`letter-reply:${letterId}`); i += 1) await new Promise(resolve => setTimeout(resolve, 5)); };
  for (const keep of [false, true]) {
    const { id } = newChar(); kvSet("float_future_letters_v1", "[]"); window.localStorage.removeItem("float_letter_claims_v1");
    setModel(() => "我收到了。");
    const sent = sendSlowLetter(id, "慢慢寫給你", 1); assert.ok(sent.ok);
    const at = letterArrivesAt(sent.letter).getTime();
    deliverDueFutureLetters(at + 1000); await settle(sent.letter.id);
    assert.ok(loadFutureLetters()[0].replyDraft);
    if (!keep) await remove(id);
    postDueReplies(at + 3 * DAY); deliverDueFutureLetters(at + 3 * DAY); await settle(sent.letter.id);
    assert.equal(calls.length, 1);
    assert.equal(loadFutureLetters().length, 1, "信箱的信留著");
    assert.equal(Boolean(loadFutureLetters()[0].reply), keep);
    assert.equal(loadChatSessions().filter(s => s.contactId === id).length, keep ? 1 : 0);
  }
  // 正在寫回信的時候刪掉
  const { id } = newChar(); kvSet("float_future_letters_v1", "[]"); window.localStorage.removeItem("float_letter_claims_v1");
  const sent = sendSlowLetter(id, "慢慢寫給你", 1); assert.ok(sent.ok);
  const model = pause("我收到了。");
  deliverDueFutureLetters(letterArrivesAt(sent.letter).getTime() + 1000);
  await model.asked; await remove(id); model.release(); await settle(sent.letter.id);
  assert.equal(loadFutureLetters()[0].replyDraft, undefined);
  assert.equal(loadChatSessions().filter(s => s.contactId === id).length, 0);
});

test("聊天室刪掉後：晚到的回覆、雲端帶回來的都不收；別的聊天室照收", () => {
  const { id } = newChar(); const sid = createOrGetSession(id).id;
  pushChatMessage({ sessionId: sid, role: "user", content: "在嗎" } as never);
  deleteChatSession(sid);
  const late = pushChatMessage({ sessionId: sid, role: "assistant", content: "在" } as never);
  assert.equal(upsertImportedChatMessage({ ...late, id: "cloud1" }).inserted, false);
  assert.equal(loadChatMessages(sid).length, 0);
  const again = createOrGetSession(id).id; assert.notEqual(again, sid);
  pushChatMessage({ sessionId: again, role: "user", content: "嗨" } as never); assert.equal(loadChatMessages(again).length, 1);
});

test("排到一半的行程：角色不在就不寫", () => {
  const { id } = newChar(); newChar(); // 名單換成別人，id 不在了
  assert.equal(isCharacterGone(id), true);
  assert.deepEqual(saveScheduleText(id, "2026-12-28", ["2026-12-29"], "2026-12-29 10:00-11:00 家 看書", false).items, []);
  assert.equal(loadCalendarWeekPlan("character", id, "2026-12-28"), null);
});

test("311 刪角色：冷場重連、日記名單、經期關心、專屬綁定一起清；別人的不動；最後一位被刪就停掉日記排程，不會變成全員", () => {
  const { id } = newChar(); const keep = `${id}k`;
  saveCharacters([...loadCharacters(), other(keep, "林澄")] as never);
  const rule = (characterId: string) => ({ id: `r_${characterId}`, characterId, sessionId: "s", intervalMinutes: 60, intent: "", consecutiveCount: 0, createdAt: Date.now() });
  for (const who of [id, keep]) upsertIdleReconnectRule(rule(who) as never);
  saveMenstrualConfig({ ...loadMenstrualConfig(), periodCareEnabled: true, periodCareCharacterIds: [id, keep] });
  saveBindingConfig({ ...loadBindingConfig(), characterBindings: [id, keep].map(characterId => ({ characterId, defaults: { apiConfigId: "api1" }, appOverrides: {} })) as never });
  const stamp = new Date().toISOString();
  saveDiaryEntryTimerSettings({ enabled: true, intervalHours: 24, characterIds: [id, keep], lastRunAtByCharacter: { [id]: stamp, [keep]: stamp } });
  clearDeletedCharacterRules(id);
  assert.equal(loadIdleReconnectRules().some(r => r.characterId === id), false);
  assert.equal(loadIdleReconnectRules().some(r => r.characterId === keep), true);
  assert.deepEqual(loadMenstrualConfig().periodCareCharacterIds, [keep]);
  assert.deepEqual(loadBindingConfig().characterBindings.map(b => b.characterId), [keep]);
  assert.deepEqual(loadDiaryEntryTimerSettings(), { enabled: true, intervalHours: 24, characterIds: [keep], lastRunAtByCharacter: { [keep]: stamp } });
  clearDeletedCharacterRules(keep);
  const timer = loadDiaryEntryTimerSettings();
  assert.equal(timer.enabled, false); assert.ok(timer.characterIds.length > 0, "不存空名單");
  assert.deepEqual(resolveDiaryTimerIds(timer, ["別人"]), []);
  // 本來就是「全部角色」的：少一位照舊是全部
  saveDiaryEntryTimerSettings({ enabled: true, intervalHours: 24, characterIds: [], lastRunAtByCharacter: { [id]: stamp } });
  clearDeletedCharacterRules(id); assert.equal(loadDiaryEntryTimerSettings().enabled, true);
});

test("在不在：正在刪算不在；沒刪成就照常；名單還沒讀進來不當成不在", async () => {
  const { id } = newChar();
  assert.equal(isCharacterGone(id), false);
  markCharacterDeleting(id); assert.equal(isCharacterGone(id), true);
  unmarkCharacterDeleting(id); assert.equal(isCharacterGone(id), false);
  await assert.rejects(cleanupDeletedCharacter({ id, name: "阿澈" }, false, { remove: async () => true, removeAll: async () => true, save: async () => true, load: async () => [], cleanup: async () => { throw new Error("寫不進去"); } } as never));
  assert.equal(isCharacterGone(id), false);
  const saved = loadCharacters();
  saveCharacters([]); assert.equal(isCharacterGone(id), false);
  saveCharacters(saved); await remove(id); assert.equal(loadCharacters().length, 0); assert.equal(isCharacterGone(id), true, "唯一的角色被刪也認得");
  saveCharacters(saved); await new Promise(resolve => setTimeout(resolve, 1)); assert.equal(isCharacterGone(id), false, "還原回來就在");
});
