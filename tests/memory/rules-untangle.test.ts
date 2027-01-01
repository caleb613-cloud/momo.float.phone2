// 提示詞裡互相打架的句子：改成一致之後，該送的還在、舊出廠原文換得到新的、她改過的不動。
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { adaptFactoryTone, buildCareLines, CHAT_FULL_EXAMPLE, PREV_CHAT_FULL_EXAMPLE } from "../../lib/chat-alive";
import * as bridge from "../../lib/chat-offline-bridge";
import { adaptPresetFactoryText, CALL_EXAMPLE_LINES, GROUP_DRIFT_RULE, GROUP_EACH_OTHER_RULE, GROUP_MIX_SPEAKERS_RULE, GROUP_OFFLINE_EXAMPLE, GROUP_VOICE_CALL_EXAMPLE } from "../../lib/preset-factory-compat";
import { HOUSE_PROSE_LEAD } from "../../lib/house-prose";
import { STORY_SUMMARY_RULE } from "../../lib/round-summary";
import { usedPhrasesNote } from "../../lib/story-continuity";
import { AI_SELF_TURN_LINES, CALL_TALK_RULES, CALL_TURN_LINES, CHAT_TALK_RULES, CHAT_TURN_LINES, LONG_TURN_LINES } from "../../lib/writing-habits";

const factory = (id: string) => createBuiltinPreset().prompts.find(p => p.identifier === id)!.content;

test("字數、則數：設定最先，沒設定才照世界書；線下沒填字數時也照世界書，出廠篇幅還在", () => {
  newChar();
  for (const lines of [CHAT_TURN_LINES, AI_SELF_TURN_LINES, CALL_TURN_LINES]) assert.match(lines.at(-1)!, /有設定就照設定，沒設定就照世界書寫明的/);
  const said = bridge.buildOfflineTurnReminder({ charName: "阿澈", userName: "小滿", novel: true, factoryLength: true });
  assert.match(said, /篇幅照世界書寫明的；世界書沒寫，這一輪正文禁止少於 800 字；1000 字左右是起點，不是上限：有東西寫就盡量往下寫/);
  assert.match(bridge.OFFLINE_CONTENT_RULE_NOVEL, /過場一兩句帶過[^\n]*整段篇幅不因此變短/);
});

test("語音條、通話、接話：照各自的講法；禁止只順著接龍還在", () => {
  assert.match(CHAT_TURN_LINES.at(-1)!, /語音條照它自己那段的講法/);
  for (const text of [CALL_TALK_RULES, CALL_TURN_LINES.join()]) assert.doesNotMatch(text, /簡訊|打字|則訊息|長短隨意/);
  assert.equal(CALL_TALK_RULES.split("\n").length, CHAT_TALK_RULES.split("\n").length);
  for (const lines of [CHAT_TURN_LINES, CALL_TURN_LINES]) { assert.match(lines[0], /對方剛說了話就先回應那件事，不用複述/); assert.match(lines[0], /禁止只順著最近一兩句接龍/); }
  assert.doesNotMatch(LONG_TURN_LINES[0], /先回應那件事/, "長文那份沒動");
});

test("示例只留格式：沒有能照抄的口氣；存著的上一版換新，改過的不動", () => {
  const all = [CHAT_FULL_EXAMPLE, ...CALL_EXAMPLE_LINES, GROUP_VOICE_CALL_EXAMPLE, GROUP_OFFLINE_EXAMPLE].join("\n");
  assert.doesNotMatch(all, /居然|想我|終於忍不住|安靜下來|打電話啦/); assert.match(all, /禁止照抄/);
  assert.equal(adaptFactoryTone(PREV_CHAT_FULL_EXAMPLE), CHAT_FULL_EXAMPLE);
  const mine = PREV_CHAT_FULL_EXAMPLE.replace("麵店", "書店"); assert.equal(adaptFactoryTone(mine), mine);
  const call = (text: string) => adaptPresetFactoryText(`<voice_call_format>\n${text}\n</voice_call_format>`);
  assert.ok(call("正確示例（單段，不換行）：今天怎麼想起來給我打電話啦~怎麼了，是不是想我了？").includes(CALL_EXAMPLE_LINES[0]));
  assert.ok(call("錯誤示例（換行拆成兩行，禁止）：今天怎麼想起來給我打電話啦~\\n怎麼了，是不是想我了？").includes(CALL_EXAMPLE_LINES[1]));
  assert.ok(call("正確示例（單段，不換行）：我自己寫的").includes("我自己寫的"));
  for (const id of ["chat_voice_format", "chat_video_format", "group_voice_call_format", "group_video_call_format", "group_chat_offline_format"]) assert.doesNotMatch(factory(id), /是不是想我|終於忍不住/, id);
});

