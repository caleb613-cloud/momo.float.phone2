// 長文十項：明確拒絕不能在一起、正在用的東西不列禁用、不換句話追問、不編已答應的人、切入點和醒來不重複、劇情欄位、日記、醒來獨處、雙語
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { STRATEGY_KEY, answerStrategyScene, finishStrategyGame, isClearRefusal, loadStrategyGames, rerollStrategyScene, saysTogether, type StrategyGame } from "../../lib/strategy-book";
import { collectUsedPhrases, storyAdvanceNote, usedPhrasesNote } from "../../lib/story-continuity";
import { OFFLINE_FOCUS_HINTS, buildOfflineTurnReminder, noteOfflineFocus, offlineFocusTurn } from "../../lib/chat-offline-bridge";
import { appendChatOfflineTurn } from "../../lib/chat-offline-storage";
import { houseProse, houseProseKindForTags, saveProse } from "../../lib/house-prose";
import { dreamStyleReminder } from "../../lib/dream-story";
import { dreamWakeRules } from "../../lib/dream-wake";
import { DREAMS_KEY, DREAM_STORIES_KEY, lastDreamWake } from "../../lib/dream-variety";
import { buildStorySettingsPrompt } from "../../lib/story-engine";
import * as bi from "../../lib/bilingual-prompt-defaults";
import { kvSet } from "../../lib/kv-db";

const names = { char: "阿澈", user: "小晴" };
const NO = "「我拒絕。我不想跟你交往，請不要再追我。」";

// ── 328 ──
test("328 明確拒絕認得出來；玩笑、反話、別的小事、反問不算", () => {
  for (const text of [NO, "小晴往後退一步。「別再追我了。」", "我搖搖頭。「我不想和你在一起。」", "「謝謝你，可是我不能跟你交往。」", "小晴拒絕了他的告白。", "「請停止追求我。」", "「我不想跟你交往，但我們可以當朋友。」"]) assert.ok(isClearRefusal(text, "阿澈", "小晴"), text);
  for (const text of ["「不要走。」", "「我不想跟你分開。」", "「誰說我不想跟你在一起？」", "「我不是不想跟你交往。」", "「我拒絕吃香菜。」", "「我不想跟你交往，騙你的，我答應你。」", "「我不想跟你在一起工作。」", "「別追我，地上滑。」", "「要我放手？我拒絕。」", "「你以為我不想跟你在一起嗎？」", "接過傘。「謝謝。」"]) assert.ok(!isClearRefusal(text, "阿澈", "小晴"), text);
});
test("328 結局有沒有寫成在一起：只認說死的句子", () => {
  const end = (title: string, text = "雨停了。", comment = "") => ({ title, text, comment });
  assert.ok(saysTogether(end("在一起")) && saysTogether(end("雨停", "他們在一起了。")) && saysTogether(end("追到了")));
  for (const e of [end("沒有在一起"), end("雨停", "他們最後沒有在一起。"), end("雨停", "他曾經以為兩人會在一起了。"), end("雨停", "兩把傘收在一起了。"), end("差一點在一起")]) assert.ok(!saysTogether(e), JSON.stringify(e));
});
const game = (id: string, fromZero: boolean, choice?: string): StrategyGame => ({
  id: `g-${id}`, characterId: id, mode: "novel", totalRounds: 5, affection: 100, status: "playing", ...(fromZero ? { fromZero: true, meet: "書店・傍晚・拿錯東西" } : {}), createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
  rounds: [1, 2, 3, 4, 5].map(i => ({ scene: `阿澈在第${i}個路口停下來，回頭等她走近。`, options: ["A", "B", "C"], ...(i < 5 ? { choice: "一起去。", delta: 25, affectionAfter: Math.min(100, i * 25) } : { ...(choice ? { choice } : {}), affectionAfter: 100 }) })),
}) as StrategyGame;
const ending = (delta: string, title: string, text: string) => `【心動】${delta}\n【結局】${title}\n【正文】${text}\n【評語】路上小心。`;
let calls = 0, prompt = "", reply = "";
const model = (text: string) => { reply = text; calls = 0; setModel(() => reply); };
const inner = globalThis.fetch;
globalThis.fetch = (async (url: string, init: { body: string }) => { calls += 1; prompt = JSON.parse(init.body).messages.map((m: { content: string }) => m.content).join("\n"); return (inner as never as (u: string, i: unknown) => Promise<Response>)(url, init); }) as never;

