import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { parseScheduleLines } from "../../lib/calendar-engine";

const [A, B] = ["2026-05-04", "2026-05-05"];
const line = (date: string, from: string, to: string, title: string) => `${date}|週一|${from}|${to}|家|😴|${title}`;
const parse = (...lines: string[]) => parseScheduleLines(lines.join("\n"), [A, B]).map(i => `${i.date === A ? "4" : "5"} ${i.startTime}-${i.endTime} ${i.title}`);

test("跨夜的睡覺碰到隔天零時另一件事：兩件都在，睡覺留下沒重疊的部分", () => {
    assert.deepEqual(parse(line(A, "22:00", "08:00", "睡覺"), line(B, "00:00", "00:30", "在車站碰面")),
        ["4 22:00-23:59 睡覺", "5 00:00-00:30 在車站碰面", "5 00:30-08:00 睡覺"]);
    assert.deepEqual(parse(line(A, "22:00", "08:00", "睡覺"), line(B, "00:00", "10:00", "在車站碰面")), ["4 22:00-23:59 睡覺", "5 00:00-10:00 在車站碰面"]);
    assert.deepEqual(parse(line(A, "22:00", "08:00", "睡覺"), line(B, "00:00", "07:00", "繼續睡")), ["4 22:00-23:59 睡覺", "5 00:00-07:00 繼續睡"], "同一件事只留模型寫的");
});

test("起訖一樣的白天晚上都不收；明確跨夜的照拆", () => {
    assert.deepEqual(parse(line(A, "08:00", "08:00", "看書"), line(A, "21:00", "21:00", "看書")), []);
    assert.deepEqual(parse(line(A, "22:00", "08:00", "睡覺")), ["4 22:00-23:59 睡覺", "5 00:00-08:00 睡覺"]);
});
