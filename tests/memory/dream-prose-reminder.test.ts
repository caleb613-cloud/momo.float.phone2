import "./helpers/env";
import { LONG_TURN_LINES } from "../../lib/writing-habits";
import test from "node:test";
import assert from "node:assert/strict";
import { TONE_RULE } from "../../lib/tone-rule-text";
import { buildDreamStoryMessages, dreamProseReminder, newDreamStory, type DreamStory, type DreamStoryAction, type DreamStoryTurn } from "../../lib/dream-story";

const ctx = { name: "角色甲", userName: "使用者乙", realWorld: "" };
const turn = (role: DreamStoryTurn["role"], extra: Partial<DreamStoryTurn> = {}): DreamStoryTurn => ({ role, text: "一段夢。", at: 1, ...extra });
const last = (turns: DreamStoryTurn[], action: DreamStoryAction) => {
  const story: DreamStory = { ...newDreamStory("c", "主題"), turns };
  const messages = buildDreamStoryMessages(ctx, story, action);
  assert.equal(messages[messages.length - 1].role, "user");
  assert.equal(messages.filter(m => m.content.includes("文筆提醒")).length, 1, "只在最後一則出現一次");
  return messages[messages.length - 1].content;
};

test("寫一場夢：開場、她寫一步、繼續、接著寫，最後都帶文筆提醒", () => {
  for (const [turns, action] of [
    [[], { kind: "start" }],
    [[turn("char")], { kind: "user", text: "我走過去" }],
    [[turn("char")], { kind: "continue" }],
    [[turn("char", { cut: "length" })], { kind: "resume" }],
  ] as Array<[DreamStoryTurn[], DreamStoryAction]>) {
    const text = last(turns, action);
    assert.match(text, /（文筆提醒，每一段都照做：[\s\S]*先否定再翻轉的句子[\s\S]*以世界設定為準。）\n/); assert.ok(text.includes(`為準。）\n${TONE_RULE}\n（最後，這一段照做：`), action.kind);
    assert.match(text, /使用者乙說停或明顯抗拒時就停下來/);
    assert.match(text, /以世界設定為準/);
  }
});

test("醒來那段：只留文筆，不提夢裡進行中的事；醒來寫到一半接著寫也一樣", () => {
  for (const text of [last([turn("char")], { kind: "wake" }), last([turn("char"), turn("wake", { cut: "length" })], { kind: "resume" })]) {
    assert.match(text, /文筆提醒/);
    assert.doesNotMatch(text, /不反覆徵詢/);
  }
});

test("提醒本身：通用、簡短、不放可以照抄的例句，自己也不用破折號", () => {
  const names = { char: "角色甲", user: "使用者乙" }, text = dreamProseReminder(names, false, true);
  assert.ok(text.split("\n").length <= 6);
  // 「不是……而是……」那串禁止整條留在最後（Amber 2026-12-31 要補回來的），其他的照樣要短
  const bans = LONG_TURN_LINES[2].slice("- 一律禁止：".length, LONG_TURN_LINES[2].indexOf("。角色固定"));
  assert.ok(text.includes(bans)); assert.ok(text.replace(bans, "").length < 300, String(text.length));
  assert.doesNotMatch(text.replace(bans, "").replace("【內建文風】", "").replace("「個性如此」", ""), /[「『—]/);
  // 內建文風關掉、改過的：那邊寫的收不到，整條禁止照列
  const off = dreamProseReminder(names);
  assert.match(off, /不是……而是……[\s\S]*段尾點題或昇華[\s\S]*同一層意思換句話講[\s\S]*小說套話和 AI 腔[\s\S]*破折號製造停頓/);
  assert.doesNotMatch(text + off, /夏以晝|——/);
});