for (const fromZero of [true, false]) test(`328 原例：滿分被拒絕，寫成在一起就不存、不重打；寫成道別才存（${fromZero ? "新局" : "舊局"}）`, async () => {
  const { id } = newChar();
  const g = game(id, fromZero);
  kvSet(STRATEGY_KEY, JSON.stringify([g]));
  model(ending("-10", "在一起", "他們在一起了。"));
  await assert.rejects(answerStrategyScene(g, NO), /你已經拒絕了/);
  assert.equal(calls, 1, "只打一次");
  assert.match(prompt, /明確拒絕交往時，不管幾分都沒有在一起/);
  assert.equal(loadStrategyGames()[0].status, "playing", "這一局留著");
  model(ending("-10", "路口", "他點點頭，把傘留給她，往另一邊走。"));
  const done = await answerStrategyScene(g, NO);
  assert.deepEqual([done.status, done.affection, done.ending?.title], ["ended", 90, "路口"]);
  // 反向：答應了照樣可以在一起
  model(ending("+10", "在一起", "他們在一起了。"));
  assert.equal((await answerStrategyScene(g, "點頭。「好，我們在一起吧。」")).ending?.title, "在一起");
});
test("328 重寫這段、提前結束也照同一條；猜題不受影響", async () => {
  const { id } = newChar();
  const g = game(id, true);
  g.rounds[3].choice = NO;
  kvSet(STRATEGY_KEY, JSON.stringify([g]));
  model("【心動】-10\n【招】道別\n【劇情】\n他停下腳步，點點頭，把傘放在長椅上，轉身離開。\n【選項】\nA. 揮手。「再見。」\nB. 點頭。「保重。」\nC. 轉身。「謝謝。」");
  await rerollStrategyScene(g);
  assert.match(prompt, /追求就到這裡結束/);
  model(ending("-10", "在一起", "他們在一起了。"));
  await assert.rejects(finishStrategyGame(g), /你已經拒絕了/);
  model(ending("0", "在一起", "他們在一起了。"));
  const quiz = { ...g, id: "q", mode: "quiz", rounds: [{ question: "？", options: [], picked: 0, choice: undefined }] } as never as StrategyGame;
  assert.equal((await finishStrategyGame(quiz)).ending?.title, "在一起");
});

test("328 對女角色用「妳」也認得；撒嬌、鬧著玩、已經動心的不算", () => {
  for (const text of ["「我不想跟妳交往。」", "「我拒絕。我不想跟妳交往，請不要再追我。」", "「我不能答應妳，我不想和妳在一起。」", "「我拒絕妳的告白。」", "「我不想當妳的男朋友。」", "「我也喜歡你，但我不能跟你交往。」", "「我不會改變主意，別再追我了。」", "「我不想跟你交往。真的。」"]) assert.ok(isClearRefusal(text, "阿澈", "小晴"), text);
  for (const text of ["「哼，我才不要跟你在一起呢。」", "「哼，我才不要跟妳在一起呢」", "「別再追我了，換我追你。」", "「別再追我了，換我追妳。」", "「別再追我了，我早就喜歡妳了。」", "「別再追我了，你已經追到了。」", "「不要再追我了啦～」", "「我才不想跟你交往。」", "「誰說我不想跟妳在一起？」", "「我不想跟妳交往，騙妳的，我答應妳。」", "「我不想跟妳分開。」"]) assert.ok(!isClearRefusal(text, "阿澈", "小晴"), text);
});
test("328 鬧著玩的回應寫成在一起照樣存、只打一次；對「妳」明確拒絕照樣擋", async () => {
  for (const line of ["「哼，我才不要跟你在一起呢。」", "「別再追我了，換我追你。」"]) {
    const { id } = newChar();
    const g = game(id, true);
    kvSet(STRATEGY_KEY, JSON.stringify([g]));
    model(ending("+10", "在一起", "他們在一起了。"));
    assert.equal((await answerStrategyScene(g, line)).ending?.title, "在一起");
    assert.equal(calls, 1);
  }
  const { id } = newChar();
  const g = game(id, true);
  kvSet(STRATEGY_KEY, JSON.stringify([g]));
  model(ending("-10", "在一起", "她們在一起了。"));
  await assert.rejects(answerStrategyScene(g, "「我不想跟妳交往。」"), /你已經拒絕了/);
});