test("群聊：穿插和自檢的要求留著，不再作廢；一句答得完的不另開話題；提過吃飯的寫出是誰", () => {
  const old = ["- **順序不可機械化，角色的發言必須穿插回復，嚴禁機械順序發言，每次輸出前必須自檢，否則作廢**", "- 話題自然延伸互動，聊天的主題可能是發散、拓展、非線形的，話題可以隨意穿插，體現群聊中多人互動的思維跳躍性。", "- 去{{user}}中心化，可以表現出對{{user}}的關注，但不應僅以回應{{user}}為目標，互相之間應該接話、展開話題"];
  assert.equal(adaptPresetFactoryText(old.join("\n")), [GROUP_MIX_SPEAKERS_RULE, GROUP_DRIFT_RULE, GROUP_EACH_OTHER_RULE].join("\n"));
  assert.equal(adaptPresetFactoryText(`${old[1]}我加的`), `${old[1]}我加的`);
  assert.match(GROUP_MIX_SPEAKERS_RULE, /必須穿插回復，嚴禁機械順序發言；每次輸出前必須在心裡自檢，不合就重排/);
  const said = (senderName: string, content: string) => ({ role: "assistant", content, senderName, createdAt: "" });
  const history = [said("阿澈", "吃飯了沒"), said("林澄", "修車去了")] as never;
  assert.match(buildCareLines("小滿", null, history, m => m.senderName).join("\n"), /阿澈最近已經提過吃飯了，這次每位成員都不要再提。/);
  assert.doesNotMatch(buildCareLines("小滿", null, history, m => m.senderName).join("\n"), /你最近已經提過|林澄/);
  assert.match(buildCareLines("小滿", null, history).join("\n"), /你最近已經提過吃飯了，這次不要再提。/, "私聊照舊");
});

test("線下：停在對白不算重複句型，停在短敘述照舊算；感受、對白的句子；存著的「加進去」換新也拿得掉", () => {
  const reminder = (end: string) => usedPhrasesNote({ texts: [1, 2, 3].map(i => `第${i}段他把繩子收好，看了看天色，把箱子搬進屋裡。\n\n${end}`), names: ["阿澈", "小滿"] } as never);
  assert.doesNotMatch(reminder("「走這邊。」他說。"), /短話當段落收尾/); assert.match(reminder("他關了燈。"), /短話當段落收尾/);
  assert.match(STORY_SUMMARY_RULE, /正文沒寫到的也寫在這裡/);
  const oldSummary = STORY_SUMMARY_RULE.replace("正文沒寫到的也寫在這裡", "正文照寫法不寫出來的感受，只寫在這裡");
  assert.equal(adaptPresetFactoryText(oldSummary), STORY_SUMMARY_RULE);
  for (const id of ["chat_offline_format", "group_chat_offline_format"] as const) {
    const old = bridge.offlineOptinBlock(id).replace(bridge.OFFLINE_NOVEL_RULES[1], bridge.PREVIOUS_OFFLINE_RHYTHM_RULE), mine = `<${id}>\n我的\n${old}\n</${id}>`;
    const adapt = id === "chat_offline_format" ? bridge.adaptOfflineFormatRules : bridge.adaptGroupOfflineFormatRules;
    assert.notEqual(old, bridge.offlineOptinBlock(id)); assert.match(adapt(id, mine), /不必每句都配動作或環境/); assert.equal(bridge.removeOfflineOptin(id, mine), `<${id}>\n我的\n</${id}>`);
  }
});

test("她的世界書優先：明寫了不同做法的那一條照它，其他禁止照舊；每輪最後也寫明，書還是放得下", () => {
  assert.match(HOUSE_PROSE_LEAD, /每一條「禁止」[^。]*照樣有效。使用者的世界書、角色卡明寫了不同做法，或使用者在對話中直接提出要求時，只有那一條照它們，其他的禁止照舊有效。/);
  for (const lines of [CHAT_TURN_LINES, CALL_TURN_LINES, LONG_TURN_LINES]) assert.match(lines[2], /^- 一律禁止[\s\S]*角色卡、世界書明寫了不同說法或做法時，只有那一條照它們。$/);
});
