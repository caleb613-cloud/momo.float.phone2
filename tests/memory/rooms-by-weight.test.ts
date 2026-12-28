// 記憶分類：平常的小事留在近況，重要的才進心裡；只改分類，想起誰、先後順序、沉下去的都跟以前一樣。
import test from "node:test";
import assert from "node:assert/strict";
import { DAY, NOW, mem } from "./helpers/factory";
import { planConsolidation } from "../../lib/memory-consolidation";
import { pickMoodMemories } from "../../lib/memory-mood-context";
import { isOvermovedDaily, roomInEditor, roomOf, scoringRoom } from "../../lib/memory-rooms";
import { effectiveImportance, rankLongTermMemories } from "../../lib/memory-scoring";
import type { MemoryEntry } from "../../lib/memory-types";

type Recall = Record<string, { days: number; last: number }>;
const run = (entries: MemoryEntry[], recall: Recall = {}, cap?: number, now = NOW) => {
    const planned = planConsolidation(entries, recall, now, cap), map = new Map(planned.updates.map(entry => [entry.id, entry]));
    return { list: entries.map(entry => map.get(entry.id) ?? entry), ...planned };
};
const moved = { room: "bond", roomFrom: "recent", roomMovedAt: new Date(NOW - DAY).toISOString() };
/** 以前的規則整理完的樣子：存成心裡，而且標成不會被當作近況（她選的） */
const before = (entries: MemoryEntry[], recall: Recall) => entries.map(entry => {
    const old = entry.metadata?.room === "recent" && (entry.importance >= 0.75 || (entry.importance >= 0.5 && NOW - Date.parse(entry.createdAt) > DAY) || (recall[entry.id]?.days ?? 0) >= 3);
    return old || entry.metadata?.room === "bond" ? { ...entry, metadata: { ...entry.metadata, ...moved, roomPicked: true } } : entry;
});
const TEXT = ["中午吃了咖哩飯", "請客的菜單改成火鍋", "買了一盆薄荷", "外婆過世哭了一整晚", "第一次說喜歡我", "把鑰匙弄丟又找到", "一起去花蓮看日出"];
/** 固定亂數：每次跑都是同一批 */
const sample = (size: number, seed: number) => {
    let state = seed;
    const rand = () => (state = (state * 48271) % 2147483647) / 2147483647;
    const recall: Recall = {};
    const entries = Array.from({ length: size }, (_, i) => {
        const daily = rand() < 0.65, ageDays = rand() * (i % 7 === 0 ? 2 : 200);
        const entry = mem({ importance: [0, 0.25, 0.5, 0.75, 1][Math.floor(rand() * 5)], ageDays, category: daily ? "daily" : "experience", content: `${TEXT[Math.floor(rand() * TEXT.length)]}（第${i}件）`, meta: rand() < 0.2 ? moved : { room: "recent" } } as never);
        const days = Math.floor(rand() * 6);
        if (days) recall[entry.id] = { days, last: NOW - rand() * ageDays * DAY };
        return entry;
    });
    return { entries, recall };
};

test("26 條的情況：日常小事都在近況，關係、心情、經歷和重要度 4 以上在心裡；再跑幾次不會來回搬", () => {
    const daily = Array.from({ length: 19 }, (_, i) => mem({ importance: i % 2 ? 0.5 : 0.25, ageDays: 5 + i, category: "daily", meta: i < 12 ? moved : { room: "recent" } }));
    const big = [["relationship", 0.5], ["emotion", 0.5], ["experience", 0.5], ["daily", 0.75], ["daily", 1], ["relationship", 1], ["experience", 0.75]]
        .map(([category, importance]) => mem({ importance: importance as number, category: category as "daily", ageDays: 5, meta: { room: "recent" } }));
    let { list, updates } = run([...daily, ...big], Object.fromEntries(daily.map(entry => [entry.id, { days: 9, last: NOW }])));
    assert.deepEqual(new Set(updates.map(entry => entry.id)), new Set(big.map(entry => entry.id)), "存檔只動該搬的，以前搬錯的不改寫");
    for (let round = 0; round < 3; round++) {
        assert.ok(list.slice(0, 19).every(entry => roomOf(entry, NOW) === "recent"));
        assert.ok(list.slice(19).every(entry => roomOf(entry, NOW) === "bond"));
        ({ list, updates } = run(list, Object.fromEntries(daily.map(entry => [entry.id, { days: 9, last: NOW }])), undefined, NOW + round * DAY));
        assert.equal(updates.length, 0);
    }
});

