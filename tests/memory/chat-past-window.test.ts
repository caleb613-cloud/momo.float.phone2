// 從「照片和影片」或搜尋跳到很久以前的訊息：只拿那一則前後的一段
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChatMessage } from "../../lib/chat-storage";
import { pastSlice, pastWindowAround, widenPastWindow } from "../../lib/chat-past-window";

const chat = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `m${i}`, role: "user", content: `${i}`, createdAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString() }) as ChatMessage);
const ids = (view: ReturnType<typeof pastSlice>) => view && [view.messages[0].id, view.messages.at(-1)!.id, view.messages.length];

test("五千則以前的那則：只拿前後各 30 則，那則在裡面", () => {
  const all = chat(5000), view = pastSlice(all, pastWindowAround(all, 100, 30))!;
  assert.deepEqual(ids(view), ["m70", "m130", 61]);
  assert.ok(view.messages.some(msg => msg.id === "m100"));
  assert.ok(view.hasOlder && view.hasNewer);
  assert.deepEqual(ids(pastSlice(all, pastWindowAround(all, 0, 30))), ["m0", "m30", 31]);
  assert.equal(pastSlice(all, pastWindowAround(all, 0, 30))!.hasOlder, false);
});

test("往前、往後各多看一段；到頭了就沒有", () => {
  const all = chat(200), past = pastWindowAround(all, 100, 30);
  assert.deepEqual(ids(pastSlice(all, widenPastWindow(all, past, "older", 30)!)), ["m40", "m130", 91]);
  const newer = widenPastWindow(all, past, "newer", 100)!;
  assert.deepEqual(ids(pastSlice(all, newer)), ["m70", "m199", 130]);
  assert.equal(pastSlice(all, newer)!.hasNewer, false);
  assert.equal(widenPastWindow(all, newer, "newer", 30), null);
});

test("看的時候有新訊息、頭尾那則被刪掉，還是同一段；整段刪光回 null", () => {
  const all = chat(200), past = pastWindowAround(all, 100, 30);
  assert.deepEqual(ids(pastSlice(chat(260), past)), ["m70", "m130", 61]);
  assert.deepEqual(ids(pastSlice(all.filter(msg => msg.id !== "m70" && msg.id !== "m130"), past)), ["m71", "m129", 59]);
  const cut = pastSlice(all.slice(0, 101), past)!;
  assert.deepEqual([ids(cut), cut.hasNewer], [["m70", "m100", 31], false]);
  assert.equal(pastSlice(all.filter((_, i) => i < 70 || i > 130), past), null);
  assert.equal(pastSlice([], past), null);
});
