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
    assert.deepEqual(measureLines([box(200, 0, true), box(230, 1, true), box(60, 2)], 15), { right: 230, justify: true });
});

test("泡泡寬度：長網址掉到下一行時，前面那行不硬撐", () => {
    assert.deepEqual(measureLines([box(45, 0, true), box(230, 1, true), box(100, 2)], 15), { right: 230, justify: false });
});

test("泡泡寬度：自己按換行的短行不算沒排滿", () => {
    assert.deepEqual(measureLines([box(100, 0), box(230, 1, true), box(60, 2)], 15), { right: 230, justify: true });
});

test("泡泡寬度：同一行分成好幾段（粗體、連結）看最右邊那段", () => {
    assert.deepEqual(measureLines([box(100, 0, true), box(225, 0, true, 100), box(50, 1)], 15), { right: 225, justify: true });
});
