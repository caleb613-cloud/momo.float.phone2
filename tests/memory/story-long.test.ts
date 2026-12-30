// 劇情長局（30 回）：結尾完整、塞不下的前文換成摘要且不超過她設的範圍、只按繼續會推進、用過的描述列出來。假模型，只驗送出去的內容。
import test from "node:test";
import assert from "node:assert/strict";
import { dumpSent, fakeModel, setupLongStory, sizeOf, storyEnd, storyProse, storySummary } from "./helpers/long-story";
import { estimateTokens } from "../../lib/token-counter";
import { foldDroppedTurns, isStoryContinueOnly, storyProseOf, storyTurnNotes, USED_PHRASES_MAX_CHARS } from "../../lib/story-continuity";
import type { StoryMessage } from "../../lib/story-storage";

const QUIET = [14, 15, 16, 17, 18];
const typed = (i: number) => i > 1 && !QUIET.includes(i) && i % 3 !== 0;
const raw = (i: number) => `<content>\n${storyProse(i, "阿澈", 22)}\n</content>\n<summary>\n${storySummary(i)}\n</summary>`;
const stamp = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();

for (const independent of [false, true]) test(`劇情 30 回${independent ? "（獨立分線）" : ""}`, async t => {
  const [c] = await setupLongStory();
  const { generateStoryCompletion } = await import("../../lib/story-engine");
  const { loadMemoryConfig } = await import("../../lib/memory-storage");
  const budget = loadMemoryConfig().shortTermTokenBudget;
  let round = 0;
  const log = fakeModel(t, () => raw(round));
  const history: StoryMessage[] = [];
  const push = (role: "user" | "assistant", text: string, summary?: string) => history.push({ id: `m${history.length}`, sessionId: "s", role, rawContent: text, createdAt: stamp(history.length), ...(summary ? { storySummary: summary } : {}) } as StoryMessage);
  for (round = 1; round <= 30; round += 1) {
    const words = `「第${round}回，走這邊」我拉著他換了方向`;
    const sendHistory = () => history;
    if (round === 1 || typed(round)) push("user", words);
    // 「繼續」不存進故事，只跟著這次送出（跟畫面同一條路）
    const now = round === 1 || typed(round) ? sendHistory() : [...history, { id: "story-continue-trigger", sessionId: "s", role: "user", rawContent: "繼續", createdAt: stamp(history.length) } as StoryMessage];
    const result = await generateStoryCompletion(c.id, now, { storyMemory: { independent } });
    push("assistant", result.rawText, result.storySummary);
    assert.equal(log.calls, round, "一回只送一次");
    if ([3, 15, 30].includes(round) && !independent) dumpSent(`劇情-第${String(round).padStart(2, "0")}回-${typed(round) ? "有打字" : "只按繼續"}`, log.sent);
    if (round === 1) continue;
    const all = log.sent.map(m => m.content).join("\n");
    const bodies = log.sent.filter(m => m.role === "assistant").map(m => m.content);
    // 送得到的每一段都是完整的一段
    bodies.forEach(body => assert.ok(history.some(m => m.role === "assistant" && body.includes(m.rawContent)), "前文原樣，結尾沒被切"));
    assert.ok(bodies.reduce((sum, body) => sum + estimateTokens(body), 0) <= budget, "不超過她設的短期範圍");
    assert.ok(all.includes("黃銅鑰匙"), `第 ${round} 回還看得到第 1 回的事`);
    const notes = log.sent.find(m => m.content.includes("【從這裡接】"))!.content;
    assert.ok(notes.includes(storyEnd(round - 1)));
    const used = /【前文用過，禁止再用】[\s\S]*?(?=\n上面的文風)/.exec(notes)?.[0] ?? "";
    assert.ok(used.length <= USED_PHRASES_MAX_CHARS);
    if (round > 5) { assert.match(used, /(?:把額頭抵在|一手撐住門框|左手還握著)/); assert.match(used, /右臂/); assert.ok(!used.includes("小滿")); }
    if (typed(round)) { assert.match(notes, /剛寫的這一步為準/); assert.ok(!/由阿澈推進/.test(notes)); }
    else { assert.match(notes, /由阿澈推進/); if (QUIET.indexOf(round) > 0) assert.match(notes, /已經連續 \d+ 次/); }
  }
  const last = log.sent.map(m => m.content).join("\n");
  assert.match(last, /更早發生過的事（摘要，舊到新）/);
  assert.ok(sizeOf(log.sent) < 75_000);
});

test("塞不下的換成摘要：總量不超過、位置對得上、最近幾段不動；沒有摘要、沒超過就什麼都不做", () => {
  const history = Array.from({ length: 30 }, (_, i) => ({ id: `h${i}`, content: storyProse(i + 1), createdAt: stamp(i) }));
  const kept = history.slice(12);
  const items = kept.map((m, i) => ({ kind: "history" as const, timestamp: m.createdAt, historyIndex: i }));
  const budget = kept.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);
  const summaryOf = (m: { id: string }) => storySummary(Number(m.id.slice(1)) + 1);
  const out = foldDroppedTurns({ history, kept, items, budget, summaryOf, title: "【摘要】" });
  assert.ok(out.kept.length < kept.length && out.kept.length >= 8);
  assert.deepEqual(out.kept.slice(-8), history.slice(-8));
  assert.ok(out.kept.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0) + estimateTokens(out.block) <= budget);
  assert.match(out.block, /黃銅鑰匙/);
  assert.match(out.block, new RegExp(`第${30 - out.kept.length}段`), "讓出來的那段也進摘要");
  assert.equal(out.items[0].kind, "event");
  assert.deepEqual(out.items.slice(1).map(x => (x as { historyIndex: number }).historyIndex), out.kept.map((_, i) => i));
  const same = foldDroppedTurns({ history: kept, kept, items, budget, summaryOf, title: "x" });
  assert.equal(same.kept, kept);
  assert.equal(foldDroppedTurns({ history, kept, items, budget, summaryOf: () => "", title: "x" }).block, "");
});

test("接續提醒：斷在半路接著寫時不叫他推進；正文只取 content；只有「繼續」這類字才算沒打字", () => {
  const names = { char: "阿澈", user: "小滿" };
  const a = { role: "assistant", content: raw(3) };
  assert.equal(storyTurnNotes({ turns: [], names }), "");
  assert.equal(storyTurnNotes({ turns: [a, { role: "user", content: "上一段寫到「握著」就斷了。從斷掉的地方直接接下去" }], names }), "");
  assert.match(storyTurnNotes({ turns: [a], names }), /由阿澈推進/, "重寫上一次的繼續也一樣");
  assert.doesNotMatch(storyTurnNotes({ turns: [a, { role: "user", content: "繼續" }], names, canAdvance: false }), /推進/);
  assert.equal(storyProseOf("<think>想</think><content>門開了。\n<story_status>累</story_status></content><summary>開門</summary>"), "門開了。");
  for (const text of ["繼續", "接著寫", "繼續吧。", "請繼續…"]) assert.ok(isStoryContinueOnly(text), text);
  for (const text of ["繼續往上跑", "我繼續看著他", "好"]) assert.ok(!isStoryContinueOnly(text), text);
});
