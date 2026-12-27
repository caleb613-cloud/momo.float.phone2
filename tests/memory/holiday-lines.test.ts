// 月曆格子裡的節日名：放得下維持一行，放不下分兩行寫全名
import test from "node:test";
import assert from "node:assert/strict";
import { getTaiwanHoliday, holidayNameLines } from "../../lib/taiwan-holidays";

test("四個字以內一行，更長的分兩行，合起來是全名", () => {
    for (const name of ["元旦", "228", "中秋節", "連假", "補假"]) assert.deepEqual(holidayNameLines(name), [name]);
    assert.deepEqual(holidayNameLines("行憲紀念日"), ["行憲", "紀念日"]);
    assert.deepEqual(holidayNameLines("範例節日名"), ["範例節", "日名"]);
});

test("2026、2027 每一天的節日名都不超過兩行、每行不超過四個字", () => {
    let seen = 0;
    for (const day = new Date(Date.UTC(2026, 0, 1)); day.getUTCFullYear() < 2028; day.setUTCDate(day.getUTCDate() + 1)) {
        const holiday = getTaiwanHoliday(day.toISOString().slice(0, 10));
        if (!holiday) continue;
        seen += 1;
        const lines = holidayNameLines(holiday.name);
        assert.equal(lines.join(""), holiday.name);
        assert.ok(lines.length <= 2 && lines.every(line => [...line].length <= 4), holiday.name);
    }
    assert.ok(seen > 40);
});
