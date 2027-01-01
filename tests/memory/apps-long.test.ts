// 漫卷、共創、冒險長局（30 回）：用過的描述不再寫、結尾不被切、前文不消失；各自的玩法（選選項、她決定寫什麼、玩家選路）不變。假模型。
import test from "node:test";
import assert from "node:assert/strict";
import { dumpSent, fakeModel, setupLongStory, storyEnd, storyProse, storySummary } from "./helpers/long-story";
import { estimateTokens } from "../../lib/token-counter";

const tail = (label: string, i: number) => `${label}-第${String(i).padStart(2, "0")}回`;
const DUMP = [3, 15, 30];

test("漫卷 30 回：跨章前文塞不下時用章節總結補上；清單不含臺詞格式，不叫他自己推進", async t => {
  const [c] = await setupLongStory();
  const { generateVnCompletion, summarizeVnChapter } = await import("../../lib/vn-engine");
  const { createOrGetVnSession, archiveChapter, startNewChapter, updateChapterSummary } = await import("../../lib/vn-storage");
  const { loadMemoryConfig } = await import("../../lib/memory-storage");
  const budget = loadMemoryConfig().shortTermTokenBudget;
  const frames = (i: number) => `<content>\n<scene bg="河堤" sprite="微笑">\n${storyProse(i, "阿澈", 22).split("\n\n").map(p => /^「/.test(p) ? `阿澈|"${p.slice(1, -1)}"` : p).join("\n")}\n</scene>\n<options>"往上走"|"停下來"</options>\n</content>`;
  let round = 0;
  const log = fakeModel(t, () => frames(round));
  const session = createOrGetVnSession(c.id);
  startNewChapter(session.id, "第一章");
  const history: Array<{ id: string; sessionId: string; role: "user" | "assistant"; rawContent: string; chapterIndex: number; createdAt: string }> = [];
  const push = (role: "user" | "assistant", rawContent: string, chapterIndex: number) => history.push({ id: `v${history.length}`, sessionId: session.id, role, rawContent, chapterIndex, createdAt: new Date(Date.now() - 1e7 + history.length * 1000).toISOString() });
  for (round = 1; round <= 30; round += 1) {
    const chapter = round <= 10 ? 0 : 1;
    if (round === 11) {
      archiveChapter(session.id, 0);
      updateChapterSummary(session.id, 0, `${storySummary(1)}之後兩人一路往上，走過書店、甲板和車站。`);
      startNewChapter(session.id, "第二章");
    }
    push("user", round % 2 ? "往上走" : "停下來", chapter);
    const result = await generateVnCompletion(c.id, history as never);
    push("assistant", result.rawText, chapter);
    assert.equal(log.calls, round);
    if (DUMP.includes(round)) dumpSent(tail("漫卷", round), log.sent);
    assert.ok(log.sent.some(m => m.content.includes("故事裡的見面")), "見得到面那段也在");
    const bodies = log.sent.filter(m => m.role === "assistant").map(m => m.content);
    bodies.forEach(body => assert.ok(history.some(m => m.role === "assistant" && body.includes(m.rawContent)), "前文原樣"));
    assert.ok(bodies.reduce((sum, b) => sum + estimateTokens(b), 0) <= budget);
    assert.ok(round === 1 || log.sent.some(m => m.content.includes("黃銅鑰匙")), `第 ${round} 回`);
    if (round > 5) {
      const used = log.sent.find(m => m.content.startsWith("【前文用過"))!.content;
      assert.match(used, /(?:把額頭抵在|一手撐住門框|左手還握著)/); assert.match(used, /右臂/);
      assert.doesNotMatch(used, /大半段落都用人名|阿澈\|/);
    }
    assert.ok(!log.sent.some(m => m.content.includes("【這一輪由")), "推進照節拍與選項");
  }
  assert.ok(log.sent.some(m => m.content.includes("前面幾章發生過的事（章節總結")));
  let body = "";
  t.mock.method(globalThis, "fetch", async (_u: unknown, init?: { body?: string }) => { body = String(init?.body); return new Response(JSON.stringify({ choices: [{ message: { content: "總結" } }] }), { status: 200 }); });
  await summarizeVnChapter(c.id, history.slice(0, 2) as never).catch(() => undefined);
  if (body) assert.ok(JSON.parse(body).max_tokens >= 2000, "總結不在半路被切");
});

