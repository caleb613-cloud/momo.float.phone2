// 聊天列表的置頂標：在時間那格裡、時間左邊，細線不填色，顏色跟時間；沒有舊的圓底
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const list = read("components/chat/chat-message-list.tsx"), chat = read("styles/chat.css"), sky = read("styles/chat-list.css");

test("釘子在時間那格裡，讀屏文字還在，頭像上不放東西", () => {
  const cell = /<span className="chat-inbox-time[^>]*>\s*\{isPinned && ([\s\S]*?)\}\s*\{formatListTime\(displayTime\)\}/.exec(list)?.[1] ?? "";
  assert.match(cell, /className="chat-inbox-pin"/); assert.match(cell, /aria-label="已置頂"/); assert.match(cell, /strokeWidth=\{1\.4\}/);
  assert.equal(list.split("chat-inbox-pin").length, 2);
});

test("樣式只有一套：沒有圓底、不填色、不寫死顏色", () => {
  assert.doesNotMatch(sky, /chat-inbox-pin/);
  const rules = [...chat.matchAll(/\.chat-inbox-pin[^{]*\{([^}]*)\}/g)].map(match => match[1]).join("\n");
  assert.ok(rules); assert.doesNotMatch(rules, /background|border|fill:\s*currentColor|#[0-9a-f]{3}|rgb|white|position:\s*absolute/i);
});

test("淺色時 --sky-paper 換成深字，--sky-solid 也要跟著換淺底，不會深色疊深色", () => {
  for (const [rule] of sky.matchAll(/[^{}]+\{[^{}]*--sky-paper:\s*var\(--mist-ink\)[^{}]*/g)) assert.match(rule, /--sky-solid:\s*var\(--mist-solid\)/);
});
