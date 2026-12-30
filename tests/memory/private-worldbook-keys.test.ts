// 世界書關鍵字：正規式裡的逗號、酒館一個詞裡的逗號、多行旗標（假資料）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { isWorldBookEntryActivated, splitWorldBookKeys } from "../../lib/llm-prompt-assembler";
import { parseWorldBookFromJson } from "../../lib/settings-storage";
import { toSillyTavernWorldBook } from "../../lib/sillytavern-worldbook";

const hit = (entry: object, text: string) => isWorldBookEntryActivated(entry as never, text);
const st = (key: string[], more = {}) => parseWorldBookFromJson(JSON.stringify({ entries: { a: { key, content: "x", ...more } } }))!;

test("正規式：次數範圍和跳脫的逗號不拆；其他逗號照舊分成好幾條", () => {
  assert.deepEqual(splitWorldBookKeys("^a{1,3}$,b{2,},c\\,d,晚安", true), ["^a{1,3}$", "b{2,}", "c\\,d", "晚安"]);
  assert.ok(hit({ key: "^a{1,3}$", use_regex: true }, "aa"));
  assert.ok(!hit({ key: "^a{1,3}$", use_regex: true }, "aaaa"));
  assert.ok(hit({ key: "x{a,月台", use_regex: true }, "在月台"), "不是次數範圍的大括號照舊拆");
  assert.deepEqual(splitWorldBookKeys("紅,藍，綠、黃"), ["紅", "藍", "綠", "黃"]);
});

test("酒館一個詞裡有逗號：整個詞出現才算，來回匯出匯入也一樣；其他詞不受影響", () => {
  const book = st(["紅,藍", "黑、白", "月台(東)", "Rain"]), again = parseWorldBookFromJson(JSON.stringify(toSillyTavernWorldBook(book)))!;
  for (const entry of [book.entries[0], again.entries[0]]) {
    assert.deepEqual(["紅", "藍", "黑", "月台東"].map(text => hit(entry, text)), [false, false, false, false]);
    assert.deepEqual(["紅,藍", "紅，藍", "黑、白", "月台(東)", "rain"].map(text => hit(entry, text)), [true, true, true, true, true]);
  }
  const plain = st(["紅", "藍"]).entries[0];
  assert.deepEqual([plain.key, plain.use_regex], ["紅,藍", false]);
});

test("酒館的多行、跨行旗標有用；沒有旗標的照舊只存內文", () => {
  const multi = st(["/^ABC/m", "/起.*終/s"]), again = parseWorldBookFromJson(JSON.stringify(toSillyTavernWorldBook(multi)))!;
  for (const book of [multi, again]) assert.deepEqual(["前言\nabc", "起\n終", "前言 ABC"].map(text => hit(book.entries[0], text)), [true, true, false]);
  assert.equal(st(["/^ABC/i"]).entries[0].key, "^ABC");
  assert.ok(!hit({ key: "^ABC", use_regex: true }, "前言\nABC"));
});
