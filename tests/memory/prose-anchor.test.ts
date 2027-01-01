// 攻略本、漫卷、地圖冒險、獨家特調：最常犯的幾條文風禁令在最後面再點一次；選項禁止寫還沒發生的事。
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildStoryHabitBlock, OPTION_TIMELINE } from "../../lib/story-meet";
import { previewStrategyPrompt } from "../../lib/strategy-book";
import { PROSE_ANCHOR, proseAnchor } from "../../lib/writing-habits";

test("攻略本：短提醒在格式規則後面、緊貼台灣用語前面，只送一次；出題不送", async () => {
  const { id } = newChar();
  for (const mode of ["novel", "world"] as const) {
    const all = (await previewStrategyPrompt(id, mode)).messages.map(m => String(m.content)).join("\n\n");
    assert.equal(all.split(PROSE_ANCHOR).length, 2);
    assert.ok(all.indexOf(PROSE_ANCHOR) > all.indexOf("【他那邊】照上面的規則寫"));
    assert.ok(all.includes(`${PROSE_ANCHOR}\n\n寫的時候：禁止大陸用語`), all.slice(all.indexOf(PROSE_ANCHOR), all.indexOf(PROSE_ANCHOR) + 260));
    assert.ok(all.includes(OPTION_TIMELINE));
  }
  assert.ok(!(await previewStrategyPrompt(id, "quiz")).messages.some(m => String(m.content).includes(PROSE_ANCHOR)));
});

test("她點名的每一樣都在短提醒裡；內建文風沒送就不點", () => {
  for (const word of ["不是……而是……", "沒有……也沒有……", "他沒有猶豫", "不疾不徐", "嘴角勾起弧度", "要命", "「微微」", "形容語氣", "破折號"]) assert.ok(PROSE_ANCHOR.includes(word), word);
  assert.equal(proseAnchor(""), "");
});

test("漫卷的選項也守時間線；地圖冒險三處和獨家特調都接上", () => {
  assert.ok(buildStoryHabitBlock("vn").includes(OPTION_TIMELINE));
  assert.ok(!buildStoryHabitBlock("cocreate" as never).includes(OPTION_TIMELINE));
  assert.equal(readFileSync("lib/map-rpg-engine.ts", "utf8").split("= anchorLast([").length, 4);
  for (const file of ["lib/vn-engine.ts", "lib/mixology/engine.ts"]) assert.match(readFileSync(file, "utf8"), /proseAnchor\(/);
});
