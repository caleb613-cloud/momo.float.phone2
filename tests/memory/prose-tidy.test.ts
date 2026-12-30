// 長文文筆規則整理：原本每一條的關鍵意思都還在；出廠過的每一版存檔都就地換新，她改過、刪掉、清空的不碰
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as bridge from "../../lib/chat-offline-bridge";
import * as chat from "../../lib/chat-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { houseProse, PROSE_DEFAULTS, saveProse } from "../../lib/house-prose";
import { previewStoryPromptPayload } from "../../lib/story-engine";
import { STORY_NOVEL_PROSE_STYLE_SCHEMES, upgradeStoryProsePrompt } from "../../lib/story-storage";
import { LONG_TURN_LINES } from "../../lib/writing-habits";
import { buildDreamStoryMessages, newDreamStory } from "../../lib/dream-story";
import { proseParts } from "./helpers/prose-parts";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const times = (text: string, part: string) => text.split(part).length - 1;
const textOf = (messages: ReadonlyArray<{ content: unknown }>) => messages.map(m => String(m.content)).join("\n");
const reset = () => { const { houseProse: _off, houseProseText: _text, ...rest } = chat.loadChatAppSettings(); chat.saveChatAppSettings(rest); };

test("原本每一條都有去處：對照表寫的關鍵字真的在新文裡", () => {
  const rows = fixture("prose-tidy-map.json") as Array<{ from: string; old: string; to: string; keys: string[] }>, parts = proseParts();
  assert.ok(rows.length > 150);
  for (const { from, old, to, keys } of rows) {
    assert.ok(keys.length > 0 && keys.every(key => key.length > 3), `${from}：${old.slice(0, 20)} 沒有關鍵字`);
    for (const key of keys) assert.ok(parts[to].includes(key), `${from}：${old.slice(0, 20)} → ${to} 少了「${key}」`);
  }
});

type History = { lines: string[]; versions: Array<{ commit: string; common: number[]; fiction: number[] }> };
const history = fixture("house-prose-history.json") as History;
const textAt = (version: History["versions"][number], section: "common" | "fiction") => version[section].map(i => history.lines[i]).join("\n");
/** 這次動到的三條 */
const CHANGED = ["- 用這一刻才有的細節", "- 內容要往下走", "- 別人的心情只能從"].map(head => `${PROSE_DEFAULTS.common}\n${PROSE_DEFAULTS.fiction}`.split("\n").find(line => line.startsWith(head))!);

test("出廠過的每一版（最早到上一版）存著、又加了自己一句的：這次動到的都換新、各一次，自己那句還在", () => {
  newChar();
  try {
    assert.equal(history.versions.length, 16);
    for (const version of history.versions) {
      saveProse("common", `${textAt(version, "common")}\n- 我自己加的共用。`); saveProse("fiction", `${textAt(version, "fiction")}\n- 我自己加的線下。`);
      const sent = houseProse("story"), where = version.commit;
      for (const line of CHANGED) assert.equal(times(sent, line), 1, `${where} ${line.slice(0, 12)}`);
      assert.doesNotMatch(sent, /沒有新東西就往下寫|場景需要換到別人的視角時/, where);
      assert.match(sent, /我自己加的共用/); assert.match(sent, /我自己加的線下/);
    }
    // 上一版整份：換完就跟現在的一樣，一條不多一條不少
    const last = history.versions.at(-1)!;
    saveProse("common", `${textAt(last, "common")}\n`); saveProse("fiction", `${textAt(last, "fiction")}\n`);
    const saved = houseProse("story"); reset(); assert.deepEqual(saved.split("\n").filter(Boolean), houseProse("story").split("\n"));
  } finally { reset(); }
});

test("改過其中幾行的：改過的留她的，沒改的換新；併成一條的兩行只剩一行或改過一行，兩行都照她的", () => {
  newChar();
  const last = history.versions.at(-1)!, common = textAt(last, "common"), fiction = textAt(last, "fiction");
  const mood = "- 別人的心情只能從說的話、表情、動作看出來。他可以猜，也可以猜錯，禁止旁白替他確認答案。", view = fiction.split("\n").find(line => line.startsWith("- 場景需要換到別人"))!;
  try {
    saveProse("common", common.replace("沒有新東西就往下寫。", "沒有新東西就停。")); let sent = houseProse("story");
    assert.match(sent, /沒有新東西就停。/); assert.ok(!sent.includes(CHANGED[1])); assert.ok(sent.includes(CHANGED[0]));
    saveProse("fiction", fiction.replace(`${mood}\n`, "")); sent = houseProse("story");
    assert.ok(sent.includes(view) && !sent.includes(mood) && !sent.includes(CHANGED[2]), "刪掉的不補回");
    saveProse("fiction", fiction.replace(mood, `${mood}我加的。`)); sent = houseProse("story");
    assert.ok(sent.includes(`${mood}我加的。`) && sent.includes(view) && !sent.includes(CHANGED[2]));
    saveProse("common", ""); saveProse("fiction", ""); assert.equal(houseProse("story"), "", "清空的照樣不送");
  } finally { reset(); }
});