// ── 352 ──
test("352 職業和正在用的東西不列禁用；長相、身體特徵照樣列", () => {
  const used = (persona: string, texts: string[]) => collectUsedPhrases({ texts, names, persona });
  const tape = ["他按下錄音鍵，等帶子轉起來。", "館裡清點過那條街的錄音。", "錄音裡只有水聲。", "他把錄音倒回開頭。"];
  assert.deepEqual(used("33歲，男，地方文史館的錄音員。溫和而敏感。", tape).traits, []);
  assert.deepEqual(used("31歲，男，修電梯，這週排早班。怕鴿子。", ["電梯停在三樓。", "他一頭栽進電梯。", "電梯門開了。"]).traits, []);
  assert.deepEqual(used("隨身帶著銅懷錶，話少。", ["銅懷錶停了。", "他拿起銅懷錶看了一眼。"]).traits, []);
  // 反向：外貌一講再講，照樣列；沒在用的隨身物也照樣列
  const scar = usedPhrasesNote({ texts: ["他左眉的舊疤皺了一下。", "雨水順著左眉的舊疤滑下來。", "他摸了摸左眉。"], names, persona: "錄音員，左眉有舊疤。" });
  assert.match(scar, /- 特徵：.*左眉/);
  assert.match(usedPhrasesNote({ texts: ["銅懷錶停了。", "銅懷錶又響了。", "他走進雨裡。", "他推開門。"], names, persona: "隨身帶著銅懷錶，話少。" }), /- 特徵：.*懷錶/);
  // 描述清單：正在用的物件可以再寫，動作和神態照樣列
  const phrases = used("", ["他拿起活動扳手，把額頭抵在她肩上。", "他握著活動扳手，把額頭抵在她肩上。"]).phrases.join("、");
  assert.doesNotMatch(phrases, /活動扳手/);
  assert.match(phrases, /額頭抵在她肩上/);
});

// ── 357、356 ──
test("357 問過一次就不換句話再問；圍觀群沒有她，不寫", () => {
  for (const streak of [1, 3]) assert.match(storyAdvanceNote(names, streak), /小晴還沒回答，就禁止換句話再問.*沒回答不算答應/);
  assert.match(storyAdvanceNote(names, 1), /禁止替小晴決定動作、說話或答應/);
  assert.doesNotMatch(storyAdvanceNote(names, 1, true), /小晴還沒回答/);
});
test("356 只有線下和劇情帶「不編已答應的人」；她改過的文風照她的", () => {
  const RULE = /禁止臨時編一個已經答應幫忙的人/;
  assert.match(houseProse("story"), RULE);
  for (const kind of ["first", "diary", "dream", "interview", "base", "cocreate"] as const) assert.doesNotMatch(houseProse(kind), RULE, kind);
  saveProse("common", "【文風】寫短一點。");
  assert.match(houseProse("story"), /寫短一點/); assert.doesNotMatch(houseProse("story"), RULE);
  saveProse("common", null);
});

// ── 364 ──
test("364 切入點：連寫不重複，重寫同一段也換；沒記錄時照段數，預覽不影響", () => {
  const { sid } = newChar();
  for (const noMeeting of [false, true]) {
    let before = "";
    for (let i = 0; i < 30; i += 1) {
      const build = () => buildOfflineTurnReminder({ charName: "阿澈", userName: "小晴", novel: true, noMeeting, focus: offlineFocusTurn(sid) });
      const text = build();
      assert.equal(build(), text, "只看不送，不會換");
      const line = text.split("\n").find(x => x.includes("切入點"))!;
      assert.notEqual(line, before, `第 ${i} 次`);
      noteOfflineFocus(sid, [{ content: text }], "阿澈", "小晴");
      before = line;
      // 每三次有一次是重寫（段數沒變）
      if (i % 3) appendChatOfflineTurn({ sessionId: sid, userContent: "繼續", assistantContent: `第${i}段`, summary: "", summaryTag: "summary" });
    }
  }
  assert.equal(OFFLINE_FOCUS_HINTS.length, 8);
});

// ── 365、334 ──
test("365 附上最近一次醒來寫的；第一次、別的角色、這場自己的不附", () => {
  const { id } = newChar();
  assert.equal(lastDreamWake(id), "");
  assert.ok(!dreamWakeRules(names, false).join().includes("上一次醒來"));
  kvSet(DREAMS_KEY, JSON.stringify([{ id: "d1", characterId: id, createdAt: 10, wakeStory: "他把腿從床沿縮回來。" }, { id: "d2", characterId: "別人", createdAt: 99, wakeStory: "別人醒了。" }]));
  kvSet(DREAM_STORIES_KEY, JSON.stringify([{ id: "s1", characterId: id, createdAt: 20, turns: [{ role: "char", text: "夢" }, { role: "wake", text: `他踢掉棉被。${"天".repeat(200)}他去倒水。` }] }]));
  const last = lastDreamWake(id);
  assert.ok(last.startsWith("他踢掉棉被。") && last.endsWith("他去倒水。") && last.length < 120, "只節錄頭尾");
  assert.equal(lastDreamWake(id, { id: "s1", createdAt: 20 }), "他把腿從床沿縮回來。", "不拿這場自己的");
  const rules = dreamWakeRules(names, false, undefined, false, last).join("\n");
  assert.match(rules, /這次醒來後的動作禁止跟上一次一樣/); assert.match(rules, /不要另編地點/);
});
test("334 醒來那段的最後提醒不提對白；夢裡照舊", () => {
  for (const style of ["inner", "action"] as const) {
    assert.ok(dreamStyleReminder(style, true)); assert.doesNotMatch(dreamStyleReminder(style, true), /對白|對話/);
  }
  assert.equal(dreamStyleReminder("hazy", true), "", "醒了就不再跳"); assert.match(dreamStyleReminder("action"), /對話和場景變化/);
});

