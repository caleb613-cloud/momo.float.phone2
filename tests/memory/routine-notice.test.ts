// 改完人設：設過作息的提醒一句，不自動重排、不打 API
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { loadCharRoutine, noticeRoutineAfterEdit, saveCharRoutine } from "../../lib/char-routine";

const card = (id: string, persona: string, more = {}) => ({ id, name: "周遠", avatar: null, persona, createdAt: "", updatedAt: "", ...more }) as never;

test("改了人設或性格、又設過作息才提醒；作息本身不動", () => {
    const said: string[] = [];
    const hear = (event: Event) => { said.push(String((event as CustomEvent).detail)); };
    window.addEventListener("global-notice", hear);
    try {
        const routine = { sleepStart: "09:00", sleepEnd: "16:00", busy: [], regularity: "normal" as const };
        saveCharRoutine("a", routine);
        noticeRoutineAfterEdit([card("a", "夜班保全")], [card("a", "夜班保全", { name: "周遠遠", canvasX: 3 })]);
        noticeRoutineAfterEdit([card("b", "夜班保全")], [card("b", "老師")]);
        noticeRoutineAfterEdit([], [card("a", "老師")]);
        assert.deepEqual(said, [], "沒改人設、沒設作息、剛建立的都不說");
        noticeRoutineAfterEdit([card("a", "夜班保全")], [card("a", "老師")]);
        noticeRoutineAfterEdit([card("a", "老師")], [card("a", "老師", { personality: "慢熱" })]);
        assert.equal(said.length, 2);
        assert.match(said[0], /周遠的作息還是原本的/);
        assert.equal(loadCharRoutine("a")?.sleepStart, "09:00");
    } finally { window.removeEventListener("global-notice", hear); }
});
