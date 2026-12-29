// 像人說話的寫法規則：每種請求真的帶到、各只一次；綁了文風世界書也帶得到；以前存的出廠原文換新、她改過的不動
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as alive from "../../lib/chat-alive";
import * as factory from "../../lib/preset-factory-compat";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { houseProse, PROSE_BOOK_ID, PROSE_DEFAULTS, saveProse } from "../../lib/house-prose";
import { assembleGroupPromptPayload, assemblePromptPayload } from "../../lib/llm-prompt-assembler";
import { storyJoinNote } from "../../lib/story-continuity";
import * as bridge from "../../lib/chat-offline-bridge";
import { todayLines } from "../../lib/date-anchors";
import { CONFLICT_ANCHOR_LINE } from "../../lib/persona-anchor";
import { STORY_NOVEL_PROSE_STYLE_SCHEMES, upgradeStoryProsePrompt } from "../../lib/story-storage";
import { strategyNarrationRules } from "../../lib/strategy-book";

const BOOK = [{ id: PROSE_BOOK_ID, name: "20-文風校正", entries: [] }];
const LONG = [["chat", "offline"], ["story"], ["vn"], ["black_market_theater"], ["diary", "entries"], ["interview_magazine", "answer"], ["cocreate", "write"]];
const textOf = (messages: ReadonlyArray<{ content: unknown }>) => messages.map(m => String(m.content)).join("\n");
const args = (tags: string[], books: unknown[], preset = createBuiltinPreset()) => ({ history: [], preset, regexes: [], userName: "小滿", timeAware: false, appId: tags[0], appTags: tags, worldBooks: books });
const one = (tags: string[], books: unknown[] = [], preset?: ReturnType<typeof createBuiltinPreset>) => { newChar(); return textOf(assemblePromptPayload({ ...args(tags, books, preset), character: { id: "c1", name: "阿澈", persona: "船長" } } as never)); };
const group = (tags: string[], books: unknown[] = []) => { newChar(); return textOf(assembleGroupPromptPayload({ ...args(tags, books), groupName: "群", members: [{ character: { id: "c1", name: "阿澈", persona: "船長" }, worldBooks: books }] } as never)); };
const times = (text: string, rule: RegExp | string) => text.split(rule).length - 1;

test("不先肯定、打分數、捧場，也不簽收：私聊、群聊、通話、朋友圈留言和每種長文各一次，綁了文風世界書也有", () => {
  const rule = /禁止先肯定、打分數、捧場/;
  for (const tags of [["chat", "text"], ["chat", "voice"], ["chat", "video"], ["moments", "comment"], ...LONG]) for (const books of [[], BOOK]) assert.equal(times(one(tags, books), rule), 1, `${tags.join("/")} ${books.length}`);
  for (const tags of [["group_chat", "text"], ["group_chat", "voice"], ["group_chat", "video"], ["group_chat", "offline"]]) for (const books of [[], BOOK]) assert.equal(times(group(tags, books), rule), 1, tags.join("/"));
  for (const tags of [["checkphone"], ["moments", "post"], ["calendar"]]) assert.equal(times(one(tags), rule), 0, tags.join("/"));
});

test("旁白不硬湊對比、姿勢接著上一刻、吃的用的不老是同一種：長文都有，綁了書也有", () => {
  for (const tags of LONG) for (const books of [[], BOOK]) {
    const text = one(tags, books), where = `${tags.join("/")} ${books.length}`;
    assert.equal(times(text, "禁止旁白硬湊對比"), 1, where); assert.equal(times(text, "禁止幾輪都用同一種"), 1, where);
    assert.equal(times(text, "朝向、姿勢、手上拿的東西接著上一刻"), /diary|interview|cocreate/.test(tags[0]) ? 0 : 1, where);
  }
  for (const text of [one(["chat", "text"]), group(["group_chat", "text"])]) assert.equal(times(text, "禁止幾輪都用同一種"), 1);
  assert.match(storyJoinNote("他坐下。"), /位置、朝向、姿勢、手上的東西[\s\S]*禁止沒有交代就變成另一種狀態/);
});

