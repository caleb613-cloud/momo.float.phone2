// 劇情的世界狀態：假模型，不打真的 API。
import test from "node:test";
import assert from "node:assert/strict";
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { buildStoryWorld, buildStoryWorldPrompt, extractStoryWorld, lockStoryWorldItem, parseStoryWorldOps, removeStoryWorldItem, saveStoryWorldItem, storyWorldForPrompt, storyWorldLine, type StoryWorldEdit, type StoryWorldItem, type StoryWorldOp } from "../../lib/story-world";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { createOrGetStorySession, deleteStoryMessage, deleteStoryMessagesFrom, editStoryMessage, loadStoryMessages, loadStoryProjectionEntries, loadStorySessions, pushStoryMessage, replaceStoryMessages, updateStorySession } from "../../lib/story-storage";
import { deserializeValue, serializeValue } from "../../lib/data-management/serializers";

let n = 0;
const newId = () => `w${++n}`;
const at = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
const body = "<content>\n他把傘收起來。\n</content>\n<summary>\n兩人到了門口。\n</summary>";
type Turn = { id: string; role: string; createdAt: string; worldOps?: StoryWorldOp[]; rawContent?: string };
const line = (items: StoryWorldItem[]) => items.map(storyWorldLine);
/** 一段一段接下去寫，編號照當時送出去的 */
const write = (turns: Turn[], block: string, edits: StoryWorldEdit[] = [], complete = true) => {
  const shown = storyWorldForPrompt(buildStoryWorld(turns, edits).items);
  const i = turns.length;
  return [...turns, { id: `m${i}`, role: "assistant", createdAt: at(i * 10), rawContent: "", worldOps: parseStoryWorldOps(block, shown, newId, complete) }];
};
const START = "場景｜地點｜巷口的雜貨店\n場景｜時間｜傍晚\n人物｜阿澈｜在哪｜雜貨店門口\n人物｜阿澈｜狀況｜右手包著紗布\n物品｜鑰匙｜在阿澈手上\n關係｜阿澈｜小滿｜想靠近，不敢說\n關係｜小滿｜阿澈｜還在生氣\n秘密｜信沒有寄出去｜阿澈\n未了｜答應修好收音機｜零件還沒到";

test("更新：只寫有變的；換地方、換手、關係兩個方向各自改", () => {
  let turns = write([], START);
  const first = buildStoryWorld(turns);
  assert.equal(first.items.length, 9);
  assert.equal(first.checks.length, 0);
  turns = write(turns, "場景｜地點｜車站\n更新｜5｜在小滿手上\n關係｜小滿｜阿澈｜氣消了\n秘密｜信沒有寄出去｜阿澈、小滿\n結束｜9\n無");
  const { items, checks } = buildStoryWorld(turns);
  assert.deepEqual(line(items), ["地點：車站", "時間：傍晚", "阿澈・在哪：雜貨店門口", "阿澈・狀況：右手包著紗布", "鑰匙：在小滿手上", "阿澈對小滿：想靠近，不敢說", "小滿對阿澈：氣消了", "信沒有寄出去（知道的人：阿澈、小滿）"]);
  assert.equal(checks.length, 0);
  // 看得到是哪一段改的
  assert.equal(items[0].from, "m1"); assert.equal(items[1].from, "m0"); assert.equal(items[4].from, "m1");
});

test("同名的人分得開；分不出是哪一個就待核對", () => {
  let turns = write([], "人物｜小雨（同事）｜在哪｜辦公室\n人物｜小雨（妹妹）｜在哪｜家裡");
  assert.equal(buildStoryWorld(turns).items.length, 2);
  turns = write(turns, "人物｜小雨｜在哪｜醫院\n人物｜小雨(妹妹)｜在哪｜學校");
  const now = buildStoryWorld(turns);
  assert.deepEqual(line(now.items), ["小雨（同事）・在哪：辦公室", "小雨（妹妹）・在哪：學校"]);
  assert.match(now.checks[0].raw, /小雨・在哪：醫院/);
  // 只有一個人叫這名字：漏寫身分還是同一個人
  const one = write(write([], "人物｜小雨（同事）｜在哪｜辦公室"), "人物｜小雨｜在哪｜醫院");
  assert.deepEqual(line(buildStoryWorld(one).items), ["小雨（同事）・在哪：醫院"]);
});

