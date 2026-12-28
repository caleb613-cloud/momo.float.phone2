// 查錯 C01～C09：刪掉、收回之後的心情；「不要取消」「不是開玩笑」「約看電影」和引用別人的話。
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { deleteChatMessage, loadChatMessages, pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { buildFeelingLine, currentFeeling, keepFeeling, looksEmotional } from "../../lib/feeling-aftermath";
import { readFeelingMark } from "../../lib/feeling-mark";
import { correctionLines, correctionsIn, readCorrection } from "../../lib/her-corrections";

let tick = Date.now() - 600_000;
const say = (sessionId: string, content: string, role = "user") => pushChatMessage({ sessionId, content, role, createdAt: new Date(tick += 1000).toISOString() } as never);
const read = (content: string) => readCorrection({ id: "m", role: "user", content, createdAt: "2026-12-28T00:00:00Z" });
const cancels = (...lines: string[]) => { const { sid } = newChar(); return correctionsIn(lines.map(line => say(sid, line))).filter(item => item.kind === "cancel").length; };

test("刪掉那次回覆，後來回別的事不會讓心情回來；他打字時她插話、回覆還在的照算", async () => {
  const { id, sid } = newChar();
  say(sid, "我的信被偷看了");
  say(sid, "好氣"); // 他還在寫的時候又傳一句
  keepFeeling(id, loadChatMessages(sid).slice(0, -1), { feeling: "生氣", why: "信被偷看", weight: 2 }, tick + 500);
  const answer = say(sid, "太過分了", "assistant");
  say(sid, "早飯吃了嗎"); say(sid, "吃了", "assistant");
  assert.equal(currentFeeling(id, null, tick)?.feeling, "生氣");
  await deleteChatMessage(answer.id);
  assert.equal(currentFeeling(id, null, tick), null);
});

test("她收回那句：心情還在，原因不寫；收回不相干的不影響", () => {
  const { id, sid } = newChar();
  const other = say(sid, "晚餐吃麵"); say(sid, "好", "assistant");
  const cause = say(sid, "我的信被偷看了"); say(sid, "真的好氣");
  keepFeeling(id, loadChatMessages(sid), { feeling: "生氣", why: "信被偷看", weight: 2 }, tick);
  say(sid, "太過分了", "assistant");
  const line = () => buildFeelingLine(id, "阿澈", loadChatMessages(sid), tick);
  retractChatMessage(other.id); assert.match(line(), /因為「信被偷看」/);
  retractChatMessage(cause.id); assert.match(line(), /你的心情是「生氣」/); assert.doesNotMatch(line(), /因為/);
});

test("收回的狀態值不算；輕重只認一個數字", () => {
  const rows = (retracted: boolean) => [1, 16].map((value, i) => ({ role: "assistant", content: "晴天", stateValues: [{ value, name: "情緒" }], isRetracted: retracted && i === 1 }));
  assert.equal(looksEmotional(rows(false) as never), true); assert.equal(looksEmotional(rows(true) as never), false);
  for (const bad of ["1,000", "１，０００", "12", "2.5"]) for (const end of ["〕", ""]) {
    const got = readFeelingMark(`嗯\n〔餘波：傷心｜吵架｜${bad}${end}`, true); assert.deepEqual(got, { text: "嗯", mark: null }, bad + end);
  }
  assert.ok(readFeelingMark("嗯\n〔餘波：傷心｜吵架｜2〕").mark);
});

test("不要取消、別不去了：是在留住；真的取消照算", () => {
  for (const text of ["拜託不要取消明天的約會", "不要再取消了啦", "別不去了", "你不可以取消我們的約", "考試沒有取消", "他回我「取消了」"]) assert.notEqual(read(text)?.kind, "cancel", text);
  for (const text of ["考試取消了", "約會不得不取消了", "明天不能去了", "不要，考試取消了"]) assert.equal(read(text)?.kind, "cancel", text);
  assert.equal(read("拜託不要取消明天的約會"), null, "也不算改了說法");
  assert.equal(cancels("約會取消了", "算了，不要取消"), 0);
  assert.equal(cancels("考試取消了", "拜託不要取消明天的約會"), 1, "講的是另一件");
  assert.equal(cancels("考試取消了", "他說「不要取消」"), 1);
  const { id, sid } = newChar();
  assert.deepEqual(correctionLines([say(sid, "拜託不要取消明天的約會")], id), []);
});

test("強調認真照算；真的在開玩笑、還在問的不算；引用別人的不改自己說的", () => {
  for (const text of ["我不是開玩笑，考試取消了", "沒騙你，考試取消了", "我沒有在開玩笑，我們不去了"]) assert.equal(read(text)?.kind, "cancel", text);
  for (const text of ["考試取消了，開玩笑的", "考試取消了，騙你的啦", "考試取消了，你是不是在開玩笑", "考試取消了，不是開玩笑嗎？", "考試取消了（開玩笑）"]) assert.equal(read(text), null, text);
  assert.equal(cancels("考試取消了", "他回我「開玩笑」"), 1); assert.equal(cancels("考試取消了", "開玩笑的"), 0); assert.equal(cancels("考試取消了", "「開玩笑的」"), 0);
});

test("約看電影取消了照算；電影裡、別人的故事不算", () => {
  for (const text of ["我們明天的電影約會取消了", "今晚的電影取消了", "電影票取消了", "取消明天的電影吧", "漫畫展取消了"]) assert.equal(read(text)?.kind, "cancel", text);
  for (const text of ["電影裡的婚禮取消了", "這部電影取消上映了", "這部電影取消了", "看電影看到主角的婚禮取消了", "我昨天看電影，結果婚禮取消了", "漫畫裡考試取消了"]) assert.equal(read(text), null, text);
});
