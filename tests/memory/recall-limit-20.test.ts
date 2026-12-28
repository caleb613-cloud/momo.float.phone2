// 每次最多想起 12 → 20 條：還是舊預設的換一次，自己改過的不動；調回 12 不會又被改掉
import { newChar, put } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { kvGet, kvSet } from "../../lib/kv-db";
import { loadMemoryConfig, saveMemoryConfig } from "../../lib/memory-storage";
import { retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { entityGuaranteeCap } from "../../lib/memory-entity-recall";

const KEY = "ai_phone_memory_config_v1";
const pick = () => { const c = loadMemoryConfig(); return [c.longTermRecallLimit, c.longTermTokenBudget]; };
test("舊預設換新、改過的不動、只換一次", () => {
  const stored = (over: object) => { kvSet(KEY, JSON.stringify({ configVersion: 2, contextRangeMigrated: true, ...over })); return pick(); };
  assert.deepEqual(stored({ longTermRecallLimit: 12, longTermTokenBudget: 3000 }), [20, 5000]);
  assert.equal(JSON.parse(kvGet(KEY)!).longTermRecallLimit, 20, "存回去了");
  saveMemoryConfig({ ...loadMemoryConfig(), longTermRecallLimit: 12, longTermTokenBudget: 3000 });
  assert.deepEqual(pick(), [12, 3000], "她自己調回去的不再改");
  assert.deepEqual(stored({ longTermRecallLimit: 8, longTermTokenBudget: 3400 }), [8, 3400]);
  assert.deepEqual(stored({ longTermRecallLimit: 30, longTermTokenBudget: 3000 }), [30, 5000]);
  assert.deepEqual(stored({}), [20, 5000]);
  kvSet(KEY, JSON.stringify({ longTermRecallLimit: 12, longTermTokenBudget: 100000 })); assert.deepEqual(pick(), [20, 5000], "第 1 版的也一起");
  assert.deepEqual([entityGuaranteeCap(12), entityGuaranteeCap(20)], [6, 6], "點名必到的名額本來就封頂 6 條，沒變");
});

test("同一批記憶：前 12 條一樣，只是往後多帶到 20 條", async () => {
  const { id } = newChar();
  for (let i = 0; i < 40; i++) await put(id, `m${i}`, `第${i}次去河堤散步，走到第${i}盞路燈才回家`, { importance: 0.2 + i / 100, createdAt: new Date(Date.now() - (i + 2) * 86_400_000).toISOString() });
  const recall = async (longTermRecallLimit: number) => (await retrieveMemoriesForPrompt(id, "", { ...loadMemoryConfig(), longTermRecallLimit }, { history: [{ role: "user", content: "還記得去河堤散步嗎" }] })).map(entry => entry.id);
  const few = await recall(12), more = await recall(20);
  assert.equal(few.length, 12); assert.equal(more.length, 20);
  assert.deepEqual(few.filter(key => !more.includes(key)), []);
});
