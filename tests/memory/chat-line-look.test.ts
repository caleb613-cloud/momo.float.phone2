// 聊天室：日期一天一顆、寫法照 LINE；角色數值的顏色；貼圖的透明留白。
import test from "node:test";
import assert from "node:assert/strict";
import { dayStampRows } from "../../lib/chat-day-stamps";
import { formatDayStamp } from "../../lib/chat-time";
import { stateValueColors } from "../../components/chat/state-values-panel";
import { transparentMargins } from "../../components/chat/sticker-image";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

test("日期：每天只在第一則看得到的訊息上面，隔很久也不重複；時間往回跳不多放", () => {
  const rows = dayStampRows([
    { index: 2, createdAt: at(25, 9) }, { index: 3, createdAt: at(25, 22) },
    { index: 5, createdAt: at(26, 0, 1) }, { index: 6, createdAt: at(25, 23, 59) }, { index: 7, createdAt: at(26, 8) },
    { index: 9, createdAt: at(27, 0) }, { index: 10, createdAt: "壞掉" },
  ]);
  assert.deepEqual([...rows.keys()], [2, 5, 9]);
  // 載入更早的：日期移到真正的第一則；當天第一則刪掉：換下一則
  assert.deepEqual([...dayStampRows([{ index: 0, createdAt: at(25, 7) }, { index: 1, createdAt: at(25, 9) }]).keys()], [0]);
  assert.deepEqual([...dayStampRows([{ index: 1, createdAt: at(25, 9) }]).keys()], [1]);
  assert.equal(dayStampRows([]).size, 0);
});

test("日期寫法：今天、昨天、12/12（週六）、不同年加年份", () => {
  const now = new Date(2026, 11, 27, 0, 5);
  assert.equal(formatDayStamp(at(27, 0, 1), now), "今天");
  assert.equal(formatDayStamp(at(26, 23, 59), now), "昨天");
  assert.equal(formatDayStamp(at(12, 12), now), "12/12（週六）");
  assert.equal(formatDayStamp(new Date(2025, 5, 18, 21).toISOString(), now), "2025年6月18日週三");
  assert.equal(formatDayStamp(new Date(2025, 11, 31, 23).toISOString(), new Date(2026, 0, 1, 1)), "昨天");
  assert.equal(formatDayStamp("壞掉", now), "");
});

test("角色數值：三個固定不同色，其他的不會三個撞同一色", () => {
  const colors = stateValueColors(["好感度", "佔有慾", "焦慮值", "信任", "默契", "依賴"]);
  assert.equal(new Set(Object.values(colors)).size, 6);
  assert.equal(stateValueColors(["好感度"])["好感度"], colors["好感度"]);
  assert.deepEqual(stateValueColors(["默契", "信任"]), stateValueColors(["信任", "默契"]));
});

test("貼圖：量出四邊的透明留白；整張透明就不收", () => {
  const box = (x: number, y: number) => (x >= 2 && x <= 6 && y >= 1 && y <= 7 ? 255 : 0);
  assert.deepEqual(transparentMargins(box, 10, 10), [0.1, 0.3, 0.2, 0.2]);
  assert.deepEqual(transparentMargins(() => 0, 10, 10), [0, 0, 0, 0]);
});
