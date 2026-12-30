// iPhone 鍵盤開著時，彈窗停在鍵盤上面、收起回原位；Android 已經整框上移，不再移一次；聊天室、通話不碰
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isOverlayName, keyboardCover, visibleArea } from "../../lib/keyboard-fit";

const FULL = { top: 0, bottom: 874 };

test("鍵盤 336 高：遮罩底邊縮到鍵盤上緣；收起、只有工具列收放就不動", () => {
  assert.deepEqual(keyboardCover(FULL, visibleArea({ offsetTop: 0, height: 538 }, 0)), { top: 0, bottom: 336 });
  assert.equal(keyboardCover(FULL, visibleArea({ offsetTop: 0, height: 874 }, 0)), null);
  assert.equal(keyboardCover(FULL, visibleArea({ offsetTop: 0, height: 820 }, 0)), null);
});

test("頁面被鍵盤往上推：上面推出去的也扣掉；瀏覽器用哪一種座標回報，結果都一樣", () => {
  const viewport = { offsetTop: 340, height: 472 };
  assert.deepEqual(keyboardCover(FULL, visibleArea(viewport, 0)), { top: 340, bottom: 62 });
  assert.deepEqual(keyboardCover({ top: -340, bottom: 534 }, visibleArea(viewport, -340)), { top: 340, bottom: 62 });
});

test("已經自己縮好的（聊天室裡的視窗）不再縮", () => {
  assert.equal(keyboardCover({ top: 340, bottom: 812 }, visibleArea({ offsetTop: 340, height: 472 }, 0)), null);
});

test("認得各 App 的遮罩名字；整頁畫面、迷你手機、一起看不算", () => {
  for (const name of ["modal-overlay modal-overlay-bottom", "cs-scrim", "wt-modal", "mix-sheet-mask", "cocreate-sheet-backdrop", "rh-dialog-overlay", "game-modal"]) assert.ok(isOverlayName(name), name);
  for (const name of ["page-shell", "chat-app absolute inset-0", "story-mini-phone-overlay", "watch-overlay", "reading-app-surface absolute inset-0"]) assert.ok(!isOverlayName(name), name);
});

test("Android 不做；聊天室、通話、特調的編輯視窗維持自己的做法；只掛一次", () => {
  const hook = readFileSync("components/ui/use-keyboard-fit.ts", "utf8"), shell = readFileSync("components/desktop-shell.tsx", "utf8");
  assert.match(hook, /\/Android\/i\.test\(navigator\.userAgent\) \|\|[^\n]*return;/);
  assert.match(hook, /OWN_KEYBOARD = "\.chat-viewport, \[data-call-art\], \[data-kb-own\]"/);
  assert.match(readFileSync("components/mixology/mixology-game.tsx", "utf8"), /data-kb-own="" ref=\{editMaskRef\}/);
  assert.equal(shell.split("useKeyboardFit();").length, 2);
});
