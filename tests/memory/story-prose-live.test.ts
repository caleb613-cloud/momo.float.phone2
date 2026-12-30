// 劇情、線下送出去的文風維持線上 c2df1102 的原樣（Amber 比過三段劇情選定的）：整理夢境不能動到，一字都不能變。
// 整包只鎖文風的段落（五段內建文風、每輪那段 LONG_TURN_LINES、劇情選的文風方案）；其他重複的規則可以整理，見 lib/prompt-once.ts 和 docs/qa/prompt-tidy/story-offline.md。
// fixtures/story-prose-live.json 是在 c2df1102 上跑出來的。真的要改劇情或線下的文風，先問過她，再用 UPDATE_STORY_PROSE=1 重寫。
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import * as bridge from "../../lib/chat-offline-bridge";
import * as chat from "../../lib/chat-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { houseProse, mergeTurnProse, PROSE_DEFAULTS, saveProse, type HouseProseKind } from "../../lib/house-prose";
import { previewStoryPromptPayload } from "../../lib/story-engine";
import { LONG_TURN_LINES } from "../../lib/writing-habits";

const FILE = new URL("./fixtures/story-prose-live.json", import.meta.url);
const textOf = (messages: ReadonlyArray<{ role?: unknown; content: unknown }>) => messages.map(m => `${String(m.role)}\n${String(m.content)}`).join("\n\n");
/** 從真正送出的整包挑出文風的段落；多一次、少一次都會對不上 */
const proseOf = (text: string) => [...text.matchAll(/【內建文風】[\s\S]*?(?=\n\n)|- 先在心裡對一次角色設定[\s\S]*?深情的樣板。|正文文風方案【[^\n]*/g)].map(hit => hit[0]).join("\n\n");
const reset = () => { const { houseProse: _off, houseProseText: _text, ...rest } = chat.loadChatAppSettings(); chat.saveChatAppSettings(rest); };

test("劇情、線下和其他長文組出來的文風，跟線上 c2df1102 一字不差", async t => {
  const now = Date.parse("2026-12-31T04:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  t.mock.method(Math, "random", () => 0.5);
  const { id, sid } = newChar({ name: "周遠", persona: "修船的人。話少。" });
  const session = chat.loadChatSessions().find(item => item.id === sid)!;
  const talk = ["我走過去", "他收起傘。", "我看著他"].map((content, i) => ({ id: `t${i}`, sessionId: sid, role: i % 2 ? "assistant" : "user", content, status: "sent", createdAt: new Date(now - (9 - i) * 60_000).toISOString() }));
  const names = { charName: "周遠", userName: "小滿", rand: () => 0 };
  const out: Record<string, string> = {};
  const put = (key: string, text: string) => { assert.ok(text.length > 0 || /清空|關掉/.test(key), key); out[key] = `${text.length} ${createHash("sha256").update(text.split(id).join("ID").split(sid).join("SID")).digest("hex").slice(0, 24)}`; };
  const states: Array<[string, () => void]> = [
    ["出廠", () => {}], ["關掉", () => chat.saveChatAppSettings({ ...chat.loadChatAppSettings(), houseProse: false })], ["清空", () => { saveProse("common", ""); saveProse("fiction", ""); }],
    ["改過共用", () => saveProse("common", `${PROSE_DEFAULTS.common}\n- 我自己加的。`)], ["改過線下", () => saveProse("fiction", `${PROSE_DEFAULTS.fiction}\n- 我自己加的。`)],
  ];
  try {
    put("出廠五段", Object.values(PROSE_DEFAULTS).join("\n\n")); put("每輪長文", LONG_TURN_LINES.join("\n"));
    for (const [state, change] of states) {
      reset(); change();
      for (const kind of ["story", "base", "first", "diary", "interview", "cocreate"] as HouseProseKind[]) for (const canReply of [true, false]) put(`${state}・內建文風・${kind}・${canReply}`, houseProse(kind, [], { canReply }));
      for (const style of ["inner", "action"] as const) {
        put(`${state}・線下寫法・${style}`, mergeTurnProse(bridge.offlineStyleTokenText(style))); put(`${state}・群聊線下寫法・${style}`, mergeTurnProse(bridge.offlineStyleTokenText(style, true)));
        const own = { ...session, offlineStyle: style }; chat.saveChatSessions(chat.loadChatSessions().map(item => (item.id === sid ? own : item)));
        put(`${state}・線下整包的文風・${style}`, proseOf(textOf((await buildChatPromptMessages(own as never, talk as never, { appTags: ["chat", "offline"], noLiveLocation: true } as never)).llmMessages)));
      }
      put(`${state}・線下每輪`, bridge.buildOfflineTurnReminder({ ...names, novel: true })); put(`${state}・群聊線下每輪`, bridge.buildOfflineTurnReminder({ ...names, novel: true, group: true }));
      put(`${state}・劇情每輪`, bridge.buildStoryTurnReminder({ ...names, allowInner: true, length: { minChars: 800, maxChars: 1500 } }));
      put(`${state}・劇情整包的文風`, proseOf(textOf((await previewStoryPromptPayload(id, talk.map(m => ({ id: m.id, sessionId: "st", role: m.role, rawContent: m.content, createdAt: m.createdAt })) as never)).messages)));
    }
  } finally { reset(); }
  if (process.env.UPDATE_STORY_PROSE) writeFileSync(FILE, `${JSON.stringify(out, null, 1)}\n`);
  assert.ok(existsSync(FILE));
  assert.deepEqual(out, JSON.parse(readFileSync(FILE, "utf8")));
});
