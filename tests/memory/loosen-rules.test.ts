// 放寬的幾條：帶新內容的反問、調侃可以；補償、記住了、乖乖的不再禁；前文用過的清單很短、每一項都完整
import { PRIVATE_TURN_LINES } from "../../lib/private-talk";
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { adaptChatOutputRules, CHAT_RESPOND_RULE, PRIVATE_RESPOND_RULE, PREV3_CHAT_RESPOND_RULE } from "../../lib/chat-alive";
import { PROSE_DEFAULTS } from "../../lib/house-prose";
import { PLAIN_TALK_RULE } from "../../lib/plain-talk";
import { collectUsedPhrases, usedPhrasesNote, USED_PHRASES_MAX_CHARS } from "../../lib/story-continuity";
import { CALL_TURN_LINES, CHAT_TALK_RULES } from "../../lib/writing-habits";

test("不重講對方的話：三處意思一樣；存著上一版出廠原文的換新，自己改過的不動", () => {
  for (const text of [CHAT_TALK_RULES, CALL_TURN_LINES[2], CHAT_RESPOND_RULE]) { assert.match(text, /照抄/); assert.match(text, /換句話重講/); assert.match(text, /原句加個?問號丟回去/); assert.match(text, /帶新內容的反問、調侃[^\n]*可以/); }
  // 私聊只講一次，在每輪那段
  assert.match(PRIVATE_TURN_LINES.join("\n"), /照抄對方的話、把對方說過做過的事換句話重講、原句加個問號丟回去（帶新內容的反問、調侃、看法可以/);
  assert.equal(adaptChatOutputRules("chat_output_format", PREV3_CHAT_RESPOND_RULE, false), PRIVATE_RESPOND_RULE);
  assert.equal(adaptChatOutputRules("chat_output_format", `${PREV3_CHAT_RESPOND_RULE}我加的`, false), `${PREV3_CHAT_RESPOND_RULE}我加的`);
});

test("補償、代價、條件交換、記住了、乖乖的不再禁；算帳那些照舊", () => {
  assert.doesNotMatch([PLAIN_TALK_RULE, CHAT_TALK_RULES, ...Object.values(PROSE_DEFAULTS)].join(), /補償|代價|條件交換|記住了|乖乖的/);
  assert.match(PLAIN_TALK_RULE, /算帳、記帳、欠我的、先欠著、討回來、連本帶利/); assert.match(CHAT_TALK_RULES, /算帳、這筆帳我記下了、晚點跟你算/);
});

test("前文用過的清單：含標題不超過 150 字，最多五個，重複最多的在、每一項都完整", () => {
  const names = { char: "阿澈", user: "小滿" };
  const each = ["把額頭輕輕抵在門框邊的木頭上", "指尖沿著杯緣慢慢地繞了一整圈", "肩膀靠著冰涼的牆面不肯挪開", "眼神越過窗外的屋頂落在遠處", "掌心貼著舊木桌來回地磨了磨", "呼吸放得很慢像怕吵醒誰一般", "手腕上的紅繩被他繞了又繞的"];
  const texts = Array.from({ length: 12 }, (_, i) => each.filter((_line, k) => k === 0 || (i + k) % 3 !== 0).join("。\n") + "。他頓了頓。");
  const input = { texts, names }, note = usedPhrasesNote(input), items = note.split("\n").slice(1).flatMap(line => line.replace(/^- [^：]+：/, "").split("、"));
  assert.equal(USED_PHRASES_MAX_CHARS, 150); assert.ok(note.length <= 150, note);
  assert.ok(items.length >= 3 && items.length <= 5, note);
  const all = collectUsedPhrases(input).ranked.map(item => item.text);
  for (const item of items) assert.ok(all.includes(item), item);
  assert.match(note, /額頭/);
});
