// 他每輪都一樣幾則、每則都是工整的長句：有犯才在最新訊息旁點出來；要緊的事、設了固定則數不點。
import { newChar } from "./helpers/memory-kit";
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPaceHint } from "../../lib/chat-rhythm";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";

const LONG = "今天河堤那邊的風真的比昨天大很多，我把圍巾留在門口了", SHORT = "好啊";
const her = (content = "嗯") => ({ role: "user", content }), him = (content: string, over = {}) => ({ role: "assistant", content, ...over });
const talk = (turns: Array<Array<string | object>>, last = "晚餐吃什麼") => [...turns.flatMap(turn => [her(), ...turn.map(item => typeof item === "string" ? him(item) : item)]), her(last)] as never;

test("連三輪同樣則數才點，可以只傳一則；一輪一則、則數有變、輪數不夠不點", () => {
  const same = buildPaceHint(talk([[SHORT, SHORT, SHORT], [SHORT, SHORT, SHORT], [SHORT, SHORT, SHORT]]));
  assert.match(same, /你最近 3 輪都是 3 則：這一輪禁止又是 3 則，可以只傳一則。/); assert.doesNotMatch(same, /偏長/); assert.match(same, /另外寫明則數或字數時照那個/);
  for (const turns of [[[SHORT], [SHORT], [SHORT]], [[SHORT, SHORT], [SHORT, SHORT, SHORT], [SHORT, SHORT]], [[SHORT, SHORT, SHORT], [SHORT, SHORT, SHORT]]]) assert.equal(buildPaceHint(talk(turns)), "");
});

test("每則都長才點；夾著短的、貼圖不算長的不點", () => {
  const long = buildPaceHint(talk([[LONG], [LONG, LONG], [LONG, LONG, LONG]]));
  assert.match(long, /每一則都偏長.*這一輪讓各則長短自然錯開，口氣放輕鬆，不刻意寫長，禁止每則都寫成完整工整的句子/); assert.doesNotMatch(long, /輪都是/);
  assert.equal(buildPaceHint(talk([[LONG, SHORT], [SHORT], [LONG, SHORT, SHORT]])), "");
  assert.equal(buildPaceHint(talk([["[表情包:貓]"], [SHORT, "[表情包:貓]"], [SHORT]])), "");
});

test("她難過、認真問、寫很長時不點；設成固定則數只留長短那點", () => {
  const turns = [[LONG, LONG], [LONG, LONG], [LONG, LONG]];
  for (const last of ["我好難過", "你認真跟我說", "為什麼會這樣", "字".repeat(60)]) assert.equal(buildPaceHint(talk(turns, last)), "", last);
  const fixed = buildPaceHint(talk(turns), { fixedCount: true }); assert.doesNotMatch(fixed, /輪都是/); assert.match(fixed, /偏長/);
});

test("語音條、照片、卡片的那一輪不拿來比；收回的不算；群聊各算各的", () => {
  const voice = { role: "assistant", content: LONG, mediaType: "voice" };
  assert.equal(buildPaceHint(talk([[SHORT, SHORT], [SHORT, SHORT], [SHORT, voice]])), "");
  assert.equal(buildPaceHint(talk([[SHORT, SHORT], [SHORT, SHORT], [SHORT, him(SHORT, { isRetracted: true })]])), "");
  const a = (text: string) => him(text, { senderCharacterId: "a" }), b = (text: string) => him(text, { senderCharacterId: "b" });
  const group = talk([[a(SHORT), a(SHORT), b(SHORT)], [a(SHORT), b(SHORT), b(SHORT), a(SHORT)], [a(SHORT), a(SHORT), b(SHORT)]]);
  assert.match(buildPaceHint(group, { speaker: "a", who: "周遠" }), /^周遠最近 3 輪都是 2 則/); assert.equal(buildPaceHint(group, { speaker: "b", who: "林澄" }), "");
});

test("真的送出：私聊線上帶一次；線下、通話不帶；設成固定則數不帶第一點", async () => {
  const { sid } = newChar({ name: "周遠" }); let at = Date.now() - 3_600_000;
  for (const item of talk([[SHORT, SHORT, SHORT], [SHORT, SHORT, SHORT], [SHORT, SHORT, SHORT]]) as Array<{ role: string; content: string }>) pushChatMessage({ sessionId: sid, ...item, createdAt: new Date(at += 1000).toISOString() } as never);
  const text = async (appTags: string[]) => (await buildChatPromptMessages(loadChatSessions().find(item => item.id === sid)!, loadChatMessages(sid), { appTags } as never)).llmMessages.map(item => String(item.content)).join("\n");
  assert.equal((await text(["chat", "text"])).split("你最近 3 輪都是 3 則").length, 2);
  for (const tags of [["chat", "offline"], ["chat", "voice"]]) assert.ok(!(await text(tags)).includes("你最近 3 輪都是"), tags.join());
  saveChatSessions(loadChatSessions().map(item => item.id === sid ? { ...item, replyCount: { limited: true, min: 3, max: 3 } } : item));
  assert.ok(!(await text(["chat", "text"])).includes("你最近 3 輪都是"));
});

test("每則都差不多長：點出來換長短；有長有短、本來就幾個字的不提醒", () => {
  const turn = (...sizes: number[]) => [{ role: "user", content: "嗯" }, ...sizes.map(size => ({ role: "assistant", content: "話".repeat(size) }))];
  const hint = (...turns: number[][]) => buildPaceHint([...turns.flatMap(sizes => turn(...sizes)), { role: "user", content: "好" }] as never);
  assert.match(hint([9, 10], [10], [9, 8, 10]), /差不多長/);
  assert.equal(hint([3, 14], [8], [2, 10, 5]), "");
  assert.equal(hint([3, 4], [2], [3, 4, 2]), "");
  assert.match(hint([20, 21], [22], [20, 21, 19]), /偏長/); assert.doesNotMatch(hint([20, 21], [22], [20, 21, 19]), /差不多長/);
});
