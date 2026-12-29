// 泡泡縮到最長那一行：同一行的字框要併起來算，差太多的行不硬撐
import test from "node:test";
import assert from "node:assert/strict";
import { measureLines, type LineBox } from "../../lib/bubble-fit";

const box = (right: number, line: number, wraps = false, left = 0): LineBox => ({ left, right, top: line * 20, bottom: line * 20 + 16, wraps });

test("泡泡寬度：一行的不用縮", () => {
    assert.equal(measureLines([box(80, 0)], 15), null);
    assert.equal(measureLines([box(40, 0), box(80, 0, false, 40)], 15), null);
});

test("泡泡寬度：貼著最長那一行，差兩三個字的行補滿", () => {
    assert.deepEqual(measureLines([box(200, 0, true), box(230, 1, true), box(60, 2)], 15), { right: 230, justify: true, full: false });
});

test("泡泡寬度：長網址掉到下一行時，前面那行不硬撐", () => {
    assert.deepEqual(measureLines([box(45, 0, true), box(230, 1, true), box(100, 2)], 15), { right: 230, justify: false, full: false });
});

test("泡泡寬度：自己按換行的短行不算沒排滿", () => {
    assert.deepEqual(measureLines([box(100, 0), box(230, 1, true), box(60, 2)], 15), { right: 230, justify: true, full: false });
});

test("泡泡寬度：同一行分成好幾段（粗體、連結）看最右邊那段", () => {
    assert.deepEqual(measureLines([box(100, 0, true), box(225, 0, true, 100), box(50, 1)], 15), { right: 225, justify: true, full: false });
});

test("泡泡寬度：最後一個字和句號一起掉下去，只差一個字時維持最大寬度，跟上面幾則一樣寬", () => {
    // 最大寬度排得下 16 個字（240），這則第一行只有 15 個字
    assert.deepEqual(measureLines([box(225, 0, true), box(30, 1)], 15, 243), { right: 225, justify: true, full: true });
    assert.deepEqual(measureLines([box(240, 0, true), box(60, 1)], 15, 243), { right: 240, justify: true, full: true });
});

test("泡泡寬度：差兩個字以上照舊縮", () => {
    assert.deepEqual(measureLines([box(210, 0, true), box(30, 1)], 15, 243), { right: 210, justify: true, full: false });
});

test("泡泡寬度：自己按換行分段的短句不撐寬", () => {
    assert.deepEqual(measureLines([box(225, 0), box(120, 1)], 15, 243), { right: 225, justify: false, full: false });
});

test("泡泡寬度：有一行補不滿就照舊縮，右邊不空", () => {
    assert.deepEqual(measureLines([box(45, 0, true), box(230, 1, true), box(100, 2)], 15, 243), { right: 230, justify: false, full: false });
});