test("共創 30 回：回覆結尾不被切；正文創作附用過的描述、討論模式不附；整章正文與章節摘要照原設定", async t => {
  const [c] = await setupLongStory();
  const { generateCoCreateReply } = await import("../../lib/cocreate-engine");
  const { createCoCreateSession } = await import("../../lib/cocreate-storage");
  const long = `${"這一章我想先把倉庫那場拆開來看，人物的動機要再往前推一點。".repeat(120)}最後一句：鑰匙留到第三章再用。`;
  let round = 0;
  const log = fakeModel(t, () => (round === 3 ? long : `第${round}回：我把這段寫進正文了，你看看節奏。`));
  let session = createCoCreateSession("河堤來信", c.id);
  session = { ...session, cast: [{ id: "c1", name: "阿澈", nameEn: "CHE", role: "主角", desc: "" } as never], chapters: [{ id: "ch1", num: "1", title: "倉庫", titleEn: "WAREHOUSE", words: 0, content: "" }], activeChapterId: "ch1" };
  const say = (role: "user" | "assistant", content: string) => ({ id: `m${session.messages.length}`, role, content, createdAt: new Date(Date.now() - 1e7 + session.messages.length * 1000).toISOString() }) as never;
  for (round = 1; round <= 30; round += 1) {
    session = { ...session, messages: [...session.messages, say("user", `第${round}回：接著寫下一段`)] };
    const before = log.calls;
    const reply = await generateCoCreateReply(session, "write");
    assert.equal(log.calls, before + 1);
    if (round === 3) assert.equal(reply.content, long, "三千多字的回覆一字不少");
    if (DUMP.includes(round)) dumpSent(tail("共創", round), log.sent);
    assert.ok(log.sent.some(m => m.content.includes("故事裡的見面")), "見得到面那段也在");
    const all = log.sent.map(m => m.content).join("\n");
    if (round > 1) assert.ok(all.includes(storyEnd(round - 1)), "目前這章送到最後一句");
    if (round === 4) assert.ok(all.includes("鑰匙留到第三章再用。"), "下一輪也看得到那則回覆的結尾");
    if (round > 5) {
      const used = log.sent.find(m => m.content.startsWith("【前文用過"))!.content;
      assert.match(used, /(?:把額頭抵在|一手撐住門框|左手還握著)/);
      assert.match(used, /禁止因此去改已經寫好的段落/);
      assert.ok(!used.includes("阿澈"));
    }
    assert.ok(!/【這一輪由|【從這裡接】/.test(all), "寫什麼由她說");
    session = { ...session, messages: [...session.messages, say("assistant", reply.content)], chapters: session.chapters.map(ch => ({ ...ch, content: [ch.content, storyProse(round)].filter(Boolean).join("\n\n") })) };
  }
  await generateCoCreateReply({ ...session, messages: [...session.messages, say("user", "這章的伏筆夠嗎")] }, "discuss");
  assert.ok(!log.sent.some(m => m.content.startsWith("【前文用過")));
});

test("共創動作：一次追加很長的正文、讀很長的章節，結尾都不被切", async () => {
  const { executeCoCreateToolCalls } = await import("../../lib/cocreate-tools");
  const { createCoCreateSession } = await import("../../lib/cocreate-storage");
  const [c] = await setupLongStory();
  const session = { ...createCoCreateSession("長章", c.id), chapters: [{ id: "ch1", num: "1", title: "倉庫", titleEn: "W", words: 0, content: "" }], activeChapterId: "ch1" };
  const long = `${storyProse(2).repeat(40)}\n\n全章最後一句。`;
  const out = executeCoCreateToolCalls(session as never, [{ name: "追加", args: { path: "/章節/1/正文", content: long } }] as never, 1, [], { autoAccept: true });
  assert.ok(out.results[0].success, JSON.stringify(out.results[0]));
  assert.ok(out.session.chapters[0].content!.endsWith("全章最後一句。"));
  const read = executeCoCreateToolCalls(out.session, [{ name: "檢視", args: { path: "/章節/1/正文" } }] as never, 2, [], { autoAccept: true });
  assert.match(read.resultContent, /全章最後一句。/);
  assert.match(read.resultContent, /判斷下一步/);
});

test("冒險 30 回：旁白用過的描述不再寫；玩家的話、擲骰不列；推進照玩家選的", async t => {
  const { resolveRound, expandEvent } = await import("../../lib/map-rpg-engine");
  let round = 0;
  const scene = (i: number) => JSON.stringify({ narration: storyProse(i, "阿澈", 4), npc_lines: [{ speaker: "老周", text: "上面風大，別走散。" }], situation: "還在往上", choices: [{ label: "推門" }, { label: "退回去" }], journal: storySummary(i), gained: [], lost: [], advance: false, ending: false, move_to: "", world_events: [] });
  const log = fakeModel(t, () => scene(round));
  const api = { id: "a", name: "a", provider: "openai", baseUrl: "http://127.0.0.1:9/v1", apiKey: "k", defaultModel: "m" } as never;
  const base = { worldLore: "會往上長的城", currentLocation: "倉庫", eventType: "main_quest", eventBrief: "找到頂樓", companionNames: ["阿澈"], playerName: "小滿", recentJournal: [] as string[], keyChoices: [], gameTime: "第1天 · 清晨" };
  const stream: string[] = [];
  const journal: string[] = [];
  for (round = 1; round <= 30; round += 1) {
    const ctx = { ...base, previousDialogue: stream.join("\n"), recentJournal: journal };
    const words = "我把燈舉高往上照一照";
    const out = round === 1 ? await expandEvent(ctx as never, [], api) : await resolveRound(ctx as never, [{ speaker: "小滿", speech: words, action: words } as never], api);
    assert.equal(log.calls, round);
    assert.equal(out.choices?.length, 2, "選項照樣由玩家選");
    if (DUMP.includes(round)) dumpSent(tail("冒險", round), log.sent);
    assert.ok(log.sent.some(m => m.content.includes("見得到面、可以面對面互動")), "見得到面那段也在");
    const sent = log.sent[1].content;
    if (round > 1) { assert.ok(sent.includes("黃銅鑰匙")); assert.ok(sent.includes(storyEnd(round - 1))); }
    if (round > 5) {
      // 後面接著「最常犯的再看一次」，那段不算在用詞清單裡
      const from = sent.indexOf("# 旁白用詞"), end = sent.indexOf("再看一次", from);
      assert.ok(end > from, "文風短提醒在最後");
      const used = sent.slice(from, end);
      assert.match(used, /(?:把額頭抵在|一手撐住門框|左手還握著)/);
      assert.doesNotMatch(used, /燈舉高|D100|老周/);
      assert.ok(used.length < 700);
    }
    assert.doesNotMatch(sent, /【這一輪由/);
    stream.push(...out.dialogues.map(d => (d.speaker === "narrator" ? d.text : `${d.speaker}: ${d.text}`)), `小滿: ${words}`, "小滿 · 推門（力量 50）: D100 = 32 → 成功");
    journal.push(out.journalEntry ?? "");
  }
});
