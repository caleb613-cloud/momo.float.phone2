// 對你的側寫自己能改：改過的欄由程式照留、清掉的不會被舊內容寫回來、舊資料和備份照讀（假 API）
import { newChar, setModel, calls } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { cognitionEntriesForPrompt, loadProfile, profileEntryId, rewriteCognition, saveProfile } from "../../lib/memory-cognition";
import { loadMemoryEntriesByType, saveMemoryEntry } from "../../lib/memory-storage";

const rewrite = async (id: string, profile: Record<string, string>) => {
  setModel(() => JSON.stringify({ user_now: [{ text: "最近在準備搬家", from: ["N1"] }], profile: Object.fromEntries(Object.entries(profile).map(([key, text]) => [key, { text, from: ["N1"] }])) }));
  assert.equal((await rewriteCognition(id, "阿澈", "- 她說這週開始打包")).success, true);
  return calls[0];
};
const sent = async (id: string) => cognitionEntriesForPrompt(await loadMemoryEntriesByType(id, "cognition")).map(e => e.content).find(t => t.startsWith("【我對你的了解】")) ?? "";
const START = { values: "在意家人", habits: "睡前會看書", changes: "開始準備三週年結婚" };

test("改過的欄整理後照留，沒改的照常更新；下一次聊天送出去的就是新的", async () => {
  const { id } = newChar();
  await saveProfile(id, START);
  const mine = "我們沒有結婚，也沒有三週年，".repeat(5).slice(0, 78);
  await saveProfile(id, { changes: mine }, { by: "changes" });
  assert.match(await sent(id), new RegExp(mine), "自己寫的整句送，不切到 60 字");
  const prompt = await rewrite(id, { values: "看重自由", habits: "睡前會看書", changes: "跟我結婚滿三週年" });
  assert.match(prompt, /changes「最近的變化」：[^\n]*（手動）/);
  const after = await loadProfile(id);
  assert.deepEqual(after.profile, { values: "看重自由", habits: "睡前會看書", changes: mine });
  assert.deepEqual(after.manual, ["changes"]);
  assert.equal(after.history.length, 2);
  assert.equal(after.history[0].profile.changes, START.changes, "看之前的樣子照常");
});

test("清空：舊內容換句話也寫不回來，新的事照樣會寫；清空後再自己寫也行", async () => {
  const { id } = newChar();
  await saveProfile(id, START);
  await saveProfile(id, {}, { by: "changes" });
  assert.equal((await loadProfile(id)).profile.changes, undefined);
  await rewrite(id, { ...START, changes: "準備三週年結婚的事" });
  assert.equal((await loadProfile(id)).profile.changes, undefined);
  await rewrite(id, { ...START, changes: "正在打包搬家，準備三週年結婚" });
  assert.equal((await loadProfile(id)).profile.changes, "正在打包搬家");
  await rewrite(id, { ...START, changes: "開始準備三週年結婚" });
  assert.equal((await loadProfile(id)).profile.changes, undefined, "過了幾次還是擋得住");
  await saveProfile(id, { changes: "換了工作" }, { by: "changes" });
  assert.deepEqual((await loadProfile(id)).manual, ["changes"]);
});

test("模型沒給那一欄也不會把改過的弄丟；舊資料沒有標記照常讀，備份帶得走", async () => {
  const { id } = newChar();
  await saveMemoryEntry({ id: profileEntryId(id), characterId: id, sourceApp: "chat", type: "cognition", content: "", importance: 0.9, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", metadata: { block: "profile", profile: START, history: [] } } as never);
  assert.deepEqual((await loadProfile(id)).manual, []);
  await saveProfile(id, { habits: "睡前聽歌" }, { by: "habits" });
  await rewrite(id, { values: "在意朋友" });
  assert.deepEqual((await loadProfile(id)).profile, { ...START, values: "在意朋友", habits: "睡前聽歌" }); // 沒給的欄照原本的（以前會整欄消失）
  const [entry] = (await loadMemoryEntriesByType(id, "cognition")).filter(e => e.metadata?.block === "profile");
  const other = newChar().id;
  await saveMemoryEntry({ ...JSON.parse(JSON.stringify(entry)), id: profileEntryId(other), characterId: other });
  assert.deepEqual((await loadProfile(other)).manual, ["habits"]);
});