test("鎖住：模型改不動、結束不了、換寫法也不行；解開後才跟著變", () => {
  let turns = write([], START), edits: StoryWorldEdit[] = [];
  const key = () => buildStoryWorld(turns, edits).items.find(item => item.who === "鑰匙")!;
  edits = lockStoryWorldItem(edits, key(), true, at(5));
  assert.equal(key().from, "m0", "鎖住還是看得到哪一段改的");
  turns = write(turns, "物品｜鑰匙｜掉進水溝\n更新｜5｜不見了\n結束｜5", edits);
  assert.equal(key().text, "在阿澈手上"); assert.equal(key().locked, true);
  assert.match(buildStoryWorldPrompt({ turns, edits, names: { user: "小滿" } }).text, /鑰匙：在阿澈手上（鎖住，禁止改）/);
  edits = lockStoryWorldItem(edits, key(), false, at(15));
  assert.equal(key().text, "在阿澈手上", "解開時維持她看到的樣子");
  turns = write(turns, "物品｜鑰匙｜在小滿手上", edits);
  assert.equal(key().text, "在小滿手上");
  // 還沒寫完的那一輪，她中途鎖住也算
  edits = lockStoryWorldItem([], buildStoryWorld(turns.slice(0, 1)).items.find(item => item.who === "鑰匙")!, true, at(9));
  assert.equal(key().text, "在阿澈手上");
});

test("她改的、補的、刪的：當下算數，之後故事真的變了才變", () => {
  let turns = write([], START), edits: StoryWorldEdit[] = [];
  const now = () => buildStoryWorld(turns, edits).items;
  const hand = now().find(item => item.to === "狀況")!;
  edits = saveStoryWorldItem(edits, now(), { ...hand, text: "右手骨折" }, hand.id, at(5));
  edits = saveStoryWorldItem(edits, now(), { kind: "person", who: "阿澈", to: "穿著", text: "舊襯衫" }, undefined, at(6));
  // 補一條其實是現有那一項：改那一項，不多一條
  edits = saveStoryWorldItem(edits, now(), { kind: "scene", who: "時間", text: "深夜" }, undefined, at(6));
  edits = removeStoryWorldItem(edits, now().find(item => item.kind === "open")!, at(7));
  assert.equal(now().length, 9);
  assert.equal(now().find(item => item.id === hand.id)?.mine, true);
  turns = write(turns, "未了｜答應修好收音機｜零件還沒到\n人物｜阿澈｜穿著｜雨衣", edits);
  assert.deepEqual(line(now()).filter(text => /狀況|穿著|收音機|時間/.test(text)), ["時間：深夜", "阿澈・狀況：右手骨折", "阿澈・穿著：雨衣"]);
});

test("殘缺、讀不懂：標待核對，不蓋舊的；她可以照著補或丟掉", () => {
  let turns = write([], START);
  turns = write(turns, "場景｜車站｜晚上\n人物｜阿澈｜在車站\n更新｜99｜不存在\n更新｜5｜\n她把鑰匙拿走了\n心情｜阿澈｜開心\n場景｜時間｜半夜\n物品｜鑰匙｜在小", [], false);
  const { items, checks } = buildStoryWorld(turns);
  assert.equal(items.find(item => item.who === "鑰匙")?.text, "在阿澈手上");
  assert.equal(items.find(item => item.who === "地點")?.text, "巷口的雜貨店");
  assert.equal(items.find(item => item.who === "時間")?.text, "半夜", "寫完整的那幾行照收");
  assert.equal(checks.length, 6, "一段最多留六條");
  const last = buildStoryWorld(write(write([], START), "物品｜鑰匙｜在小", [], false)).checks[0];
  assert.deepEqual([last.raw, last.from, last.guess?.who], ["物品｜鑰匙｜在小", "m1", "鑰匙"]);
  // 後來寫清楚了，待核對就不用留
  assert.equal(buildStoryWorld(write(write(write([], START), "物品｜鑰匙｜在小", [], false), "物品｜鑰匙｜在小滿手上")).checks.length, 0);
  assert.equal(buildStoryWorld(turns, [removeStoryWorldItem([], checks[0], at(99))[0]]).checks.length, 5);
});

