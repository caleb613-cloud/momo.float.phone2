// 私聊提示詞：收回的字、世界書、正則。假資料，一律通用範例
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadCharacters } from "../../lib/character-storage";
import { assemblePromptPayload, isWorldBookEntryActivated, testRegexRule } from "../../lib/llm-prompt-assembler";
import { loadChatMessages, pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { prepareShortTermContext } from "../../lib/short-term-assembler";

const KEY = "暗號甲", ADDED = "世界書補充段";
type Line = { role: "user" | "assistant"; content: string; retract?: boolean };
type Opts = { macro?: string; entry?: object; rules?: object[]; input?: object; plain?: boolean };
/** 依序說話、收回，再組出送出去的文字；plain＝不走時間線，走一般歷史那條路 */
function prompt(lines: Line[], { macro = "", entry = {}, rules = [], input = {}, plain = false }: Opts = {}) {
  const { id, sid } = newChar();
  for (const [i, { retract, ...line }] of lines.entries()) {
    const sent = pushChatMessage({ sessionId: sid, createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(), ...line } as never);
    if (retract) retractChatMessage(sent.id);
  }
  const ctx = prepareShortTermContext(id, "chat", { history: loadChatMessages(sid) });
  const prompts: object[] = ["worldInfoAfter", plain ? "chatHistory" : "shortTermMemory"].map(identifier => ({ identifier, enabled: true, marker: true, role: "system", content: "" }));
  if (macro) prompts.push({ identifier: "note", enabled: true, role: "system", content: macro });
  return assemblePromptPayload({
    character: loadCharacters()[0], history: ctx.truncatedHistory, preset: { prompts } as never, regexes: rules.length ? [{ rules }] as never : [],
    ...(plain ? {} : { unifiedRecentItems: ctx.unifiedRecentItems }),
    worldBooks: [{ id: "book", entries: [{ uid: 1, position: 1, content: ADDED, key: KEY, ...entry }] }] as never,
    timeAware: false, skipAiSelfBlock: true, ...input,
  }).map(message => message.content).join("\n");
}
const say = (content: string, retract = false): Line => ({ role: "user", content, retract });
const reply = (content: string): Line => ({ role: "assistant", content });

test("P38 沒讀到就收回的字不觸發世界書：預設範圍、自訂掃描則數、呼叫端自帶範圍都一樣", () => {
  for (const opts of [{}, { entry: { scanDepth: 3 } }, { entry: { scanDepth: 3 }, input: { worldBookActivationContext: "別的話" } }] as Opts[]) {
    const out = prompt([say("早安"), say(KEY, true)], opts);
    assert.ok(out.includes("又收回了")); assert.ok(!out.includes(KEY)); assert.ok(!out.includes(ADDED));
  }
});

test("P38 反向：沒收回的、讀過才收回的、別句還有提到的，照舊觸發", () => {
  assert.ok(prompt([say(KEY)]).includes(ADDED));
  assert.ok(prompt([say(KEY), say(KEY, true)]).includes(ADDED));
  const { sid, id } = newChar();
  const old = pushChatMessage({ sessionId: sid, role: "user", content: KEY, createdAt: "2026-01-01T00:00:00Z" } as never);
  pushChatMessage({ sessionId: sid, role: "assistant", content: "我看到了", createdAt: "2026-01-01T00:01:00Z" } as never);
  retractChatMessage(old.id);
  const history = loadChatMessages(sid); assert.ok(history[0].isRetracted && !history[0].retractedUnseen);
  const text = assemblePromptPayload({ character: loadCharacters().find(c => c.id === id)!, history, regexes: [], timeAware: false, skipAiSelfBlock: true,
    preset: { prompts: [{ identifier: "worldInfoAfter", enabled: true, marker: true, role: "system", content: "" }, { identifier: "note", enabled: true, role: "system", content: "最後 {{lastUserMessage}}" }] } as never,
    worldBooks: [{ id: "book", entries: [{ uid: 1, position: 1, content: ADDED, key: KEY }] }] as never }).map(m => m.content).join("\n");
  assert.ok(text.includes(ADDED)); assert.ok(text.includes("最後 " + KEY), "讀過才收回的，巨集照舊");
});

test("P39 最後一句巨集：沒讀到就收回的只給收回提示，其他照舊", () => {
  const macro = "最後：{{lastUserMessage}}｜{{lastCharMessage}}｜{{lastMessage}}";
  const hidden = prompt([reply("在嗎"), say(KEY, true)], { macro });
  assert.ok(!hidden.includes(KEY)); assert.match(hidden, /最後：[^｜]*又收回了[^｜]*｜在嗎｜[^｜]*又收回了/);
  assert.ok(prompt([reply("在嗎"), say(KEY)], { macro }).includes(`最後：${KEY}｜在嗎｜${KEY}`));
});

test("P41 常駐條目照勾選的觸發機率；沒勾的、100% 的照舊一律帶", t => {
  const has = (entry: object) => prompt([say("早安")], { entry: { constant: true, ...entry } }).includes(ADDED);
  assert.equal(has({ useProbability: true, probability: 0 }), false);
  for (const entry of [{}, { probability: 0 }, { useProbability: false, probability: 0 }, { useProbability: true }, { useProbability: true, probability: 100 }]) assert.ok(has(entry), JSON.stringify(entry));
  let roll = 0.4; t.mock.method(Math, "random", () => roll);
  assert.ok(has({ useProbability: true, probability: 50 })); roll = 0.6; assert.ok(!has({ useProbability: true, probability: 50 }));
  assert.ok(isWorldBookEntryActivated({ constant: true, useProbability: true, probability: 0 } as never, ""), "記憶整理走的判斷不變");
});

test("P42 正則替換：沒有的組補空字串，有的組、具名組、整段照舊", () => {
  const run = (findRegex: string, replaceString: string, text = "axb") => testRegexRule({ findRegex, replaceString } as never, text).output;
  assert.deepEqual([run("/x/g", "$1"), run("/x/g", "$2"), run("/x/g", "$3"), run("/(a)(x)/g", "$3"), run("/(?<k>x)/g", "$2"), run("/(?<k>x)/g", "$4")], ["ab", "ab", "ab", "b", "ab", "ab"]);
  assert.deepEqual([run("/x/g", "[$0]"), run("/x/g", "[{{match}}]"), run("/(a)(x)/g", "$2$1"), run("/(?<k>x)/g", "$<k>$1"), run("/(a)(z)?/g", "[$2]")], ["a[x]b", "a[x]b", "xab", "axxb", "[]xb"]);
});

test("P43 正則深度：最新一則是 0，往前遞增；不限或最小 0 的照舊全部處理", () => {
  const hit = (range: object, plain: boolean) => prompt([say("標記一"), reply("標記二"), say("標記三")],
    { plain, rules: [{ placement: [1], promptOnly: true, historyOnly: true, findRegex: "/標記/g", replaceString: "換", ...range }] }).match(/(標記|換)[一二三]/g)!.map(x => x[0]).join("");
  for (const plain of [false, true]) {
    assert.equal(hit({ maxDepth: 0 }, plain), "標標換"); assert.equal(hit({ maxDepth: 1 }, plain), "標換換");
    assert.equal(hit({ minDepth: 1 }, plain), "換換標"); assert.equal(hit({ minDepth: 1, maxDepth: 1 }, plain), "標換標");
    for (const range of [{}, { minDepth: 0 }, { minDepth: -1 }]) assert.equal(hit(range, plain), "換換換");
  }
});

test("SET101 只勾「僅歷史訊息」也會改送出去的聊天；只改顯示的照舊不送；沒勾的規則不變", () => {
  const sent = (rule: object) => prompt([say("薄荷好喝"), reply("嗯")], { rules: [{ placement: [1], findRegex: "/薄荷/g", replaceString: "紅茶", ...rule }] });
  assert.ok(sent({ historyOnly: true }).includes("紅茶好喝")); assert.ok(!sent({ historyOnly: true }).includes("薄荷"));
  assert.ok(sent({ historyOnly: true, markdownOnly: true }).includes("薄荷好喝")); assert.ok(sent({}).includes("薄荷好喝"));
});
