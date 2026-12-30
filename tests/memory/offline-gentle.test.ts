// 線下：她撒嬌、只是喊人先好好回應；一段最多一件舊事；打電話過去寫到等她接就停。線上線下都不數她喊了幾聲。
import "./helpers/memory-kit";
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOfflineTurnReminder, GROUP_OFFLINE_STYLE_RULES, OFFLINE_STYLE_RULES } from "../../lib/chat-offline-bridge";
import { CALL_TURN_LINES, CHAT_TURN_LINES, LONG_TURN_LINES } from "../../lib/writing-habits";
import { TONE_RULE } from "../../lib/tone-rule-text";
import { PROSE_DEFAULTS, houseProse, saveProse, type ProseSection } from "../../lib/house-prose";

test("線下每輪提醒：私聊、群聊都有；她不在場的圍觀群不帶", () => {
  for (const group of [false, true]) {
    const text = buildOfflineTurnReminder({ charName: "周遠", userName: "小晴", novel: true, group });
    assert.match(text, /小晴撒嬌、只是喊人，先好好回應，禁止當成心虛、有求於人或挑釁。一段最多帶一件舊事.*正在問以前的事時不限/);
    assert.match(text, /禁止編小晴沒說、沒做、沒遇到的事；打電話、傳訊息過去，寫到等小晴接或回就停/);
    assert.match(text, /前文點過的職業、能力、外貌特徵又拿出來寫/);
  }
  assert.doesNotMatch(buildOfflineTurnReminder({ charName: "周遠", userName: "小晴", novel: true, group: true, userAbsent: true }), /撒嬌/);
});

test("不數喊了幾聲：線上、通話、長文都有；大概率算大陸用語，舊的內建文風會換成新的那行", () => {
  for (const lines of [CHAT_TURN_LINES, CALL_TURN_LINES, LONG_TURN_LINES]) assert.match(lines.join("\n"), /數對方喊了幾聲或傳了幾則/);
  assert.match(LONG_TURN_LINES.join("\n"), /同一種身體反應換說法一直寫（真的有變化才再寫；不同的反應、情緒一路加重都可以）、旁白替角色的情緒下註解.*拿對方說過的同一個詞反覆念/);
  assert.match(TONE_RULE, /實打實、大概率；/);
const [section, now] = (Object.entries(PROSE_DEFAULTS) as Array<[ProseSection, string]>).find(([, text]) => text.includes("實打實、大概率。"))!;
  saveProse(section, `${now.replace("、大概率。", "。")}\n- 我自己加的一條`);
  assert.match(houseProse("base"), /實打實、大概率。/); saveProse(section, null);
});

test("側重內心：寫他自己冒出來的念頭，旁白不替他解釋情緒；側重看得見的沒動", () => {
  for (const rules of [OFFLINE_STYLE_RULES, GROUP_OFFLINE_STYLE_RULES]) {
    assert.match(rules.inner, /心裡真的冒出來的念頭.*禁止旁白替他們?解釋是什麼情緒.*動作和神情照常寫，只是比重少一些/);
    assert.match(rules.action, /情緒多半從細節裡透出來/);
  }
  // 篇幅那行旁邊已經有「不換句話重講」
  assert.match(LONG_TURN_LINES.join("\n"), /同一層意思換句話講/);
});
