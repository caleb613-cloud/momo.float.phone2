// 生成字數：沒填時提示詞跟原本一樣，填了才換
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { dreamLengthRule, effectiveLengthLimit, LENGTH_APPS, lengthLimitRule, lengthLimitText, lengthTokenCap, saveLengthLimit } from "../../lib/length-limits";
import { buildOfflineTurnReminder } from "../../lib/chat-offline-bridge";
import { dreamStoryWritingRules } from "../../lib/dream-story";
import { letterLengthRule } from "../../lib/future-letters";
import { dreamWakeRules } from "../../lib/dream-wake";
import { cleanWakeStory } from "../../lib/dream-theatre";
import { storyRules, strategyEndingLength } from "../../lib/strategy-book";

beforeEach(() => { for (const app of LENGTH_APPS) saveLengthLimit(app.id, {}); });
const offline = () => buildOfflineTurnReminder({ charName: "角色", userName: "你", novel: true, rand: () => 0 });
const wake = () => dreamWakeRules({ char: "角色", user: "你" }, false, undefined, true).join("\n");
const strategy = () => storyRules({ character: { name: "角色" }, userName: "你" } as never, { mode: "world", world: "都市" });
const dream = () => dreamStoryWritingRules("inner", { char: "角色", user: "你" }).join("\n");

test("沒填：什麼都不加，照原本的字數", () => {
  for (const app of LENGTH_APPS) assert.equal(lengthLimitRule(app.id, "正文"), "");
  assert.match(offline(), /1000 字左右是起點/);
  assert.match(dream(), /1000 字左右為準/);
  assert.match(letterLengthRule("你", 100, 400), /100～400/);
  assert.equal(strategyEndingLength("你"), "300～500 字");
  assert.equal(lengthTokenCap("letters", 1200), 1200);
});

test("填了：換成自己的字數，原本的不再出現在最後的提醒", () => {
  saveLengthLimit("offline", { minChars: 300, maxChars: 600 });
  saveLengthLimit("dream", { maxChars: 700 });
  saveLengthLimit("letters", { minChars: 800, maxChars: 1500 });
  assert.match(offline(), /禁止少於 300 字，最多 600 字/);
  assert.doesNotMatch(offline(), /1000 字/);
  assert.doesNotMatch(dream(), /\d+ 字/, "系統那段不寫字數，最後才講");
  assert.match(dreamLengthRule("你"), /這一段最多 700 字。禁止照前文/);
  assert.match(letterLengthRule("你", 100, 400), /沒交代就禁止少於 800 字，最多 1500 字；/);
  assert.ok(lengthTokenCap("letters", 1200) > 3000);
});

test("只填一格、超出範圍、最高比最低小", () => {
  saveLengthLimit("vn", { minChars: 200 });
  assert.equal(lengthLimitText("vn"), "至少 200 字");
  saveLengthLimit("vn", { minChars: 0, maxChars: 99999 });
  assert.deepEqual(effectiveLengthLimit("vn"), { minChars: 50, maxChars: 10000 });
  saveLengthLimit("vn", { minChars: 900, maxChars: 300 });
  assert.equal(lengthLimitText("vn"), "900 字左右");
});

test("她這一輪講的長短最優先，填的數字排第二", () => {
    for (const app of ["offline", "strategy", "dream", "letters", "blackmarket"] as const) saveLengthLimit(app, { minChars: 300, maxChars: 600 });
    const text = offline();
    assert.ok(text.indexOf("長短先看你這一輪有沒有交代") >= 0 && text.indexOf("長短先看你這一輪有沒有交代") < text.indexOf("禁止少於 300 字，最多 600 字"));
    assert.match(text, /上一行沒有交代時才照這條/);
    assert.match(strategy(), /這一輪寫明要多長就照你的，沒寫明每段【劇情】禁止少於 300 字，最多 600 字，先寫足再停/);
    assert.match(strategyEndingLength("你"), /先照你最後一次回應交代的.*沒寫明就禁止少於 300 字，最多 600 字/);
    assert.match(dreamLengthRule("你"), /先看你在主題或這一步有沒有寫明.*沒有寫明，這一段禁止少於 300 字，最多 600 字/);
    assert.match(letterLengthRule("你", 100, 400), /先照你交代的，沒交代就禁止少於 300 字，最多 600 字/);
    assert.match(lengthLimitRule("blackmarket", "正文", "你"), /先看你這一輪有沒有交代/);
    assert.match(wake(), /沒有寫明就照最後那段寫的字數/);
});

test("入夢的醒來固定短短一段，不跟著填的夢境字數；寫一場夢照填的", () => {
    const peek = () => dreamWakeRules({ char: "角色", user: "你" }, false).join("\n");
    const story = `${"他坐在床邊看著窗外。".repeat(150)}`;
    const before = [peek(), cleanWakeStory(story)];
    assert.match(before[0], /只寫 200～300 字，禁止超過 300 字/);
    assert.match(wake(), /沒有寫明才是 300～500 字/);
    saveLengthLimit("dream", { minChars: 1000, maxChars: 2000 });
    assert.deepEqual([peek(), cleanWakeStory(story)], before);
    assert.doesNotMatch(wake(), /1000/);
    assert.match(dreamLengthRule("你", { wake: true }), /醒來這一段禁止少於 1000 字，最多 2000 字/);
    // 模型還是寫太長：留到完整的一句為止
    assert.ok(before[1].length <= 480 && before[1].endsWith("。"));
    assert.equal(cleanWakeStory("他坐在床邊看著窗外。".repeat(30)).length, 300, "三百字內一字不動");
});