test("她選的、她改過的、消化寫的、事件盒和盒裡的、從別間搬來的，都照存著的房間", () => {
    const small = { importance: 0.25, ageDays: 9, category: "daily" as const };
    const keep = [{ roomPicked: true }, { editedByUser: true }, { origin: "user_edited" }, { origin: "user_manual" }, { origin: "digest" }, { origin: "box" }, { boxId: "b1" }, { roomFrom: "hopes" }, { roomMovedAt: undefined }]
        .map((meta: Record<string, unknown>) => mem({ ...small, meta: { ...moved, ...meta } }));
    const recent = mem({ importance: 1, ageDays: 9, category: "relationship", meta: { room: "recent", roomPicked: true, editedByUser: true } });
    const all = [...keep, recent, { ...mem({ ...small, meta: moved }), id: "m_manual_1" }];
    const { list, updates } = run(all, Object.fromEntries(all.map(entry => [entry.id, { days: 9, last: NOW }])));
    assert.equal(updates.length, 0);
    list.forEach(entry => assert.equal(roomOf(entry, NOW), entry.metadata?.room));
    assert.ok(isOvermovedDaily(mem({ ...small, meta: moved })));
});

test("想起不變：同一批記憶，每一條的分數和先後都跟以前搬進心裡時一樣", () => {
    let small = 0;
    for (const [size, seed] of [[26, 3], [120, 5], [400, 7]]) {
        const { entries, recall } = sample(size, seed), old = before(entries, recall), { list } = run(entries, recall, Number.MAX_SAFE_INTEGER);
        small += list.filter((entry, i) => roomOf(entry, NOW) === "recent" && roomOf(old[i], NOW) === "bond").length;
        for (const query of ["花蓮那次你還記得嗎", "請客要煮什麼", "嗯", "我好難過"]) {
            const rank = (items: MemoryEntry[]) => {
                let ordered: MemoryEntry[] = [];
                rankLongTermMemories(items, { queryText: query, now: NOW, recall, limit: 12, tokenBudget: 1000, estimateTokens: (text: string) => text.length, report: info => { ordered = info.ordered; } });
                return ordered.map(entry => [entry.id, effectiveImportance(entry, recall[entry.id], NOW)]);
            };
            assert.deepEqual(rank(list), rank(old), `${size} 條「${query}」`);
        }
        assert.deepEqual(pickMoodMemories(list, "花蓮", { recall }), pickMoodMemories(old, "花蓮", { recall }), "心情帶的舊記憶");
    }
    assert.ok(small > 50, "真的有改到分類");
});

test("沉下去的跟以前一樣：留在近況但照心裡算的小事不佔名額、不沉；沉了之後常被想起會醒來", () => {
    const { entries, recall } = sample(400, 11);
    const old = before(entries, recall).filter(entry => entry.metadata?.room === "recent" && scoringRoom(entry, NOW) === "recent");
    const cap = Math.floor(old.length / 2);
    const { list } = run(entries, recall, cap), sunk = list.filter(entry => entry.metadata?.dormant).map(entry => entry.id);
    assert.equal(sunk.length, old.length - cap);
    assert.ok(sunk.every(id => old.some(entry => entry.id === id)));
    assert.equal(run(entries, recall, old.length).list.filter(entry => entry.metadata?.dormant).length, 0, "以前不用沉的現在也不用");
    const asleep = mem({ importance: 0.25, ageDays: 40, category: "daily", meta: { room: "recent", dormant: true } });
    const woken = run([asleep], { [asleep.id]: { days: 3, last: NOW } }).list[0];
    assert.equal(woken.metadata?.dormant, undefined);
    assert.equal(roomOf(woken, NOW), "recent");
    assert.equal(run([asleep], { [asleep.id]: { days: 2, last: NOW } }).updates.length, 0);
});

test("編輯記憶：選單跟畫面同一間", () => {
    assert.equal(roomInEditor(mem({ importance: 0.25, category: "daily", meta: moved })), "recent");
    assert.equal(roomInEditor(mem({ importance: 1, category: "daily", meta: moved })), "bond");
    assert.equal(roomInEditor(mem({ importance: 1, meta: { room: "recent", roomPicked: true } })), "recent");
    assert.equal(roomInEditor(mem({ importance: 1 })), "");
});
