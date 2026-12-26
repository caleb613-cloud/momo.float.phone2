// 模型回覆多包一層程式碼框、標題加粗、被截斷：內容不能掉，也不能露出標記
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { parseShoppingCatalog } from "../../lib/shopping-engine";
import { cleanReply } from "../../lib/threads-reply-engine";

test("脆的回覆去掉外層的程式碼框、名字和引號", () => {
  assert.equal(cleanReply("```\n去睡。\n```", "阿澈"), "去睡。");
  assert.equal(cleanReply("```text\n阿澈：「去睡。」\n```", "阿澈"), "去睡。");
});

test("購物推薦：框、粗體、冒號、客套話、截斷都不影響內容", () => {
  const raw = "#推薦1\n[分類]生活家居\n[名稱]收納箱\n[店鋪]日日鋪\n[價格]NT$699\n[說明]可堆疊\n[詳情]透明掀蓋，三入。\n[圖示]📦";
  const clean = JSON.stringify(parseShoppingCatalog(raw)?.recommendations);
  assert.ok(clean?.includes("透明掀蓋"));
  for (const text of [
    "好的，以下是內容：\n```text\n" + raw + "\n```\n希望你喜歡！",
    raw.replace("#推薦1", "**#推薦1**"),
    raw.replace(/^(\[[^\]]+\])/gm, "$1："),
    raw + "\n[詳",
    raw + "\n#",
  ]) assert.equal(JSON.stringify(parseShoppingCatalog(text)?.recommendations), clean);
});
