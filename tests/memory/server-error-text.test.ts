import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { CLOUD_NOT_SET_TEXT, serverErrorText } from "../../lib/server-error-text";

test("伺服器代碼翻成中文，中文說明照原樣", () => {
  assert.equal(serverErrorText("missing_supabase_env", 503), CLOUD_NOT_SET_TEXT);
  assert.equal(serverErrorText('{"error":"weixin_poll_paused"}', 503), "微信收訊息目前暫停中");
  assert.equal(serverErrorText("暗影信用點不足。", 400), "暗影信用點不足。");
  assert.equal(serverErrorText('{"error":"還沒建表"}', 500), "還沒建表");
});

test("認不得的代碼依狀態說明，代碼縮短留在後面；網頁內容不貼出來", () => {
  assert.equal(serverErrorText("constructor", 500), "伺服器暫時出錯，等一下再試（500：constructor）");
  assert.equal(serverErrorText("<html><body>Bad Gateway</body></html>", 502), "伺服器暫時出錯，等一下再試（502）");
  assert.equal(serverErrorText(undefined, 404), "找不到這項內容，可能已經被刪掉（404）");
  assert.equal(serverErrorText(""), "這次沒有成功，再試一次");
  assert.ok(serverErrorText("x".repeat(500), 500).length < 120);
});

test("畫面讀到的共享功能錯誤代碼都有中文", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
  // 只會在前端送錯內容時出現的代碼，由狀態說明帶過
  const internal = /^(missing_(app_id|theater_id|game_id|note_id|comment_id|target|type|payload)|unknown_\w+|unsupported_target)$/;
  const missing: string[] = [];
  for (const area of ["app-market", "black-market", "game-hall", "notewall", "mixology"]) {
    for (const file of files(join("app/api", area))) {
      for (const [, code] of readFileSync(file, "utf8").matchAll(/(?:error: |new Error\()"([a-z]+(?:_[a-z]+)+)"/g)) {
        if (!internal.test(code) && serverErrorText(code).includes(code)) missing.push(code);
      }
    }
  }
  assert.deepEqual(missing, []);
});