test("以前存的出廠原文換成新的；自己改過的那一行一個字不動", () => {
  const swap = (id: string, text: string) => factory.adaptPresetFactoryText(alive.adaptChatOutputRules(id, text, false));
  const chat = swap("chat_output_format", [alive.PREV2_CHAT_RESPOND_RULE, alive.PREV_CHAT_NO_REPEAT_RULE].join("\n"));
  assert.equal(chat, [alive.CHAT_RESPOND_RULE, alive.CHAT_NO_REPEAT_RULE].join("\n"));
  assert.equal(swap("chat_output_format", chat), chat, "換過的不再變");
  const mine = `${alive.PREV2_CHAT_RESPOND_RULE}還有我加的。`;
  assert.equal(swap("chat_output_format", mine), mine);
  const call = "<voice_call_format>\n- 必須符合 {{char}} 當下的心情、所處時段和情境\n</voice_call_format>";
  assert.ok(swap("chat_voice_format", call).includes(factory.VOICE_CALL_MOOD_RULE));
  assert.equal(swap("x", "- 口語化、可以碎片化；幽默或嚴肅、話多或寡言，照各自的人設和當下話題，不要每個人都在搞笑接梗"), factory.GROUP_TONE_RULE);
});

test("改過內建文風的人：沒動過的舊原文送出時換新，自己寫的留著；自己刪掉新規則就不再塞回去", () => {
  const OLD = "- 禁止「不是……，而是……」「與其說……不如說……」這種先否定再翻轉的句子，直接寫是什麼。";
  const [reply, contrast] = PROSE_DEFAULTS.common.split("\n").filter(line => /禁止先肯定|硬湊對比/.test(line));
  const before = PROSE_DEFAULTS.common.replace(`${reply}\n${contrast}`, OLD).replace("禁止每段一樣濃", "我自己改的");
  try {
    saveProse("common", before);
    assert.match(houseProse("story"), /我自己改的/); assert.ok(houseProse("story").includes(`${reply}\n${contrast}`)); assert.ok(!houseProse("story").includes(OLD));
    assert.equal(houseProse("diary").includes("使用者可以拒絕、沉默"), false, "日記照樣只帶前半");
    saveProse("common", before.replace(OLD, `${OLD.slice(0, -1)}，我改過。`));
    assert.ok(houseProse("story").includes("我改過。")); assert.ok(!houseProse("story").includes(reply));
    saveProse("common", PROSE_DEFAULTS.common.replace(`${reply}\n`, ""));
    assert.ok(!houseProse("story").includes(reply)); assert.ok(!houseProse("story", [{ id: PROSE_BOOK_ID }]).includes(reply), "綁了書也不塞");
  } finally { saveProse("common", null); }
});

// ── B ──
test("長文：第一句不下結論、不宣誓收尾、動作只留有用的、配角和巧合；綁了文風世界書也有，各一次", () => {
  for (const tags of LONG) for (const books of [[], BOOK]) {
    const text = one(tags, books), where = `${tags.join("/")} ${books.length}`, fiction = !/diary|interview|cocreate/.test(tags[0]);
    for (const rule of ["禁止第一句先替整段下結論", "禁止習慣性用表態、承諾、宣誓收尾", "拿掉也不影響的景物不寫"]) assert.equal(times(text, rule), 1, `${where} ${rule}`);
    for (const rule of ["禁止為了回到兩人世界", "剛好路過、剛好聽見", "像諮商師分析雙方", "約好的時間還沒到，禁止自己跳過去"]) assert.equal(times(text, rule), fiction ? 1 : 0, `${where} ${rule}`);
    assert.equal(times(text, "禁止一律說成昨天"), tags[0] === "cocreate" ? 0 : 1, where);
  }
  for (const books of [[], BOOK]) assert.doesNotMatch(houseProse("dream", books), /約好的時間還沒到|禁止一律說成昨天/, "夢境照原本的規矩");
});

