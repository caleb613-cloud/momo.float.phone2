// 長測 254：他沒想起某件事時，看得到那條記憶停在哪一步；紀錄不改變挑哪幾條。
import { newChar, put } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadMemoryConfig, loadMemoryEntries } from "../../lib/memory-storage";
import { retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { rankLongTermMemories } from "../../lib/memory-scoring";
import { findMemoryUsageForMessage, recordMemoryUsage } from "../../lib/memory-usage-log";
import { buildTrace, explainLeftOut, loadTrace, traceOf } from "../../lib/memory-recall-trace";
import { BACKUP_EXCLUDED_KV_KEYS } from "../../lib/data-management/modules";

const DAY = 86_400_000;
const ask = [{ role: "user", content: "你還記得港口那盞綠燈嗎" }];

test("條數滿、字數放不下、收在盒裡、回覆後才有、訊息剛收回：各說各的原因", async () => {
    const { id, sid } = newChar({}, { longTermRecallLimit: 3 });
    for (let i = 0; i < 12; i++) await put(id, `${id}_m${i}`, `港口那天第 ${i} 件事，綠燈亮著`, { importance: i / 12, createdAt: new Date(Date.now() - (20 - i) * DAY).toISOString() });
    await put(id, `${id}_a`, "盒裡第一件：買了船票");
    await put(id, `${id}_b`, "盒裡第二件：改了日期");
    await put(id, `${id}_box`, "我記得買船票和改日期的經過", { metadata: { origin: "box", memberIds: [`${id}_a`, `${id}_b`], integratedIds: [`${id}_a`, `${id}_b`], integratedMembers: 2, integratedCount: 1, title: "船票" } as never });
    const config = { ...loadMemoryConfig(), longTermRecallLimit: 3 };
    const picked = await retrieveMemoriesForPrompt(id, "", config, { history: ask });
    const trace = traceOf(picked)!;
    assert.ok(trace, "結果上掛著紀錄");
    assert.equal(trace.limit, 3);
    recordMemoryUsage(sid, id, picked, []);
    const usage = findMemoryUsageForMessage(sid, new Date(Date.now() + 1000).toISOString(), id)!;
    const saved = loadTrace(usage.id)!;
    assert.deepEqual(saved, trace, "存下來的和當次一樣");
    const all = await loadMemoryEntries(id);
    const used = new Set(usage.items.map(item => item.id));
    const why = (entryId: string) => explainLeftOut(all.find(entry => entry.id === entryId)!, saved, used, all, usage.at);
    const texts = all.filter(entry => entry.id.includes("_m")).map(entry => why(entry.id));
    assert.ok(texts.includes("這次有帶上"));
    assert.ok(texts.some(text => /^排第 \d+ 名，一次最多帶 3 條，沒排進去$/.test(text)), texts.join("\n"));
    const inBox = all.find(entry => entry.id === `${id}_a`)!;
    assert.match(explainLeftOut(inBox, saved, new Set([`${id}_box`]), all, usage.at), /^收在事件盒「船票」裡：那盒有帶上/);
    assert.match(explainLeftOut(inBox, saved, new Set(), all, usage.at), /^收在事件盒「船票」裡，由那盒代表：/);
    const late = { ...all[0], id: "late", createdAt: new Date(usage.at + 1000).toISOString() };
    assert.equal(explainLeftOut(late, saved, used, all, usage.at), "回覆那時還沒整理成記憶");
    assert.match(explainLeftOut(all[0], { ...saved, held: [all[0].id] }, new Set(), all, usage.at), /剛改過或收回/);
    const budget = buildTrace({ by: "keyword", limit: 3, budget: 50, pool: 2, ordered: [all[0], all[1]], picked: [all[0]] });
    assert.equal(explainLeftOut(all[1], budget, new Set([all[0].id]), all, usage.at), "排第 2 名，但記憶的字數上限放不下（上限 50）");
});

test("開診斷和不開，挑出來的一模一樣", async () => {
    const { id } = newChar();
    for (let i = 0; i < 40; i++) await put(id, `${id}_r${i}`, `第 ${i} 天在港口看綠燈`, { importance: (i % 5) / 5, category: i % 2 ? "daily" : "promise", createdAt: new Date(Date.now() - i * DAY).toISOString() } as never);
    const entries = await loadMemoryEntries(id);
    for (const limit of [1, 5, 12]) for (const rng of [undefined, () => 0.01]) {
        const options = { queryEmbedding: null, queryText: "港口 綠燈", now: Date.now(), limit, tokenBudget: 300, estimateTokens: (t: string) => t.length, rng };
        let seen = 0;
        const a = rankLongTermMemories(entries, options).map(entry => entry.id);
        const b = rankLongTermMemories(entries, { ...options, report: () => { seen++; } }).map(entry => entry.id);
        assert.deepEqual(b, a);
        assert.equal(seen, 1);
    }
});

test("紀錄只留在這台：列在不進備份的清單", () => {
    assert.ok(BACKUP_EXCLUDED_KV_KEYS.includes("float_memory_recall_trace_v1"));
});
