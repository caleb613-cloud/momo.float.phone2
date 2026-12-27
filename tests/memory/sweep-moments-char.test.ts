import "./helpers/env";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { hasSavedBackgroundItems, loadBackgroundItems, saveBackgroundItems } from "../../lib/character-storage";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

describe("朋友圈、角色逐頁檢查", () => {
  test("照片牆的道具丟光後不會再長回來", () => {
    assert.equal(hasSavedBackgroundItems(), false);
    saveBackgroundItems([]);
    assert.deepEqual(loadBackgroundItems(), []);
    assert.equal(hasSavedBackgroundItems(), true);
  });

  test("朋友圈的生圖失敗視窗直接掛在 body，body > .moments-modal 才對得到", () => {
    assert.match(read("styles/moments-art.css"), /body > \.moments-modal/);
    assert.match(read("components/chat/generated-image-error-dialog.tsx"), /className \? createPortal\(dialog, document\.body\)/);
  });

  test("刪除留言的確認視窗不放在會退淡的貼文裡", () => {
    assert.match(read("components/chat/moment-post-card.tsx"), /deleteCommentTarget && createPortal\(/);
  });

  test("照片牆的標題不擋住右邊第三顆按鈕", () => {
    assert.match(read("styles/character.css"), /\.char-board > \.page-header \.page-title \{ pointer-events: none/);
  });
});
