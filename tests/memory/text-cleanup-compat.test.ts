// 畫面用字改過之後：拿來比對、讀舊內容的字，新舊兩種都要認得
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MIX_CARD_WORLD_FALLBACK, MIX_CARD_WORLD_FIELDS, buildMixCardFreeformText, parseMixCardFreeformText } from "../../lib/mixology/card-freeform";
import { CLOUD_NOT_SET_TEXT, serverErrorText } from "../../lib/server-error-text";
import { explainGenerateError } from "../../lib/generate-error";

test("特調角色卡：以前寫的「當前劇情」和新的「目前劇情」都收進同一格，送給模型的標題不變", () => {
  for (const title of ["當前劇情", "目前劇情"]) {
    const { values, unmatched } = parseMixCardFreeformText(`## 世界觀\n海港\n\n## ${title}\n雨剛停`, MIX_CARD_WORLD_FIELDS, MIX_CARD_WORLD_FALLBACK);
    assert.equal(values.plot, "雨剛停", title); assert.equal(values.extra, undefined); assert.equal(unmatched, 0);
  }
  assert.equal(buildMixCardFreeformText(MIX_CARD_WORLD_FIELDS, { plot: "雨剛停" }), "## 當前劇情\n雨剛停");
});

test("郵件還沒設定：錯誤的說法改了，兩個入口照樣認得是設定問題", () => {
  const thrown = [...readFileSync("lib/server/shortcut-email-service.ts", "utf8").matchAll(/throw new Error\("(郵件服務[^"]*)"\)/g)].map(m => m[1]);
  assert.ok(thrown.length > 0);
  for (const file of ["app/api/push/shortcut-commands/deliver-email/route.ts", "app/api/push/shortcut-email/route.ts"]) {
    const pattern = new RegExp(/\/(尚未配置[^/]*)\//.exec(readFileSync(file, "utf8"))![1]);
    for (const text of [...thrown, "郵件服務尚未配置。"]) assert.match(text, pattern, file);
  }
});

test("沒有 API、站點沒設雲端：換了說法還是走原本的說明", () => {
  for (const text of ["未找到可用的 API 配置", "未找到可用的 API 設定"]) assert.equal(explainGenerateError(text).kind, "connection", text);
  assert.equal(serverErrorText("missing_supabase_env", 503), CLOUD_NOT_SET_TEXT);
});