test("從回覆拆走：正文照存，後面沒收尾、放錯位置、使用者自己加的欄位都不受影響", () => {
  const take = (raw: string, finished = true) => extractStoryWorld(raw, { shown: [], newId, finished });
  const ok = take(`<think>要寫 <story_world> 物品｜想錯的｜x</think>${body}\n<story_world>\n物品｜傘｜在門邊\n</story_world>`);
  assert.ok(ok.text.endsWith("</summary>")); assert.equal(ok.worldOps?.length, 1);
  assert.equal(take(body).text, body); assert.equal(take(body).worldOps, undefined);
  assert.equal(take(`${body}\n<story_world>\n無\n</story_world>`).worldOps, undefined);
  for (const tail of ["<story_world>\n物品｜傘｜在門", "<story_world>\n物品｜傘｜在門邊\n</story_wor", "<story_world>", "<story_wo"]) {
    const out = take(`${body}\n${tail}`, false);
    assert.equal(out.text, body, tail);
    assert.ok(!out.worldOps || out.worldOps.every(op => op.t === "check"), tail);
  }
  // 沒收尾、但模型是自己寫完的：照收
  assert.equal(take(`${body}\n<story_world>\n物品｜傘｜在門邊`).worldOps?.[0].t, "set");
  const own = take("<story_world>\n物品｜傘｜在門邊\n<mood>\n有點悶\n</mood>\n<content>\n他坐下。\n</content>");
  assert.match(own.text, /<mood>\n有點悶\n<\/mood>[\s\S]*他坐下/); assert.equal(own.worldOps?.[0].t, "set");
});

test("帶進去的有上限：場景、提到的、鎖住的、最近變的先帶；規矩用禁止", () => {
  let turns: Turn[] = write([], START);
  for (let i = 0; i < 300; i += 1) turns = [...turns, { id: `x${i}`, role: "assistant", createdAt: at(20 + i), worldOps: [{ t: "set", id: newId(), kind: "item", who: `雜物${i}`, text: `放在第${i}格` }, { t: "set", id: newId(), kind: "open", who: `${i * 7919}號事件${i}`, text: "" }] }];
  let edits = lockStoryWorldItem([], buildStoryWorld(turns).items.find(item => item.who === "雜物3")!, true, at(900));
  edits = [...edits];
  const start = Date.now();
  const { text, shown } = buildStoryWorldPrompt({ turns: [...turns, { id: "u", role: "user", createdAt: at(999), rawContent: "我打開第7格，拿出雜物7。" }], edits, names: { user: "小滿" } });
  assert.ok(Date.now() - start < 500, `${Date.now() - start}ms`);
  assert.ok(shown.length <= 40 && text.length < 3600, `${shown.length} ${text.length}`);
  for (const who of ["地點", "時間", "雜物3", "雜物7", "雜物299", "阿澈"]) assert.ok(shown.some(item => item.who === who), who);
  assert.ok(!shown.some(item => item.who === "雜物20"));
  assert.ok((text.match(/禁止/g) ?? []).length >= 8);
  assert.ok(!/例如|比如|像是/.test(text));
});

const story = (over: Record<string, unknown> = {}, session?: ReturnType<typeof createOrGetStorySession>) => {
  const { id } = newChar();
  const s = session ?? createOrGetStorySession(id, { branchId: `b-${id}`, independentStory: true, ...over });
  const now = () => loadStorySessions().find(item => item.id === s.id)!;
  const send = async (words: string) => {
    const { generateStoryCompletion } = await import("../../lib/story-engine");
    pushStoryMessage({ sessionId: s.id, role: "user", rawContent: words });
    await new Promise(resolve => setTimeout(resolve, 3));
    const result = await generateStoryCompletion(id, loadStoryMessages(s.id), { script: now().script, fileEdits: now().fileEdits, sessionFoldTags: now().foldTags, world: now().worldOn ? { edits: now().worldEdits } : undefined, participantIds: now().participantIds, storyMemory: { independent: now().independentStory } });
    const saved = pushStoryMessage({ sessionId: s.id, role: "assistant", rawContent: result.rawText, renderedContent: result.renderedText, storySummary: result.storySummary, ...(result.cut ? { cut: result.cut } : {}), ...(result.fileOps ? { fileOps: result.fileOps } : {}), ...(result.worldOps ? { worldOps: result.worldOps } : {}) });
    await new Promise(resolve => setTimeout(resolve, 3));
    return { saved, sent: result.promptMessages.map(message => message.content).join("\n") };
  };
  return { id, session: s, now, send, world: () => buildStoryWorld(loadStoryMessages(s.id), now().worldEdits) };
};
const reply = (block: string) => `${body}\n<story_file>\n日子｜四月，搬回來\n</story_file>\n<story_world>\n${block}\n</story_world>`;

