import test from "node:test";
import assert from "node:assert/strict";
import { applyTaggedFieldKeyAliases as key, dropCutTrailingLabel, normalizeCheckPhoneHeadings } from "../../lib/checkphone-text-compat";
import { unwrapCodeFence } from "../../lib/companion-line";

test("查手機標籤：台灣常見寫法和模板寫法讀到同一個欄位", () => {
  for (const [a, b] of [["發送者", "傳送者"], ["訊息1發送方", "訊息1傳送方"], ["帳戶", "賬戶"], ["用戶名", "使用者名稱"], ["用戶名稱", "使用者名稱"], ["評論1用戶名", "評論1使用者名稱"], ["貼文標題", "帖子標題"]]) {
    assert.equal(key(a), key(b), a);
  }
  assert.equal(key("使用者名稱"), "使用者名稱");
  assert.equal(key("帳號"), "帳號");
});

test("查手機標題行：#貼文、#帳戶1 認得，正文裡的字不動", () => {
  assert.equal(normalizeCheckPhoneHeadings("#貼文\n##貼文1\n#帳戶2\n#回覆貼文1"), "#帖子\n##帖子1\n#賬戶2\n#回覆帖子1");
  const body = "[正文]看了一篇貼文\n我的帳戶1\n#貼文分享 真好";
  assert.equal(normalizeCheckPhoneHeadings(body), body);
});

test("查手機截斷：最後半個標籤不黏進上一個欄位，完整的內容不動", () => {
  const head = "#補充會話1\n[名稱]小滿\n[訊息1正文]醒著嗎";
  for (const tail of ["\n[", "\n[訊息2方", "\n\n#", "\n\n#補充會", "\n```"]) assert.equal(dropCutTrailingLabel(head + tail), head, tail);
  for (const whole of [head, head + "\n#日常", head + "\n[圖片]", head + "\n[訊息2方向]", "[半"]) assert.equal(dropCutTrailingLabel(whole), whole);
});

test("專注、背單字短句：包在程式碼框裡也只留那句話", () => {
  for (const raw of ["```\n去喝口水。\n```", "```text\n去喝口水。\n```", "好的：\n```\n去喝口水。\n```\n以上", "```\n去喝口水。", "去喝口水。", "```去喝口水。```"]) assert.equal(unwrapCodeFence(raw), "去喝口水。", raw);
  assert.equal(unwrapCodeFence("```"), "");
});