test("每輪那段：內建文風有寫的不送第二次；關掉、清空或改過共用段，線下和劇情都照樣收得到", async () => {
  const { id, sid } = newChar({ name: "周遠" }), session = chat.loadChatSessions().find(item => item.id === sid)!;
  const talk = ["我走過去", "他收起傘。", "我看著他"].map((content, i) => ({ id: `t${i}`, sessionId: sid, role: i % 2 ? "assistant" : "user", content, status: "sent", createdAt: new Date(Date.now() - (9 - i) * 60_000).toISOString() }));
  const offline = async () => textOf((await buildChatPromptMessages(session, talk as never, { appTags: ["chat", "offline"], noLiveLocation: true } as never)).llmMessages);
  const story = async () => textOf((await previewStoryPromptPayload(id, talk.map(m => ({ id: m.id, sessionId: "st", role: m.role, rawContent: m.content, createdAt: m.createdAt })) as never)).messages);
  const see = "看得出是誰的感受";
  try {
    for (const build of [offline, story]) {
      reset(); let text = await build();
      assert.equal(times(text, "輕輕、微微、故意"), 1); assert.equal(times(text, see), 1); assert.equal(times(text, "禁止知道別人沒說出口的心思"), 1);
      assert.ok(text.includes(LONG_TURN_LINES.join("\n")));
      for (const change of [() => { reset(); chat.saveChatAppSettings({ ...chat.loadChatAppSettings(), houseProse: false }); }, () => { reset(); saveProse("common", ""); saveProse("fiction", ""); }, () => { reset(); saveProse("common", "【文風】我自己的。"); saveProse("fiction", "我自己的。"); }]) {
        change(); text = await build();
        assert.match(text, /輕輕、微微、故意這類詞一輪最多一次，句型和前幾輪錯開/); assert.match(text, /看得出是誰的感受；[^）]*禁止知道別人沒說出口的心思/); assert.ok(text.includes(LONG_TURN_LINES.join("\n")));
      }
    }
  } finally { reset(); }
});

test("不代寫和只寫發生過的併成一條；她改過不代寫那行就兩條照舊；本體照原本", () => {
  const old = bridge.OFFLINE_WRITING_RULES[1], format = `<chat_offline_format>\n${[bridge.OFFLINE_CONTENT_RULE, ...bridge.OFFLINE_WRITING_RULES].join("\n")}\n</chat_offline_format>`;
  const adapt = (text: string, self = false) => bridge.adaptOfflineFormatRules("chat_offline_format", text, undefined, self);
  assert.equal(times(adapt(format), bridge.NOT_FOR_USER_RULE), 1); assert.doesNotMatch(adapt(format), /\*\*只寫發生過的\*\*/);
  assert.equal(adapt(adapt(format)), adapt(format), "再套一次不變");
  const mine = adapt(format.replace(old, `${old}我加的。`));
  assert.ok(mine.includes(`${old}我加的。`)); assert.match(mine, /\*\*只寫發生過的\*\*/); assert.ok(!mine.includes(bridge.NOT_FOR_USER_RULE));
  assert.ok(adapt(format, true).includes(old));
  assert.match(bridge.adaptGroupOfflineFormatRules("group_chat_offline_format", bridge.LEGACY_GROUP_OFFLINE_CONTENT_RULE), /\*\*只寫發生過的\*\*/, "群聊沒有不代寫那行，照舊");
});

test("身體反應：不限次數，禁止的是同一種換說法一直寫", () => {
  const text = LONG_TURN_LINES.join("\n");
  assert.match(text, /同一種身體反應換說法一直寫（真的有變化才再寫；不同的反應、情緒一路加重都可以）/); assert.doesNotMatch(text, /一段寫超過一次/);
});

test("側重內心：劇情、寫一場夢、偷看一場夢都叫他寫自己的念頭、禁止旁白解釋情緒；劇情每一種舊出廠都換新，改過的不動", () => {
  const [inner, action] = STORY_NOVEL_PROSE_STYLE_SCHEMES.map(item => item.prompt), base = inner.slice(0, inner.indexOf("側重內心"));
  const oldBase = base.replace("挑一兩個", "先寫清楚誰做了什麼、現場因此有什麼改變，再挑一兩個").replace("一個特寫；其他動作讓人看得懂就好，禁止一步一步交代。", "一個特寫。");
  const last = "側重內心：貼近角色寫，把他當下的念頭、感受和心裡的拉扯寫出來（可以用 *心聲*），跟動作、場景交錯，不要整段停在獨白裡；動作和神情照常寫，只是比重少一些。", first = "貼近角色寫，把他當下的念頭、感受和心裡的拉扯寫出來（可以用 *心聲*），跟動作、場景交錯，不要整段停在獨白裡。";
  for (const old of [base + last, oldBase + last, base + first, oldBase + first, inner]) assert.equal(upgradeStoryProsePrompt(old), inner);
  assert.equal(upgradeStoryProsePrompt(action), action);
  for (const mine of [`${base}${last}多寫雨。`, `${base}${last.replace("比重少一些", "少很多")}`, `不要寫成「${last}」這樣。`]) assert.equal(upgradeStoryProsePrompt(mine), mine);
  const parts = proseParts();
  for (const part of ["劇情文風", "夢境側重"]) { assert.doesNotMatch(parts[part], /情緒(?:的|怎麼互相)?拉扯|心裡的拉扯/); assert.match(parts[part], /心裡真的冒出來的念頭[\s\S]*禁止旁白替[他你]解釋是什麼情緒/); }
  assert.equal(times(parts["夢境側重"], "一半左右"), 3); assert.match(parts["夢境側重"], /約一半的【字幕】/);
  const dream = textOf(buildDreamStoryMessages({ name: "周遠", userName: "小滿", realWorld: "" }, { ...newDreamStory("nobody", ""), style: "inner", turns: [{ role: "char", text: "他推開門。", at: 1 }] }, { kind: "continue" }));
  for (const once of ["輕輕、微微、故意", "看得出是誰的感受", "**不代寫小滿**"]) assert.equal(times(dream, once), 1, once);
});
