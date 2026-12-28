// 自己打的數字：千分位逗號、全形、空白都認得；看不懂不當成 0
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readBudget, readMoney, readNumber } from "../../lib/number-draft";

test("讀得懂的寫法", () => {
  for (const [text, value] of [["2,000", 2000], ["１２００", 1200], ["１，２００．５", 1200.5], [" 30 000 ", 30000], ["1,234,567.89", 1234567.89], [".5", 0.5], ["5.", 5], ["-3", -3], ["0", 0]] as const) assert.equal(readNumber(text), value, text);
  for (const text of ["", " ", "兩千", "1,20", "12,00", "1.2.3", ".", "1e5", "Infinity", "12a"]) assert.equal(readNumber(text), null, text);
});

test("預算：逗號不會變成 0；看不懂不存；清空才是取消", () => {
  assert.equal(readBudget("2,000"), 2000); assert.equal(readBudget(""), 0); assert.equal(readBudget("0"), 0);
  assert.equal(readBudget("兩千"), null); assert.equal(readBudget("-5"), null);
  const app = readFileSync("components/ledger/ledger-app.tsx", "utf8");
  assert.doesNotMatch(app, /Number\((?:amount|budgetText)/);
  assert.match(app, /if \(budget === null\) \{ setBudgetNote\(true\); return; \}/);
});

test("記一筆：先四捨五入再檢查，最少 0.01，錯了有提示", () => {
  assert.deepEqual(readMoney("1,200"), { amount: 1200 }); assert.deepEqual(readMoney("0.005"), { amount: 0.01 }); assert.deepEqual(readMoney("10.129"), { amount: 10.13 });
  for (const text of ["0.001", "0", "-5", "一百", ""]) { const r = readMoney(text); assert.equal(r.amount, 0, text); assert.ok(r.error, text); }
});

test("群聊圖示直接到群聊", () => {
  assert.match(readFileSync("components/desktop-shell.tsx", "utf8"), /initialListTab=\{activeApp === "group_chat" \? "group" : "all"\}/);
  assert.match(readFileSync("components/chat/chat-message-list.tsx", "utf8"), /"all" \| "private" \| "group">\(initialTab\)/);
});
