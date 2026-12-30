// 她叫他上網查：緊貼最新訊息提醒一次；問查過沒、平常聊天、已經查了的不加。查完用聊天的口氣講。
import "./helpers/memory-kit";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { asksToLookUp, lookupLine } from "../../lib/asked-lookup";
import { WEB_TALK_NOTE } from "../../lib/tool-executor";
import { AI_SELF_TURN_LINES, CALL_TURN_LINES, CHAT_TURN_LINES } from "../../lib/writing-habits";

const tools = [{ name: "網頁搜尋" }, { name: "檢視網頁" }] as never;
const line = (role: string, content: string, mediaType?: string) => ({ id: content, sessionId: "s", role, content, mediaType, createdAt: "2026-12-30T00:00:00Z" });
const show = (...lines: unknown[]) => lookupLine(lines as never, tools);

test("叫他去查才算；問查過沒、說別的查、叫他別查、自己要查的不算", () => {
  for (const text of ["打開網頁搜尋呢？", "在想要不要去看新電影 你去查看看", "幫我查一下幾點開", "你上網找找看啊，去搜一下", "google 一下", "那你查啊", "查過了嗎？再查一次", "我想要你查"]) assert.equal(asksToLookUp(text), true, text);
  for (const text of ["幫我看這個連結", "https://example.com/a"]) assert.equal(asksToLookUp(text), true, text);
  for (const text of ["你有沒有查過", "你查過嗎", "查到了嗎", "身體檢查完了", "你又查我手機", "不用查了", "別查", "我去查一下", "我自己查", "晚餐吃什麼", "警察來了", "我查不到"]) assert.equal(asksToLookUp(text), false, text);
});

test("他還沒回、還沒查才加；工具沒開不加；不逼他查", () => {
  const ask = line("user", "你去查一下");
  assert.match(show(line("assistant", "嗯"), ask), /「網頁搜尋」或「檢視網頁」.*不想查.*禁止說查了、查完了/);
  assert.match(show(ask, line("user", "快點")), /上網查/);
  assert.equal(show(ask, line("assistant", "不要")), "");
  assert.equal(show(ask, line("assistant", "[執行動作]", "tool_call"), line("system", "結果", "tool_result")), "");
  assert.equal(show(line("user", "晚餐吃什麼")), "");
  assert.equal(lookupLine([ask] as never, [{ name: "點歌" }] as never), "");
});

test("四個查到東西的地方都帶：先回對方問的、只挑一兩件、不報資料", () => {
  assert.match(WEB_TALK_NOTE, /先回對方真正在問的.*一兩件.*自己的看法.*禁止把名稱、日期/);
  const source = readFileSync("lib/tool-executor.ts", "utf8");
  assert.equal(source.match(/WEB_RESULT_NOTE/g)?.length, 5);
  for (const file of ["lib/chat-engine.ts", "lib/group-chat-engine.ts"]) assert.match(readFileSync(file, "utf8"), /lookupLine\(history, enabledTools/);
});

test("每輪提醒：同一招不連用、撒嬌不當挑釁，私聊、通話、本體都有；原本的禁止還在", () => {
  for (const lines of [CHAT_TURN_LINES, CALL_TURN_LINES, AI_SELF_TURN_LINES]) {
    const line = lines.find(item => item.includes("禁止每輪同一種反應"))!;
    assert.match(line, /禁止霸總、高冷、深情的樣板.*這一輪換別的方式.*鬧著玩、討你理，禁止當成挑釁.*照自己的個性/);
  }
});
