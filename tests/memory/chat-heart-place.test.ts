// 聊天室：角色泡泡旁的愛心排在時間正上方，跟時間同一格，不撐高那一列；只有愛心沒有泡泡的那種不動
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const room = readFileSync("components/chat/chat-room.tsx", "utf8");
const css = readFileSync("styles/chat.css", "utf8");

test("愛心在泡泡那一組裡、接在時間後面，點了一樣開內心", () => {
  const at = room.indexOf("chat-heart-above-time");
  assert.equal(room.split("chat-heart-above-time").length - 1, 1);
  const wrap = room.lastIndexOf("chat-msg-content-wrap flex", at), time = room.lastIndexOf("chat-msg-time-line", at);
  assert.ok(wrap < time && time < at);
  assert.match(room.slice(at - 500, at), /msg\.role !== "user" && hasFoldedPanel[\s\S]*setExpandedThinkingId/);
  assert.equal(room.split('width="18" height="18" style={{display:"block"}}><path d="M8 14s').length - 1, 1, "只有愛心的那種照原本大小");
});

test("負邊距抵掉自己的大小；跟時間同一格、左緣對齊；比時間淡，點開中才是原本的顏色", () => {
  assert.match(css, /margin: calc\(-1 \* var\(--hit\) - var\(--time-line\)\) calc\(-1 \* var\(--hit\)\) var\(--time-line\) 0/);
  assert.match(css, /chat-heart-above-time \{\s*grid-column: 2;\s*grid-row: var\(--time-row\);/);
  assert.match(css, /opacity: \.6;/);
  assert.match(css, /chat-heart-above-time\[data-active\] \{ opacity: 1; transform: none; \}/);
});

test("泡泡的字往上補一點：上下加減一樣多，只在 iPhone 的預設字型；其他照舊是 0", () => {
  const art = readFileSync("styles/chat-room-art.css", "utf8");
  assert.match(art, /padding: calc\(6\.6px - var\(--ink-up, 0px\)\) 12\.9px calc\(6\.6px \+ var\(--ink-up, 0px\)\)/);
  assert.match(art, /padding: calc\(7\.7px - var\(--ink-up, 0px\)\) 11\.4px calc\(7\.7px \+ var\(--ink-up, 0px\)\)/);
  assert.equal(art.split("--ink-up: ").length - 1, 1);
  const at = art.indexOf("--ink-up: ");
  assert.ok(art.lastIndexOf("@supports (-webkit-touch-callout: none)", at) > at - 90);
  assert.ok(art.lastIndexOf(":not([data-custom-font], [data-type-mode=\"serif\"]", at) > at - 1400);
});
