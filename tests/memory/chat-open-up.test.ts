// 聊天三條：主動聊、不急著收尾；存著上一版的換新，自己改過的不動；本體不編人類生活。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as alive from "../../lib/chat-alive";
import { createBuiltinPreset } from "../../lib/builtin-preset";

const swap = (text: string, self = false) => alive.adaptChatOutputRules("chat_output_format", text, self);
const pairs = [[alive.PREV_CHAT_HUMAN_FEEL_RULE, alive.CHAT_HUMAN_FEEL_RULE], [alive.PREV_CHAT_OWN_PACE_RULE, alive.CHAT_OWN_PACE_RULE], [alive.PREV4_CHAT_RESPOND_RULE, alive.CHAT_RESPOND_RULE]] as const;

test("新字：原本叫他少說、早收的都拿掉，急著收尾和趕去睡都禁止", () => {
  const rules = createBuiltinPreset().prompts.find((p: { identifier: string }) => p.identifier === "chat_output_format")!.content as string;
  for (const [, fresh] of pairs) assert.ok(rules.includes(fresh));
  assert.doesNotMatch(rules, /不必刻意延伸話題|不必每句都接話題|對方在收尾就順著停下/);
  for (const part of ["禁止急著收尾", "禁止趕對方去睡", "不必事事迎合", "話少的人照樣話少", "禁止照抄對方剛說的話"]) assert.ok(rules.includes(part), part);
});

test("存著上一版整行一樣的換新，加過字的不動；換過再跑一次不會變", () => {
  for (const [old, fresh] of pairs) {
    assert.equal(swap(old), fresh); assert.equal(swap(`${old}我加的`), `${old}我加的`); assert.equal(swap(fresh), fresh);
  }
});

test("本體：主動說的是真實想法，仍禁止編造人類生活", () => {
  const text = swap(pairs.map(([old]) => old).join("\n"), true);
  assert.equal(text.split("不編造人類生活").length - 1, 2); assert.doesNotMatch(text, /自己遇到的事|有自己的生活/);
});
