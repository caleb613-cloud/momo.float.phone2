// 金額後面空一格再寫別的數字：只讀金額，不能把兩個數字接起來
import test from "node:test";
import assert from "node:assert/strict";
import { parseMoneyLabel } from "../../lib/checkphone-money";
import { shoppingTotal } from "../../lib/shopping-price-display";

test("「$32 3 筆」是 32，不是 323；全形、逗號、萬照舊讀得懂", () => {
  for (const [label, value] of [["$32 3 筆", 32], ["NT$ 1,200 2 件", 1200], ["-NT$ 99 12/03", -99], ["－＄１２３", -123], ["NT$3.2 萬", 32000], ["$.50", 0.5], ["- $32", -32]] as const) assert.equal(parseMoneyLabel(label), value, label);
  const cart = (priceLabel: string) => shoppingTotal([{ priceLabel, quantityLabel: "1" }] as never);
  assert.equal(cart("NT$290 2 入"), 290); assert.equal(cart("NT$ 1,290"), 1290); assert.equal(cart("＄２９０"), 290); assert.equal(cart(".50"), 0.5);
});
