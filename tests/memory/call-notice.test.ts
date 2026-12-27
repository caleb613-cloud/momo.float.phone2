import test from "node:test";
import assert from "node:assert/strict";
import { callNoticeText, startsAfterBreak } from "../../lib/call-notice";

const who = { character: "周遠", user: "小滿" };

test("通話小字：掛斷、拒絕、取消、發起都是通順的話，語音視訊群聊都一樣", () => {
  assert.equal(callNoticeText("[我結束通話了語音通話]", who), "你結束了語音通話");
  assert.equal(callNoticeText("[我結束通話了視訊通話]", who), "你結束了視訊通話");
  assert.equal(callNoticeText("[我結束通話了群視訊通話](時長 02:13)", who), "你結束了群視訊通話，時長 02:13");
  assert.equal(callNoticeText("[我拒絕了視訊通話]", who), "你拒絕了視訊通話");
  assert.equal(callNoticeText("[我取消了群語音通話]", who), "你取消了群語音通話");
  assert.equal(callNoticeText("[我向周遠發起了視訊通話]", who), "你向周遠發起了視訊通話");
  assert.equal(callNoticeText("[我向小滿發起了語音通話]", { ...who, fromCharacter: true }), "周遠向你發起了語音通話");
  assert.equal(callNoticeText("[我發起了視訊通話]", who), "周遠發起了視訊通話");
  assert.equal(callNoticeText("[我向群聊發起了群語音通話]", who), "你向群聊發起了語音通話");
  assert.equal(callNoticeText("[我向群聊發起了語音通話]", { ...who, sender: "林澄", fromCharacter: true }), "林澄向群聊發起了語音通話");
  assert.equal(callNoticeText("對方已收款", who), "對方已收款");
});

test("中間隔著通話膠囊或日期就重新算第一則；只隔著沒顯示的訊息照舊算連續", () => {
  const call = new Set([3, 4, 5]);
  const inCall = (i: number) => call.has(i);
  assert.equal(startsAfterBreak(6, 2, inCall, false), true);
  assert.equal(startsAfterBreak(7, 6, inCall, false), false);
  assert.equal(startsAfterBreak(9, 6, inCall, false), false, "7、8 是隱藏訊息，不算隔開");
  assert.equal(startsAfterBreak(7, 6, inCall, true), true, "中間有日期");
});
