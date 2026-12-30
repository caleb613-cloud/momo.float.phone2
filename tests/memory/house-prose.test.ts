// 內建文風：每個長文 App 實際送出的帶了哪幾段、只有一次；關掉就沒有；線上聊天和通話沒有；綁了文風世界書時只去掉書裡一字不差的。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { assembleGroupPromptPayload, assemblePromptPayload } from "../../lib/llm-prompt-assembler";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { loadChatAppSettings, saveChatAppSettings } from "../../lib/chat-storage";
import { OFFLINE_CONCRETE_RULE, OFFLINE_NOVEL_RULES, OFFLINE_WRITING_RULES } from "../../lib/chat-offline-bridge";
import { editedProse, houseProse, HOUSE_PROSE_LEAD, mergeHouseProse, PROSE_BOOK_ID, PROSE_DEFAULTS, saveProse } from "../../lib/house-prose";
import { buildDreamStoryMessages, newDreamStory } from "../../lib/dream-story";

const PARTS = { 一: "【禁用套話】", 二: "【貼著人寫】", 人: "【像真的人】", 次: "【重要的時刻】", 三: "【私人書寫】", 四: "【專訪】", 五: "【一起寫作品】" };
const partsOf = (text: string) => Object.entries(PARTS).filter(([, mark]) => {
  const n = text.split(mark).length - 1;
  assert.ok(n <= 1, `${mark} 只出現一次`);
  return n === 1;
}).map(([name]) => name).join("");
const textOf = (messages: ReadonlyArray<{ content: unknown }>) => messages.map(m => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n");
const turn = (on: boolean | undefined) => { const { houseProse: _old, ...rest } = loadChatAppSettings(); saveChatAppSettings(on === undefined ? rest : { ...rest, houseProse: on }); };
const BOOK = [{ id: PROSE_BOOK_ID, name: "20-文風校正", entries: [] }];
const one = (appTags: string[], worldBooks: unknown[] = []) => textOf(assemblePromptPayload({
  character: { id: "c1", name: "阿澈", persona: "船長" } as never,
  history: [{ id: "u1", sessionId: "s", role: "user", content: "在嗎", status: "sent", createdAt: new Date().toISOString() }] as never,
  preset: createBuiltinPreset(), worldBooks, regexes: [], userName: "小滿", appId: appTags[0], appTags,
} as unknown as Parameters<typeof assemblePromptPayload>[0]));
const group = (appTags: string[], worldBooks: unknown[] = []) => textOf(assembleGroupPromptPayload({
  members: [{ character: { id: "c1", name: "阿澈", persona: "船長" }, worldBooks }], history: [], preset: createBuiltinPreset(), regexes: [], userName: "小滿", groupName: "群", appTags,
} as unknown as Parameters<typeof assembleGroupPromptPayload>[0]));

const LONG: Array<[string[], string]> = [
  [["chat", "offline"], "一二人次"], [["story"], "一二人次"], [["vn"], "一二人次"], [["black_market_theater"], "一二人次"],
  [["diary", "entries"], "一人三"], [["interview_magazine", "answer"], "一人四"], [["cocreate", "write"], "一五"],
];
const SHORT = [["chat", "text"], ["chat", "text", "followup"], ["chat", "voice"], ["chat", "video"], ["cocreate", "discuss"], ["diary", "notewall"], ["moments"], ["xiaohongshu", "comment"], ["checkphone"], ["reading"], ["calendar"], ["game"], ["shopping"]];

test("走預設的長文：各帶該帶的幾段；關掉全沒有；綁了文風世界書、書裡沒寫到的一段都不少", () => {
  for (const [tags, parts] of LONG) {
    turn(undefined);
    assert.equal(partsOf(one(tags)), parts, tags.join("/"));
    assert.equal(partsOf(one(tags, BOOK)), parts, `${tags.join("/")} 綁書`);
    turn(false);
    assert.equal(partsOf(one(tags)), "", `${tags.join("/")} 關掉`);
    assert.doesNotMatch(one(tags), /【內建文風】/);
  }
  turn(undefined);
  assert.equal(partsOf(group(["group_chat", "offline"])), "一二人次");
  assert.equal(partsOf(group(["group_chat", "offline"], BOOK)), "一二人次");
});

test("線上聊天、通話和短內容沒有", () => {
  turn(undefined);
  for (const tags of SHORT) assert.doesNotMatch(one(tags), /【內建文風】/, tags.join("/"));
  for (const tags of [["group_chat", "text"], ["group_chat", "voice"], ["group_chat", "spectator"]]) assert.doesNotMatch(group(tags), /【內建文風】/, tags.join("/"));
});

test("跟現有寫法整理成一套：重複的套話、節奏只留內建那份；關掉就照原本；自己改過的不動", () => {
  turn(undefined);
  for (const text of [one(["chat", "offline"]), one(["story"]), group(["group_chat", "offline"])]) {
    assert.doesNotMatch(text, /\*\*少套話\*\*|\*\*寫具體的\*\*|動作用短句推/);
    assert.match(text, /動作急的時候用短句/);
  }
  assert.match(one(["chat", "offline"]), /\*\*場面連貫\*\*：對白不必每句都配動作[^\n]*前文放下的杯子/);
  assert.match(one(["chat", "offline"]), /\*\*分段與對白\*\*[^\n]*對白另起一段、用「」/, "對白另起一段只留這一處");
  assert.match(one(["chat", "offline"]), /固定用第三人稱|整段用第三人稱/);
  turn(false);
  assert.match(one(["chat", "offline"]), /\*\*節奏\*\*：動作用短句推/);
  turn(undefined);
  assert.equal(mergeHouseProse("- 我自己寫的：少用套話。"), "- 我自己寫的：少用套話。");
  assert.match(one(["chat", "offline"]), /【角色帶著劇情走】[\s\S]*【像真的人】[\s\S]*明確說停或不要時，一律停下[\s\S]*【重要的時刻】[\s\S]*【節奏】/);
  // 原本禁掉的套話，合併後一個都沒有放掉
  const merged = houseProse("story");
  for (const word of ["嘴角勾起一抹弧度", "心跳漏了一拍", "空氣凝固", "時間靜止", "眼底閃過一絲", "指尖微微顫抖"]) assert.ok(merged.includes(word), word);
  assert.ok(OFFLINE_WRITING_RULES[2].includes("少套話") && OFFLINE_CONCRETE_RULE && OFFLINE_NOVEL_RULES[1].includes("**節奏**：動作用短句推，情緒落下時句子放長、停一拍；"), "合併認的是目前的出廠句子");
});

test("寫一場夢：開場、繼續、醒來都只有一份，結尾提醒不再重複寫；關掉照原本", () => {
  turn(undefined);
  const story = { ...newDreamStory("nobody", ""), turns: [{ role: "char" as const, text: "他推開門。", at: 1 }] };
  const sent = (action: "continue" | "wake") => textOf(buildDreamStoryMessages({ name: "阿澈", userName: "小滿", realWorld: "" }, story, { kind: action }));
  for (const action of ["continue", "wake"] as const) {
    assert.equal(partsOf(sent(action)), "一二人");
    assert.doesNotMatch(sent(action), /不用小說套話和 AI 腔|每一個動作、每一句對白前後|每個動作與對白都帶出/);
    assert.match(sent(action), /照上面的【內建文風】寫/);
  }
  turn(false);
  assert.equal(partsOf(sent("continue")), "");
  assert.match(sent("continue"), /不用小說套話和 AI 腔/);
  turn(undefined);
});

test("自己寫提示詞的：入夢、時光信、攻略本真正送出的", async () => {
  turn(undefined);
  const { id } = newChar();
  const seen = async (run: () => Promise<unknown>, parts: string) => {
    setModel(() => "好。");
    await run().catch(() => undefined);
    assert.ok(calls.length > 0);
    for (const sent of calls) assert.equal(partsOf(sent), parts);
  };
  const { writeFutureLetter } = await import("../../lib/future-letters");
  const { generateDream } = await import("../../lib/dream-theatre");
  const { startStrategyGame, draftStrategyQuiz } = await import("../../lib/strategy-book");
  await seen(() => writeFutureLetter(id), "一人三");
  await seen(() => generateDream(id), "一二人");
  await seen(() => startStrategyGame({ characterId: id, mode: "novel", totalRounds: 3 } as never), "一二人次");
  await seen(() => draftStrategyQuiz(id), "");
});

test("其他自己寫提示詞的檔案：慢信回信、冒險三處、特調、在場成刊", () => {
  const EXPECT: Record<string, [string, number]> = {
    "lib/future-letters.ts": ['houseProse("first"', 2], "lib/map-rpg-engine.ts": ['houseProse("base")', 3],
    "lib/mixology/engine.ts": ['houseProse("base")', 1], "lib/interview-magazine-engine.ts": ['houseProse("interview"', 1],
  };
  for (const [file, [mark, times]] of Object.entries(EXPECT)) assert.equal(readFileSync(file, "utf8").split(mark).length - 1, times, file);
});

test("像真的人：日記、信、專訪只有前四條適用的；重要的時刻：一次寫完的（圍觀群、攻略本結局）不叫他停下來等回應", () => {
  turn(undefined);
  for (const tags of [["diary", "entries"], ["interview_magazine", "answer"]]) {
    const text = one(tags);
    assert.match(text, /嘴硬、不甘心[\s\S]*情緒要有過程[\s\S]*個性不能突然翻轉[\s\S]*會忙、會有別的打算/);
    assert.doesNotMatch(text, /使用者可以拒絕、沉默|禁止故意聽不懂|一律停下，禁止用/);
  }
  assert.match(one(["story"]), /只發生一次[\s\S]*寫到那裡就停，禁止替使用者回答/);
  const spectator = group(["group_chat", "offline", "spectator"]);
  assert.match(spectator, /只發生一次/);
  assert.doesNotMatch(spectator, /寫到那裡就停，禁止替使用者回答/);
  assert.doesNotMatch(houseProse("dream"), /只發生一次|寫到那裡就停/);
  assert.match(readFileSync("lib/strategy-book.ts", "utf8"), /maxTokens: STORY_MAX_TOKENS,\r?\n\s+prose: "ending"/);
});

test("自己改一段：下一次就送改過的、其他段不變；恢復後跟原本一字不差；跟原本一樣就不算改過", () => {
  turn(undefined);
  const before = houseProse("story");
  saveProse("fiction", PROSE_DEFAULTS.fiction.replace("- 禁止每一輪都照鋪陳、升溫、高潮、收尾走一遍。", "- 結尾留一句對白。"));
  const edited = one(["chat", "offline"]);
  assert.match(edited, /結尾留一句對白/); assert.doesNotMatch(edited, /禁止每一輪都照鋪陳/);
  assert.equal(partsOf(edited), "一二人次");
  assert.equal(houseProse("first"), houseProse("first")); assert.doesNotMatch(houseProse("first"), /結尾留一句對白/);
  saveProse("fiction", PROSE_DEFAULTS.fiction);
  assert.equal(editedProse("fiction"), undefined);
  assert.equal(loadChatAppSettings().houseProseText, undefined, "恢復之後不留舊的一份，之後跟著更新走");
  assert.equal(houseProse("story"), before);
});

test("清空一段就不送那段；改過的那段，出廠寫法裡對應的句子不換掉，不會兩邊都沒有", () => {
  turn(undefined);
  saveProse("fiction", "");
  const text = one(["chat", "offline"]);
  assert.equal(partsOf(text), "一人");
  assert.match(text, /\*\*節奏\*\*：動作用短句推/, "節奏那條留在原本的地方");
  assert.doesNotMatch(text, /\*\*寫具體的\*\*/, "共用那段沒改，套話照樣合併");
  saveProse("fiction", null); saveProse("common", "【文風】我自己寫的。");
  const mine = one(["chat", "offline"]);
  assert.match(mine, /我自己寫的/); assert.match(mine, /\*\*寫具體的\*\*/);
  assert.equal(mine.split("我自己寫的").length, 2);
  saveProse("common", null);
});

test("關掉開關時改過的還在、不送；綁了文風世界書照送書裡沒有的；存檔讀得回來", () => {
  turn(undefined);
  saveProse("common", `${PROSE_DEFAULTS.common}\n- 我加的一條。`);
  assert.match(houseProse("story"), /我加的一條/);
  assert.match(houseProse("first"), /我加的一條/, "改過的那塊整塊照送");
  const withBook = one(["story"], BOOK);
  assert.equal(partsOf(withBook), "一二人次");
  turn(false);
  assert.equal(houseProse("story"), "");
  turn(undefined);
  assert.match(houseProse("story"), /我加的一條/);
  const saved = JSON.parse(JSON.stringify(loadChatAppSettings()));
  saveProse("common", null); assert.doesNotMatch(houseProse("story"), /我加的一條/);
  saveChatAppSettings(saved); assert.match(houseProse("story"), /我加的一條/, "備份還原回來");
  saveProse("common", null);
});

test("開頭那句：App 裡選的寫法在比重上優先，禁止的條文選哪種都有效；攻略本結局不叫他停下來等", () => {
  assert.match(HOUSE_PROSE_LEAD, /App 裡選的文風或寫法[^。]*優先[\s\S]*每一條「禁止」[^。]*都照樣有效/);
  for (const kind of ["base", "story", "dream", "first", "interview", "cocreate"] as const) assert.equal(houseProse(kind).split(HOUSE_PROSE_LEAD).length, 2, kind);
  assert.doesNotMatch(houseProse("story", [], { canReply: false }), /寫到那裡就停/);
  saveProse("fiction", `${PROSE_DEFAULTS.fiction}\n- 多一條。`);
  assert.doesNotMatch(houseProse("story", [], { canReply: false }), /寫到那裡就停/);
  saveProse("fiction", null);
});
