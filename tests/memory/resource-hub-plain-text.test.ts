import test from "node:test";
import assert from "node:assert/strict";
import { plainRichText } from "../../components/resource-hub/rich-text";

test("純文字的地方不露出貼紙和排版標記", () => {
  assert.equal(plainRichText("[愛心]晚安語錄預設"), "晚安語錄預設");
  assert.equal(plainRichText("[紅]雨夜[/紅][粗]電台[/粗]世界書"), "雨夜電台世界書");
});

test("不是標記的方括號照原樣留著", () => {
  assert.equal(plainRichText("[v2]簡約白主題包"), "[v2]簡約白主題包");
  assert.equal(plainRichText("沒有標記"), "沒有標記");
});