test("一輪一次 API；正文、摘要、故事檔案照舊；只斷在世界狀態不算沒寫完", async () => {
  const s = story();
  assert.equal(s.now().worldOn, true, "新的局會記");
  setModel(() => reply(START));
  const { saved } = await s.send("我站在門口。");
  assert.equal(calls.length, 1);
  assert.ok(!/story_world|雜貨店/.test(saved.rawContent + saved.renderedContent + saved.storySummary));
  assert.equal(saved.storySummary, "兩人到了門口。"); assert.equal(saved.fileOps?.length, 1);
  setModel(() => ({ truncated: `${body}\n<story_world>\n場景｜地點｜車` }));
  const cut = await s.send("走吧。");
  assert.equal(calls.length, 1); assert.equal(cut.saved.cut, undefined);
  assert.match(cut.sent, /# 世界狀態[\s\S]*地點：巷口的雜貨店/);
  assert.equal(s.world().items.find(item => item.who === "地點")?.text, "巷口的雜貨店");
  assert.equal(s.world().checks.length, 1);
  setModel(() => body); await s.send("好。");
  assert.equal(calls.length, 1, "漏寫不重打"); assert.equal(s.world().items.length, 9);
});

test("重寫、刪除、往回退：那段造成的改變跟著退；失敗放回來、只改字不影響", async () => {
  const s = story();
  setModel(() => reply(START)); await s.send("一");
  setModel(() => reply("場景｜地點｜車站\n結束｜9")); const { saved } = await s.send("二");
  const place = () => s.world().items.find(item => item.who === "地點")?.text;
  assert.deepEqual([place(), s.world().items.length], ["車站", 8]);
  editStoryMessage(saved.id, "<content>\n我改過字\n</content>"); assert.equal(place(), "車站");
  const kept = loadStoryMessages(s.session.id);
  deleteStoryMessagesFrom(s.session.id, saved.id);
  assert.deepEqual([place(), s.world().items.length], ["巷口的雜貨店", 9]);
  replaceStoryMessages(s.session.id, kept); assert.equal(place(), "車站");
  deleteStoryMessagesFrom(s.session.id, saved.id);
  setModel(() => reply("場景｜地點｜河堤")); await s.send("二，重寫");
  assert.deepEqual([place(), s.world().items.length], ["河堤", 9]);
  deleteStoryMessage(loadStoryMessages(s.session.id)[1].id);
  assert.deepEqual(line(s.world().items), ["地點：河堤"]);
});

test("舊的局：沒有這欄就是關，送出去的跟以前一字不差；開了從現在記，舊段落不改", async () => {
  const s = story();
  updateStorySession(s.session.id, { worldOn: undefined });
  setModel(() => body);
  const old = await s.send("一");
  assert.ok(!/世界狀態|story_world/.test(old.sent));
  assert.equal(old.saved.worldOps, undefined);
  const before = JSON.stringify(loadStoryMessages(s.session.id));
  updateStorySession(s.session.id, { worldOn: true });
  setModel(() => reply("場景｜地點｜車站"));
  const next = await s.send("二");
  assert.match(next.sent, /# 世界狀態\n還是空的/);
  assert.equal(JSON.stringify(loadStoryMessages(s.session.id).slice(0, 2)), before);
  // 關掉：不帶、不收，記過的留著
  updateStorySession(s.session.id, { worldOn: false });
  setModel(() => body);
  assert.ok(!/世界狀態/.test((await s.send("三")).sent));
  assert.equal(s.world().items.length, 1);
  // 主線關掉過，新分線照著關；沒動過的新分線會記
  assert.equal(createOrGetStorySession(s.id, { branchId: "x1", baseSession: s.now() }).worldOn, false);
  assert.equal(createOrGetStorySession(s.id, { branchId: "x2" }).worldOn, true);
  assert.equal(createOrGetStorySession(s.id, { branchId: "x2" }).worldEdits, undefined);
});

test("不進記憶、不帶到聊天；每局分開；三個人、自訂欄位照常", async () => {
  const s = story({ independentStory: false }), b = `${s.id}-b`, c = `${s.id}-c`;
  const main = loadCharacters()[0];
  saveCharacters([main, { ...main, id: b, name: "小棠" }, { ...main, id: c, name: "老周" }]);
  updateStorySession(s.session.id, { ownerType: "group", ownerId: "g1", participantIds: [s.id, b, c], foldTags: "think,mood" });
  setModel(() => `${body}\n<mood>\n悶\n</mood>\n<story_world>\n秘密｜老周賣掉了船｜老周、小棠\n關係｜小棠｜老周｜替他瞞著\n</story_world>`);
  const { saved, sent } = await s.send("我看著他們。");
  for (const name of ["阿澈", "小棠", "老周"]) assert.match(sent, new RegExp(`\\d\\. ${name}`), "三個人都在場");
  assert.match(saved.rawContent, /<mood>/); assert.equal(s.world().items.length, 2);
  // 記憶讀劇情摘要、聊天讀那一段的原文：兩邊都沒有
  assert.ok(loadStoryProjectionEntries(s.id).length > 0);
  assert.ok(!JSON.stringify(loadStoryProjectionEntries(s.id)).includes("賣掉了船"));
  assert.ok(!`${saved.rawContent}${saved.renderedContent}${saved.storySummary}`.includes("賣掉了船"));
  const other = createOrGetStorySession(s.id, { branchId: "other" });
  assert.equal(buildStoryWorld(loadStoryMessages(other.id), other.worldEdits).items.length, 0);
});

test("備份再還原：變動、她改的、鎖住、開關都還在", async () => {
  const s = story();
  setModel(() => reply(`${START}\n亂寫一行`)); await s.send("一");
  const first = s.world().items[0];
  updateStorySession(s.session.id, { worldEdits: lockStoryWorldItem([], first, true) });
  const back = await deserializeValue(JSON.parse(JSON.stringify(await serializeValue({ session: s.now(), messages: loadStoryMessages(s.session.id) })))) as { session: ReturnType<typeof s.now>; messages: ReturnType<typeof loadStoryMessages> };
  assert.equal(back.session.worldOn, true);
  assert.deepEqual(buildStoryWorld(back.messages, back.session.worldEdits), s.world());
  assert.equal(s.world().checks.length, 1);
});

test("串流回來的一樣收", async () => {
  const s = story(), real = globalThis.fetch;
  const parts = reply(START).match(/[\s\S]{1,9}/g)!;
  let times = 0;
  globalThis.fetch = (async () => { times += 1; return new Response([...parts.map((content, i) => `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: i === parts.length - 1 ? "stop" : null }] })}\n\n`), "data: [DONE]\n\n"].join(""), { headers: { "content-type": "text/event-stream" } }); }) as never;
  try { assert.ok(!(await s.send("一")).saved.rawContent.includes("story_world")); } finally { globalThis.fetch = real; }
  assert.equal(times, 1); assert.equal(s.world().items.length, 9);
});

test("不在名單上的人：提示詞寫明誰知道，禁止別人說破；鎖住的真的送出去、模型改寫也不收", async () => {
  const s = story();
  setModel(() => reply(START)); await s.send("一");
  const hand = s.world().items.find(item => item.to === "狀況")!;
  updateStorySession(s.session.id, { worldEdits: lockStoryWorldItem([], hand, true) });
  setModel(() => reply("人物｜阿澈｜狀況｜完全好了\n更新｜4｜沒受傷\n結束｜4"));
  const { sent } = await s.send("二");
  assert.match(sent, /信沒有寄出去（知道的人：阿澈）/);
  assert.match(sent, /秘密只有名單上的人知道。禁止讓名單以外的人說破、暗示或照著行動。/);
  assert.match(sent, /阿澈・狀況：右手包著紗布（鎖住，禁止改）/);
  assert.equal(s.world().items.find(item => item.id === hand.id)?.text, "右手包著紗布");
});

test("關係寫成「對小滿」也只留名字，跟原本那條是同一項；以前存的照樣不重複", () => {
  let turns = write([], "關係｜阿澈｜對小滿｜放心不下\n關係｜小滿｜對方｜不熟");
  assert.deepEqual(line(buildStoryWorld(turns).items), ["阿澈對小滿：放心不下", "小滿對對方：不熟"]);
  turns = write(turns, "關係｜阿澈｜小滿｜氣消了");
  assert.equal(line(buildStoryWorld(turns).items).filter(l => l.startsWith("阿澈")).join(), "阿澈對小滿：氣消了");
  assert.equal(storyWorldLine({ kind: "relation", who: "阿澈", to: "對小滿", text: "想念" }), "阿澈對小滿：想念");
});
