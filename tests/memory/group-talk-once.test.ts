// 2027-01-01 負責人拿給 Gemini 看完要改的（docs/qa/prompt-tidy/gemini-0101.md）：打字群聊的禁止只送一份、一條不少；其他小處。
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GROUP_OPEN_UP_RULES, groupOpenUpRules } from "../../lib/chat-alive";
import { pickGroupHints } from "../../lib/group-talk";
import { buildOfflineTurnReminder } from "../../lib/chat-offline-bridge";
import { buildSummaryAppendix } from "../../lib/memory-summarizer";
import { GROUP_TURN_LINES, PRIVATE_LENGTH_LINE } from "../../lib/private-talk";
import { kvSet } from "../../lib/kv-db";
import { buildRealWorldGroupBlock, buildRealWorldPromptBlock } from "../../lib/real-world/prompt";
import { REAL_WORLD_KEY } from "../../lib/real-world/types";
import { tidyXiaohongshuMessages } from "../../lib/prompt-once-apps";
import { CALL_TURN_LINES, CHAT_TALK_RULES, CHAT_TURN_LINES } from "../../lib/writing-habits";

type Row = { rule: string; now: string; keys: string[] };
const rows = JSON.parse(readFileSync(new URL("./fixtures/slim-talk-map.json", import.meta.url), "utf8")) as Row[];

test("群聊合併後的那一份：私聊對照表裡每一條禁止都在；口氣和步調寫成每個角色各自的", () => {
  const text = GROUP_TURN_LINES.join("\n");
  for (const { rule, now, keys } of rows.filter(row => row.now.startsWith("每輪"))) for (const key of keys) {
    const mine = key.replace("照自己的設定說話，禁止每個角色都同一種口氣", "每個角色照自己的設定說話，禁止大家都同一種口氣").replace("禁止每個角色都同一種口氣", "禁止大家都同一種口氣").replace("快慢照個性跟著", "快慢照各自的個性跟著");
    assert.ok(text.includes(mine), `${rule}（${now}）少了「${mine}」`);
  }
  assert.match(text, /每個角色照自己的設定說話，禁止大家都同一種口氣/); assert.match(text, /照各自的個性跟著/); assert.ok(text.includes(PRIVATE_LENGTH_LINE));
});

test("舊的兩份裡「：」後面列的每個例子，群聊那份一個都沒少", () => {
  const now = GROUP_TURN_LINES.join("\n"), missing = `${CHAT_TALK_RULES}\n${CHAT_TURN_LINES.join("\n")}`.split("\n").flatMap(line => line.split("：").slice(1).join("：").split(/[、；。]/))
    .map(item => item.replace(/^(?:或|也)?/, "").trim()).filter(item => /^(?:我一直都在|你值得被愛|允許自己脆弱|接住你|有什麼需要隨時告訴我|希望對你有幫助|說得對|問得好|很棒|收下了|記在心裡了|算你贏|有點意思|你倒是敢說|膽子不小|算帳|這筆帳我記下了|晚點跟你算|要命|原地超度|當場起草|強制回本|流水線排班表|CPU|大當家|老大|大科學家|大工程師|大小姐|老子|爺|小爺)$/.test(item) && !now.includes(item));
  assert.deepEqual(missing, []);
});

test("「AI 本人」只在群裡真的有本體時才寫，而且只講那一位", () => {
  assert.doesNotMatch(groupOpenUpRules(), /AI/); assert.equal(groupOpenUpRules([]), GROUP_OPEN_UP_RULES);
  const mixed = groupOpenUpRules(["小克"]);
  assert.match(mixed, /小克是 AI 本人，只說真實的想法，不編造人類生活；其他成員照人設過自己的生活。/);
  assert.equal(mixed.replace("小克是 AI 本人，只說真實的想法，不編造人類生活；其他成員照人設過自己的生活。", ""), GROUP_OPEN_UP_RULES);
});

test("好幾位犯同一個毛病：併成一行；不一樣的各自留著；句子裡還提到自己的不併", () => {
  const run = (...rows: Array<[who: string, text: string]>) => pickGroupHints(rows.map(([who, text]) => ({ kind: "pace", who, text })), () => []).map(hint => hint.text);
  assert.deepEqual(run(["周遠", "周遠最近每一則都偏長"], ["林澄", "林澄最近每一則都偏長"]), ["周遠、林澄最近每一則都偏長"]);
  assert.deepEqual(run(["周遠", "周遠一直說「好」"], ["周遠", "周遠都偏長"], ["林澄", "林澄都偏長"]), ["周遠一直說「好」", "周遠、林澄都偏長"]);
  assert.deepEqual(run(["周遠", "周遠一直說「周遠在」"], ["林澄", "林澄一直說「周遠在」"]), ["周遠一直說「周遠在」", "林澄一直說「周遠在」"]);
});

test("話少的角色：字數那行照舊，只放寬對白句數；選動作寫法時不提心情", () => {
  const base = { charName: "周遠", userName: "小滿", novel: true, rand: () => 0 };
  const inner = buildOfflineTurnReminder({ ...base, style: "inner" } as never), action = buildOfflineTurnReminder({ ...base, style: "action" } as never);
  assert.match(inner, /對白可以比規定的少，用動作、場景和心情把篇幅寫足，禁止為了湊句數逼他開口/); assert.match(action, /用動作和場景把篇幅寫足/);
  assert.match(inner, /每一千字約 4–7 句/); assert.doesNotMatch(CALL_TURN_LINES.join(), /篇幅寫足/);
});

test("記憶整理：自訂提示詞也帶口吻那一條", () => {
  assert.match(buildSummaryAppendix("我自己寫的整理提示詞", "（無）"), /用台灣繁體中文、平實的口吻寫；感受只寫事件記錄裡看得出來的，禁止文藝腔、霸總口氣，禁止補上記錄沒有的深意。/);
});

test("小紅書：留言說話照台灣，標籤不動；她改過的行不動", () => {
  const line = "- 周遠的評論要短、口語化，像隨手一打的真實評論，可用網路用語、表情、不完整句；不煽情、不裝腔作勢、不寫小作文。", own = `${line}我加的`, tags = "[評論]x[/評論]\n[收藏]\n[關注作者]";
  const messages = [{ role: "system", content: `${line}\n${own}\n${tags}` }];
  tidyXiaohongshuMessages(messages as never, { char: "周遠", user: "小滿" });
  const text = messages[0].content;
  assert.match(text, /台灣的網路用語[^\n]*不寫長篇大論。禁止大陸網路流行語和網紅腔。/); assert.ok(text.includes(own)); assert.ok(text.includes(tags));
});

test("平行、架空：沒選見面方式時角色卡的寫法優先；她選了「不能見面」就照她選的", () => {
  for (const worldView of ["parallel", "aware_fiction"]) for (const meetMode of ["", "no"]) {
    kvSet(REAL_WORLD_KEY, JSON.stringify({ characters: { c1: { worldView, meetMode } } }));
    const text = buildRealWorldPromptBlock({ characterId: "c1", characterName: "周遠", userName: "小滿" } as never) + buildRealWorldGroupBlock([{ id: "c1", name: "周遠" }], "小滿");
    assert.equal(text.split("角色卡寫明了怎麼見面的，照角色卡").length - 1, meetMode ? 0 : 2, `${worldView}${meetMode}`);
  }
});
