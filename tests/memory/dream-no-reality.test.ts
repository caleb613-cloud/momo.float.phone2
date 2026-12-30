import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import type { DreamPlan } from "../../lib/dream-variety";
import { buildDreamStoryMessages, dreamNoBreakRule, dreamTextureLines, newDreamStory, type DreamStory, type DreamStoryAction, type DreamStoryTurn } from "../../lib/dream-story";

const names = { char: "角色甲", user: "使用者乙" };
const turn = (role: DreamStoryTurn["role"], extra: Partial<DreamStoryTurn> = {}): DreamStoryTurn => ({ role, text: "一段。", at: 1, ...extra });
const build = (aware: boolean, turns: DreamStoryTurn[], action: DreamStoryAction, realWorld = "", plan: DreamPlan = { oddness: "wild" }) => {
  const { direction: _d, shadow: _s, oddness: _o, cast: _c, ...blank } = newDreamStory("c", "", "inner", aware);
  const story: DreamStory = { ...blank, ...plan, turns };
  return buildDreamStoryMessages({ name: names.char, userName: names.user, realWorld, wakeReality: "### 你醒來的此刻" }, story, action);
};
const dreaming: Array<[DreamStoryTurn[], DreamStoryAction]> = [
  [[], { kind: "start" }], [[turn("char")], { kind: "continue" }], [[turn("char"), turn("user"), turn("char")], { kind: "user", text: "我走過去" }],
  [[turn("char", { cut: "length" })], { kind: "resume" }],
];

test("夢還在進行：除了「不說破」那條，提示詞不出現現實、醒來、虛幻、荒謬", () => {
  const plans: DreamPlan[] = [{}, { direction: "world", oddness: "plain" }, { direction: "past", oddness: "plain", cast: { kind: "friend" } }, { direction: "offkey", oddness: "one", cast: { kind: "known", name: "小晴", relation: "小晴是角色甲的同事" } }, { direction: "absurd", oddness: "wild" }];
  for (const plan of plans) for (const aware of [false, true]) for (const [turns, action] of dreaming) {
    const text = build(aware, turns, action, "", plan).map(m => m.content).join("\n").replace(dreamNoBreakRule(names), "");
    assert.doesNotMatch(text, /現實|醒來|虛幻|荒謬|反正是夢|這只是一場夢/, `${aware} ${action.kind}`);
  }
});

test("稀奇古怪的夢，質感還在：開場要有對不上的地方，兩種選項都有；之後不要每段重複", () => {
  for (const aware of [false, true]) {
    const opening = build(aware, [], { kind: "start" }).at(-1)!.content;
    assert.ok(opening.includes(dreamTextureLines({ oddness: "wild" }, true).join("\n")));
    assert.match(opening, /時間地點錯開相接/);
    assert.match(opening, /物件或空間不合常理/);
    assert.match(opening, /身體的感覺或記憶對不起來/);
    assert.match(opening, /隱約覺得哪裡怪/);
    assert.match(opening, /這場可以不合常理/);
    const later = build(aware, [turn("char")], { kind: "continue" }).at(-1)!.content;
    assert.match(later, /不要每段重提/);
    assert.match(later, /這場可以不合常理/);
  }
  const unaware = build(false, [], { kind: "start" }).map(m => m.content).join("\n");
  assert.match(unaware, /反問都算；隱約覺得哪裡怪、又說不上來的感覺可以寫/, "以為是真的時也留得住錯位感，禁止的只有猜是不是夢");
  assert.doesNotMatch(unaware, /右手|放學|中學|溫度，現在/, "說明用的例子不進提示詞");
});

test("前文寫過也不延續；背景說明標成不寫進正文；限制還在", () => {
  const messages = build(false, [turn("char")], { kind: "continue" }, "- 背景一句");
  assert.match(messages.at(-1)!.content, /不說破[\s\S]*前文寫錯過的從這一段起也停用、改回來，禁止跟著前文寫/);
  assert.match(messages[0].content, /不要寫進正文）\n- 背景一句/);
  assert.match(messages[0].content, /禁止說成使用者乙真的做過或說過/);
  assert.match(messages[messages.length - 1].content, /不說破/);
});

test("醒來那段照舊可以寫夢和現實，不帶「不說破」", () => {
  for (const messages of [build(false, [turn("char")], { kind: "wake" }), build(false, [turn("char"), turn("wake", { cut: "length" })], { kind: "resume" })]) {
    const text = messages.map(m => m.content).join("\n");
    assert.match(text, /剛做完一場夢/);
    assert.doesNotMatch(text, /不說破|夢的質感|眼前的一切正在發生/);
  }
});
