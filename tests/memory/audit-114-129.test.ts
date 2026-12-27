// 記憶稽核 114、115、125、129（不動記憶的四項）：照念的台詞、獨立分線的行程、群聊點名、舊章全文選 0（假 API）
import test from "node:test";
import assert from "node:assert/strict";
import { fakeModel, setupLongStory } from "./helpers/long-story";
import { collectUsedPhrases, fixedLines, storyTurnNotes, usedPhrasesNote } from "../../lib/story-continuity";
import { adaptPresetFactoryText, GROUP_ORDER_VARY_RULE, PREV_GROUP_ORDER_VARY_RULE } from "../../lib/preset-factory-compat";
import { createBuiltinPreset } from "../../lib/builtin-preset";

const names = { char: "阿澈", user: "小滿" };
const LINE = "青鳥收到，原地待命";
const reports = ["他抬手按住耳機聽了一會兒。\n「青鳥收到，原地待命。」", "門邊沒人，他抬手按住耳機。\n「青鳥收到，原地待命。」", "風停了，他抬手按住耳機。\n「青鳥收到，原地待命。」"];

test("114 規定要照念的台詞：不進禁用清單、不算句型；旁白重複的照樣禁", () => {
  const rule = `每次鈴響，請逐字說「${LINE}。」，不要改。`;
  const turns = [{ role: "user", content: rule }, ...reports.flatMap(content => [{ role: "assistant", content }, { role: "user", content: "鈴又響了。" }])];
  const note = storyTurnNotes({ turns, names });
  assert.doesNotMatch(note, /描述與動作[^\n]*(青鳥|待命)|單獨一句短話/);
  assert.match(note, /描述與動作[^\n]*按住耳機/);
  assert.match(note, /規定要照念的台詞、暗號、固定稱呼照說，不算重複/);
  // 長局：規定那一則已經不在送出的前文裡，另外給她寫過的全部
  assert.doesNotMatch(storyTurnNotes({ turns: turns.slice(1), userTexts: [rule], names }).split("【從這裡接】")[0], /青鳥/);
  // 沒有規定時，跟以前一樣算重複
  assert.match(usedPhrasesNote({ texts: reports, names }), /青鳥收到/);
});

test("114 暗號、稱呼、角色卡的口頭禪；一般對白不算規定", () => {
  assert.deepEqual(fixedLines(["今晚的暗號是「紅磚落地」。", "以後都叫我「小船長」", "他每次都說：先把燈關上"]), ["紅磚落地", "小船長", "先把燈關上"]);
  assert.deepEqual(fixedLines(["「我今天很累」我靠著他。", "他推開門，說「進來吧」。"]), []);
  const texts = ["「先把燈關上再說。」他把外套掛好。", "「先把燈關上再說。」他把鞋子排好。"];
  assert.ok(collectUsedPhrases({ texts, names }).phrases.some(p => p.includes("燈關上")));
  assert.ok(!collectUsedPhrases({ texts, names, persona: "口頭禪是「先把燈關上再說」，做事仔細。" }).phrases.some(p => p.includes("燈關上")));
});

test("115 獨立分線不帶局外行程；一般劇情照舊；性格照帶", async t => {
  const [c] = await setupLongStory();
  const cal = await import("../../lib/calendar-storage");
  const { formatIsoDate, getWeekStartIso } = await import("../../lib/calendar-utils");
  const now = new Date();
  const items = cal.normalizeGeneratedScheduleItems([{ date: formatIsoDate(now), startTime: "00:00", endTime: "23:59", location: "河堤公寓", title: "煮味噌湯看推理小說" }]);
  cal.saveCalendarWeekPlan({ id: "w", ownerType: "character", ownerId: c.id, weekStart: getWeekStartIso(now), updatedAt: "", items } as never);
  const { generateStoryCompletion } = await import("../../lib/story-engine");
  const log = fakeModel(t, () => "<content>山門關著。</content><summary>守夜。</summary>");
  const history = [{ id: "m1", sessionId: "s", role: "user", rawContent: "這一局是古代，寺裡只剩我們。", createdAt: now.toISOString() }] as never;
  await generateStoryCompletion(c.id, history, { storyMemory: { independent: true } });
  const alone = log.sent.map(m => m.content).join("\n");
  assert.doesNotMatch(alone, /味噌湯|河堤公寓|推理小說/);
  assert.match(alone, /當前正在進行的日程：不帶入，照這條分線裡寫的/);
  assert.match(alone, /話少，做事乾脆/);
  await generateStoryCompletion(c.id, history);
  assert.match(log.sent.map(m => m.content).join("\n"), /味噌湯/);
  assert.equal(log.calls, 2);
});

test("125 點名或只有一個人答得出來時可以連續開口；原本的規則一字不少，存著的舊預設也換", () => {
  assert.ok(GROUP_ORDER_VARY_RULE.startsWith(PREV_GROUP_ORDER_VARY_RULE.slice(0, -1)), "原本的規則整句還在");
  assert.match(GROUP_ORDER_VARY_RULE, /點名的人，或只有一個人看得到、聽得到、答得出來時[^\n]*可以連續幾輪都先開口/);
  assert.equal(adaptPresetFactoryText(`前\n${PREV_GROUP_ORDER_VARY_RULE}\n後`), `前\n${GROUP_ORDER_VARY_RULE}\n後`);
  assert.equal(adaptPresetFactoryText(GROUP_ORDER_VARY_RULE), GROUP_ORDER_VARY_RULE, "新的不會再加一次");
  assert.equal(adaptPresetFactoryText("- 我自己寫的：發言順序隨意。"), "- 我自己寫的：發言順序隨意。");
  assert.ok(JSON.stringify(createBuiltinPreset()).includes("可以連續幾輪都先開口"));
});

test("129 共創「最近全文章節」選 0：一章全文都不帶，目錄和摘要照帶；選 1 只帶最近一章", async () => {
  const { newChar } = await import("./helpers/memory-kit");
  const { createCoCreateSession, saveCoCreateSession } = await import("../../lib/cocreate-storage");
  const { previewCoCreatePromptPayload } = await import("../../lib/cocreate-engine");
  const { id } = newChar();
  const base = createCoCreateSession("渡口", id);
  const at = new Date().toISOString();
  const chapter = (num: number, extra: object) => ({ ...base.chapters[0], id: `c${num}`, num, title: `第${num}章`, titleEn: "", words: 10, content: "", summary: "", ...extra });
  const seen = async (recentFullTextChapters: number) => {
    const session = { ...base, settings: { ...base.settings, recentFullTextChapters }, activeChapterId: "c3", chapters: [
      chapter(1, { archivedAt: at, content: "代號是靛藍七號。", summary: "兩人領到代號。" }), chapter(2, { archivedAt: at, content: "墨水把船票沾黑了。", summary: "船票弄髒了。" }), chapter(3, {})] };
    saveCoCreateSession(session as never);
    return (await previewCoCreatePromptPayload(session as never, "write")).messages.map(m => typeof m.content === "string" ? m.content : "").join("\n");
  };
  const none = await seen(0);
  assert.doesNotMatch(none, /靛藍七號|墨水把船票沾黑了/);
  assert.match(none, /兩人領到代號[\s\S]*船票弄髒了/);
  const last = await seen(1);
  assert.doesNotMatch(last, /靛藍七號/);
  assert.match(last, /墨水把船票沾黑了/);
});
