// 私聊提示詞：收回的字、世界書、正則。假資料，一律通用範例
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadCharacters } from "../../lib/character-storage";
import { assemblePromptPayload } from "../../lib/llm-prompt-assembler";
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
