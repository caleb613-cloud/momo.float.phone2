// 黑市「最近記錄」：給模型看的標記不出現在畫面，內容照舊存
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { blackMarketRecordText, loadBlackMarketTheaterProjectionEntries, recordBlackMarketTheaterProjectionEvent } from "../../lib/black-market-storage";

test("最近記錄只顯示內容，存的文字保留標記", () => {
  recordBlackMarketTheaterProjectionEvent({ sessionId: "s1", characterId: "c1", characterName: "林澄", userName: "小滿", theaterTitle: "雨夜電話亭", summary: "他把鑰匙留在投幣口。" });
  const [entry] = loadBlackMarketTheaterProjectionEntries("c1");
  assert.match(entry.content, /^\[小劇場 .+?\]/);
  assert.equal(blackMarketRecordText(entry.content), "林澄和小滿經歷了一段《雨夜電話亭》相關事件：他把鑰匙留在投幣口。");
  assert.equal(blackMarketRecordText("舊紀錄 [小劇場]"), "舊紀錄 [小劇場]");
});
