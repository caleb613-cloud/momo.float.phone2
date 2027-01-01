// 改前改後會想起哪些：同一批假記憶、同一段 60 天的聊天各跑一次。重要的事不能變少，同一件舊事不能天天出現。
import { newChar } from "./helpers/memory-kit";
import { rng } from "./helpers/memory-sim";
import { test } from "node:test";
import assert from "node:assert/strict";
import { kvRemove } from "../../lib/kv-db";
import { loadMemoryConfig, saveMemoryEntry } from "../../lib/memory-storage";
import { retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { isFaded, LIFELIKE, MEMORY_TALK_KEY } from "../../lib/memory-lifelike";
import { RECALL_STATS_KEY } from "../../lib/memory-dynamics";
import { noteTalk, recordMemoryUsage } from "../../lib/memory-usage-log";
import type { MemoryEntry } from "../../lib/memory-types";

const DAY = 86_400_000, iso = (at: number) => new Date(at).toISOString();
const PLACES = ["陶藝教室", "天文台", "舊書店", "海堤", "植物園", "滑冰場", "唱片行", "碼頭", "纜車站", "水族館"], THINGS = ["花瓶", "望遠鏡", "詩集", "貝殼", "多肉", "冰鞋", "黑膠", "魚乾", "車票", "水母"];
const TALK = ["今天好累", "晚餐吃什麼", "外面風好大", "剛開完會", "想喝熱的", "週末要幹嘛"];

async function run(on: boolean) {
    const { id } = newChar({}, { vectorRecallEnabled: false });
    kvRemove(MEMORY_TALK_KEY); kvRemove(RECALL_STATS_KEY);
    Object.assign(LIFELIKE, { talkedCounts: on, restUnanswered: on, fadeSmall: on, randomRecall: on });
    const rand = rng(11), realRandom = Math.random; Math.random = rng(5);
    const now = Date.now(), pool: MemoryEntry[] = [];
    for (let i = 0; i < 200; i += 1) {
        const level = 1 + (i * 7) % 5, category = (["experience", "daily", "promise", "preference", "emotion", "relationship"] as const)[i % 6], at = iso(now - (3 + (i * 37) % 400) * DAY);
        pool.push({ id: `m${i}`, characterId: id, sourceApp: "chat", type: "long_term", content: `在${PLACES[i % 10]}看到${THINGS[(i * 3 + Math.floor(i / 10)) % 10]}，那是第${i}次一起出門，還買了點心`, importance: (level - 1) / 4, category, tags: [], createdAt: at, updatedAt: at });
    }
    for (const entry of pool) await saveMemoryEntry(entry);
    const important = (entry: MemoryEntry) => entry.importance >= 0.75 || entry.category === "promise" || entry.category === "preference";
    const history: Array<{ role: "user" | "assistant"; content: string; createdAt: string }> = [], count = { shown: 0, important: 0, importantFaded: 0, faded: 0, repeat: 0, asked: 0, hit: 0 };
    let last = "", nagged = 0;
    for (let turn = 0; turn < 120; turn += 1) {
        const ask = turn % 10 === 9, place = PLACES[Math.floor(rand() * 10)], at = now + (turn - 120) * 60_000;
        history.push({ role: "user", content: ask ? `你還記得${place}嗎` : TALK[turn % TALK.length], createdAt: iso(at) });
        noteTalk("s", id, { history: history as never }, [], at + 500);
        const picked = await retrieveMemoriesForPrompt(id, "", loadMemoryConfig(), { history });
        recordMemoryUsage("s", id, picked, [], at + 1000, { history: history as never });
        count.shown += picked.length; count.important += picked.filter(important).length;
        count.faded += picked.filter(isFaded).length; count.importantFaded += picked.filter(entry => important(entry) && isFaded(entry)).length;
        if (ask) { count.asked += 1; if (picked.some(entry => entry.content.includes(place))) count.hit += 1; }
        // 他拿最前面那件經歷出來講，她沒接
        const old = picked.find(entry => entry.category === "experience" || entry.category === "daily");
        if (!ask && old) { if (old.id === last) nagged += 1; last = old.id; }
        history.push({ role: "assistant", content: old ? `想到${old.content.slice(1, 9)}那次` : "嗯", createdAt: iso(at + 2000) });
    }
    Math.random = realRandom; count.repeat = nagged;
    return count;
}

test("重要的事一條都沒少、問起來一樣找得到；同一件舊事不再連著講", async t => {
    const before = await run(false), after = await run(true);
    t.diagnostic(`改前 ${JSON.stringify(before)}`); t.diagnostic(`改後 ${JSON.stringify(after)}`);
    Object.assign(LIFELIKE, { talkedCounts: true, restUnanswered: true, fadeSmall: true, randomRecall: true });
    assert.ok(after.important >= before.important);
    assert.equal(after.importantFaded, 0);
    assert.equal(after.hit, after.asked); assert.equal(before.hit, before.asked);
    assert.ok(after.repeat < before.repeat);
});