// ── 332、333、335 ──
test("332 劇情照開著的方案列出欄位順序；沒開、自己寫位置的不加", async () => {
  assert.match(buildStorySettingsPrompt(undefined), /欄位順序：<content> → <story_status> → <story_theater> → <summary>，每個都要寫。$/);
  const { loadStorySchemeRepository, saveStorySchemeRepository } = await import("../../lib/story-storage") as never as Record<string, (x?: unknown) => { statusSchemes: Array<{ prompt: string }>; theaterSchemes: Array<{ prompt: string }> }>;
  const repo = loadStorySchemeRepository();
  const put = (status: string, theater: string) => saveStorySchemeRepository({ ...repo, statusSchemes: repo.statusSchemes.map(s => ({ ...s, prompt: status })), theaterSchemes: repo.theaterSchemes.map(s => ({ ...s, prompt: theater })) });
  put("在 </content> 之後、<summary> 之前輸出 <story_status>，寫時間。", "");
  assert.match(buildStorySettingsPrompt(undefined), /順序：<content> → <story_status> → <summary>/);
  put("", ""); assert.doesNotMatch(buildStorySettingsPrompt(undefined), /欄位順序/);
  put("在最前面輸出 <story_status>。", ""); assert.doesNotMatch(buildStorySettingsPrompt(undefined), /欄位順序/);
  saveStorySchemeRepository(repo);
});
test("333 日記寫給自己、信寫給收信的人，禁止照留", () => {
  assert.equal(houseProseKindForTags(["diary", "entries"]), "diary");
  const letter = houseProse("first"), diary = houseProse("diary");
  assert.match(letter, /像他寫給收信那個人的信/); assert.doesNotMatch(letter, /寫給自己看的日記|像台灣出版的小說或散文/);
  assert.match(diary, /寫給自己看的日記/); assert.doesNotMatch(diary, /像台灣出版的小說或散文/);
  assert.deepEqual(diary.split("\n").slice(2), letter.split("\n").slice(2), "只換第一行的引導");
  saveProse("first", "【私人書寫】用條列。");
  assert.ok(houseProse("diary").includes("用條列") && houseProse("first").includes("用條列"), "改過的那一段兩邊都用");
  saveProse("first", null);
});
test("335 雙語寫清楚保留原文，聊天、群聊、朋友圈、閱讀、小紅書也有；上一版出廠換新、自己改的不動", () => {
  const long = [bi.DEFAULT_OFFLINE_CHAT_BILINGUAL_PROMPT, bi.DEFAULT_GROUP_OFFLINE_CHAT_BILINGUAL_PROMPT, bi.DEFAULT_VN_BILINGUAL_PROMPT, bi.DEFAULT_ADVENTURE_BILINGUAL_PROMPT, bi.DEFAULT_CHAT_BILINGUAL_PROMPT, bi.DEFAULT_GROUP_CHAT_BILINGUAL_PROMPT, bi.DEFAULT_MOMENTS_BILINGUAL_PROMPT, bi.DEFAULT_READING_BILINGUAL_PROMPT, bi.DEFAULT_XIAOHONGSHU_BILINGUAL_PROMPT];
  for (const text of long) {
    assert.match(text, /禁止只給譯文。$/);
    const old = text.split("\n").slice(0, -1).join("\n");
    assert.equal(bi.resolveBilingualPrompt(true, old, text), text);
    assert.equal(bi.resolveBilingualPrompt(true, old.split("繁體中文").join("簡體中文"), text), text);
    assert.equal(bi.resolveBilingualPrompt(true, `${old}\n- 我自己加的`, text), `${old}\n- 我自己加的`);
    assert.equal(bi.resolveBilingualPrompt(false, old, text), "");
  }
  assert.doesNotMatch(bi.DEFAULT_CHECKPHONE_BILINGUAL_PROMPT, /禁止只給譯文/);
});
