// 記憶個性：第一次長期整理在同一次呼叫裡問；沒給或壞掉時記憶照存；手動選的優先（假模型）
import { calls, kind, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { loadMemoryEntriesByType } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { loadAssociationStyle, loadTemperament, saveAssociationStyle } from "../../lib/memory-links";

const ASK = "【順便判斷一次】";
let clock = Date.now() - 6 * 3_600_000;
const talk = (sid: string) => ["北港那班船改到週五", "藍風車還在嗎", "在，我收著", "那週五見", "好", "記得帶票"].forEach((content, i) => pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content, createdAt: new Date(clock += 60_000).toISOString() } as never));
const run = async (id: string, extra: unknown[]) => { setModel(p => kind(p) === "sum" ? JSON.stringify([{ content: "週五搭北港那班船", importance: 4 }, ...extra]) : "[]"); assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true); return calls.filter(p => kind(p) === "sum"); };
const count = async (id: string) => (await loadMemoryEntriesByType(id, "long_term")).length;

test("第一次整理就問，不多打一次；之後不再問；說明最多 40 字", async () => {
  const { id, sid } = newChar(); talk(sid);
  const sent = await run(id, [{ temperament: { style: "feeling", rumination: 0.64, reason: "人設寫他嘴上不說，心裡一直記著".repeat(5) } }]);
  assert.equal(sent.length, 1); assert.ok(sent[0].includes(ASK) && sent[0].includes("禁止編人設沒有的事"));
  const t = loadTemperament(id);
  assert.equal(t.style, "feeling"); assert.equal(t.rumination, 0.6); assert.equal(t.reason?.length, 40); assert.ok(t.inferredAt);
  assert.equal(await count(id), 1);
  talk(sid); assert.ok(!(await run(id, []))[0].includes(ASK));
});

test("模型沒給、格式壞掉、或只回了個性：整理照樣成功，下次再問", async () => {
  for (const extra of [[], [{ temperament: "感性" }], [{ temperament: { style: "亂填" } }]]) {
    const { id, sid } = newChar(); talk(sid);
    await run(id, extra); assert.equal(await count(id), 1); assert.equal(loadTemperament(id).inferredAt, undefined);
    talk(sid); assert.ok((await run(id, []))[0].includes(ASK));
  }
  const { id, sid } = newChar(); talk(sid);
  setModel(p => kind(p) === "sum" ? JSON.stringify([{ temperament: { style: "logic", rumination: 0.1 } }]) : "[]");
  assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true); assert.equal(loadTemperament(id).style, "logic"); assert.equal(loadTemperament(id).reason, undefined);
});

test("沒有人設不問；自己選過的照自己選的", async () => {
  const bare = newChar({ persona: "", personality: "" }); talk(bare.sid); assert.ok(!(await run(bare.id, []))[0].includes(ASK));
  const { id, sid } = newChar(); saveAssociationStyle(id, "image"); talk(sid);
  await run(id, [{ temperament: { style: "logic", rumination: 0.2, reason: "人設寫他做事講道理" } }]);
  assert.equal(loadAssociationStyle(id), "image"); assert.equal(loadTemperament(id).style, "logic");
  saveAssociationStyle(id, null); assert.equal(loadAssociationStyle(id), "logic");
});
