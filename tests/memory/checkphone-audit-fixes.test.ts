import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(__dirname, "..", "..", p), "utf8");

test("查手機閱讀：書籍狀態不直接顯示存檔裡的英文代碼", () => {
  const src = read("components/checkphone/checkphone-reading-page.tsx");
  assert.ok(!src.includes("<em>{activeBook.status}</em>"));
  for (const code of ["reading", "finished", "wishlist", "paused"]) {
    assert.match(src, new RegExp(`\\b${code}: "[\\u4e00-\\u9fff]+"`), `${code} 沒有中文說法`);
  }
});

test("查手機：固定在上下的列墊了頁面底色，內容捲過去不會跟字疊在一起", () => {
  const css = read("styles/checkphone-art.css");
  assert.match(css, /--cp-page: var\(--mini-night, var\(--mini-bg\)\)/);
  const block = css.slice(css.indexOf(".cp-fullscreen-inner.cp-fullscreen-inner.cp-fullscreen-inner[data-app-open] {"));
  for (const name of ["cp-x-tabs", "cp-reddit-tabs", "cp-douban-top-tabs", "cp-phone-tabbar", "cp-overlay-page", "cp-pinned-tabs"]) {
    assert.ok(block.includes(`.${name}`), `${name} 沒有墊底色`);
  }
  assert.match(read("components/checkphone/checkphone-shopping-page.tsx"), /cp-scroll-guard cp-overlay-page/);
});