test("線下和劇情：開頭不重播她的動作和話，切入點也不叫他接著重寫；筆法不再要他逐步交代", () => {
  const story = bridge.buildStoryTurnReminder({ charName: "阿澈", userName: "小滿", allowInner: true, length: { minChars: 800, maxChars: 1500 } });
  const offline = bridge.buildOfflineTurnReminder({ charName: "阿澈", userName: "小滿", novel: true });
  for (const text of [story, offline]) assert.equal(times(text, "禁止在開頭重播小滿剛做的動作、剛說的話，內心戲也禁止再翻譯一遍"), 1);
  assert.doesNotMatch(bridge.buildOfflineTurnReminder({ charName: "阿澈", userName: "小滿", novel: true, userAbsent: true }), /重播/);
  assert.doesNotMatch(bridge.OFFLINE_FOCUS_HINTS.join(), /一個動作接起/);
  for (const text of [one(["chat", "offline"]), group(["group_chat", "offline"]), one(["story"]), strategyNarrationRules({ character: { name: "阿澈" }, userName: "小滿" } as never).join()]) assert.doesNotMatch(text, /先寫清楚(?:他|誰)做了什麼/);
  assert.match(one(["chat", "offline"]), /光影、聲音、溫度[\s\S]*一個特寫[\s\S]*禁止一步一步交代/);
  assert.match(one(["chat", "offline"]), /1000 字左右是起點，不是上限/, "篇幅沒動");
});

test("聊天：不宣誓收尾、吵架不突然講道理、過去的日子不一律說昨天", () => {
  for (const text of [one(["chat", "text"]), group(["group_chat", "text"])]) assert.equal(times(text, "禁止習慣性用表態、承諾、宣誓收尾"), 1);
  assert.match(CONFLICT_ANCHOR_LINE, /禁止突然講道理、像諮商師分析雙方，或一秒變溫柔[\s\S]*不要連發認錯[\s\S]*不要卑微討好/);
  assert.doesNotMatch(CONFLICT_ANCHOR_LINE, /看法、講道理/);
  assert.equal(todayLines({ now: new Date("2026-12-29T04:00:00Z"), userTimeZone: "Asia/Taipei", userName: "小滿" }).filter(line => line.includes("禁止一律說昨天")).length, 1);
});

test("按過「加進去」的、存著出廠小說筆法的：送出時換成現在的，認得出也拿得掉；自己改過的不動", () => {
  for (const id of ["chat_offline_format", "group_chat_offline_format"] as const) {
    const now = bridge.offlineOptinBlock(id), old = now.replace(bridge.OFFLINE_NOVEL_RULES[0], bridge.PREVIOUS_OFFLINE_NOVEL_RULE).replace(bridge.GROUP_OFFLINE_NOVEL_RULE, bridge.PREVIOUS_GROUP_OFFLINE_NOVEL_RULE);
    const mine = `<${id}>\n我自己的格式\n${old}\n</${id}>`, adapt = (text: string) => id === "chat_offline_format" ? bridge.adaptOfflineFormatRules(id, text) : bridge.adaptGroupOfflineFormatRules(id, text);
    assert.notEqual(old, now); assert.match(adapt(mine), /我自己的格式[\s\S]*禁止一步一步交代/); assert.doesNotMatch(adapt(mine), /先寫清楚/);
    assert.equal(bridge.findOfflineOptin(id, mine), old); assert.equal(bridge.removeOfflineOptin(id, mine), `<${id}>\n我自己的格式\n</${id}>`);
    assert.match(adapt(mine.replace("先寫清楚", "我要先寫清楚")), /我要先寫清楚/);
  }
  const [inner] = STORY_NOVEL_PROSE_STYLE_SCHEMES, tail = inner.prompt.slice(inner.prompt.indexOf("側重內心"));
  const old = `細膩優美、像小說：光影、聲音、溫度、場景裡的物件和角色的動作、神情、對白交織著寫；先寫清楚誰做了什麼、現場因此有什麼改變，再挑一兩個最打動人的瞬間放慢，給光線、力道、溫度或聲音一個特寫。${tail}`;
  assert.equal(upgradeStoryProsePrompt(old), inner.prompt); assert.equal(upgradeStoryProsePrompt(inner.prompt), inner.prompt);
  assert.equal(upgradeStoryProsePrompt(`${old}多寫雨。`), `${old}多寫雨。`);
});
