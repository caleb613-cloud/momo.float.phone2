// 按「繼續」由角色照心意推進、不逼每段換動作；角色不拿錢和買賣的說法談感情，每次請求只帶一次。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { fakeModel, setupLongStory } from "./helpers/long-story";
import { assembleGroupPromptPayload, assemblePromptPayload } from "../../lib/llm-prompt-assembler";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { adaptPresetFactoryText, GROUP_SPECTATOR_ADVANCE_RULE, PREV_GROUP_SPECTATOR_ADVANCE_RULE } from "../../lib/preset-factory-compat";
import { hasPlainTalk, PLAIN_TALK_RULE } from "../../lib/plain-talk";
import { plainTalkAndRested } from "../../lib/rested-topics";
import { storyTurnNotes } from "../../lib/story-continuity";
import { dreamProseReminder } from "../../lib/dream-story";

const names = { char: "阿澈", user: "小滿" };
const OLD = /至少選一樣|場面必須跟這一段開頭不一樣|這次換一種|每個段落都要有新的動作/;
const count = (text: string) => text.split(PLAIN_TALK_RULE).length - 1;
const textOf = (messages: ReadonlyArray<{ content: unknown }>) => messages.map(m => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n");

test("連按 1、2、5 次繼續：照心意往下走，不叫他換動作；她有打字就照她寫的", () => {
  for (const times of [1, 2, 5]) {
    const turns = [{ role: "user", content: "我靠過去" }, ...Array.from({ length: times }, (_, i) => [{ role: "assistant", content: `第${i}段，他還握著她的手。` }, { role: "user", content: "繼續" }]).flat()];
    const note = storyTurnNotes({ turns, names });
    assert.doesNotMatch(note, OLD);
    assert.match(note, /由阿澈推進/);
    assert.match(note, /此刻想要什麼、在意什麼/);
    assert.match(note, /同一個動作或姿勢可以延續/);
    assert.match(note, /禁止重寫上一段寫過的動作/);
    assert.match(note, /禁止替小滿決定動作、說話或答應；小滿先前說過停或抗拒的事/);
    assert.equal(/順著同一個心意走下去，不要每次另起新的事/.test(note), times > 1);
  }
  const typed = storyTurnNotes({ turns: [{ role: "assistant", content: "他握著她的手。" }, { role: "user", content: "「我想回家」" }], names });
  assert.match(typed, /剛寫的這一步為準/);
  assert.doesNotMatch(typed, /由阿澈推進/);
  assert.match(dreamProseReminder(names), /同一層意思換句話講[\s\S]*每一段都要往下走/);
  assert.doesNotMatch(dreamProseReminder(names), OLD);
});

test("線下真正送出的整份內容：沒有舊句子，算帳規則只有一次，只打一次", async t => {
  const [c] = await setupLongStory();
  const { createOrGetSession } = await import("../../lib/chat-storage");
  const { generateOfflineChatCompletion } = await import("../../lib/chat-engine");
  const { buildOfflinePromptHistory } = await import("../../lib/offline-prompt-builder");
  const session = createOrGetSession(c.id);
  const log = fakeModel(t, () => "<content>他沒鬆手。</content><summary>他握著她的手。</summary>");
  const turns = [{ id: "t1", sessionId: session.id, userContent: "我靠過去", assistantContent: "他握著她的手。", summary: "", createdAt: new Date(Date.now() - 60_000).toISOString() }];
  await generateOfflineChatCompletion(session, buildOfflinePromptHistory(session, turns as never, "繼續"));
  const sent = textOf(log.sent);
  assert.equal(log.calls, 1);
  assert.equal(count(sent), 1);
  assert.doesNotMatch(sent, OLD);
});

test("走預設的每個地方都有，而且只有一次；排行程沒有", () => {
  const TAGS = [["chat", "text"], ["chat", "text", "followup"], ["chat", "voice"], ["chat", "video"], ["chat", "offline"], ["story"], ["vn"], ["diary", "entries"], ["diary", "notewall"], ["diary", "notewall_reply"],
    ["moments"], ["interview_magazine", "answer"], ["xiaohongshu", "comment"], ["checkphone"], ["theater", "scene"], ["dwelling"], ["adventure"], ["reading"], ["cocreate"], ["game"], ["shopping"]];
  const run = (appTags: string[], preset: unknown = createBuiltinPreset()) => textOf(assemblePromptPayload({
    character: { id: "c1", name: "阿澈", persona: "船長" } as never,
    history: [{ id: "u1", sessionId: "s", role: "user", content: "在嗎", status: "sent", createdAt: new Date().toISOString() }] as never,
    preset, regexes: [], userName: "小滿", appId: appTags[0], appTags,
  } as unknown as Parameters<typeof assemblePromptPayload>[0]));
  for (const tags of TAGS) assert.equal(count(run(tags)), 1, tags.join("/"));
  assert.equal(count(run(["chat", "text"], null)), 1, "沒選預設也有");
  assert.equal(count(run(["calendar"])), 0);
  for (const appTags of [["group_chat"], ["group_chat", "offline"], ["group_chat", "voice"], ["group_chat", "spectator"]]) {
    const out = textOf(assembleGroupPromptPayload({ members: [], history: [], preset: createBuiltinPreset(), regexes: [], userName: "小滿", groupName: "群", appTags } as unknown as Parameters<typeof assembleGroupPromptPayload>[0]));
    assert.equal(count(out), 1, appTags.join("/"));
    assert.doesNotMatch(out, /翻舊/);
  }
});

test("圍觀群的「翻舊賬」：存著的舊預設在送出前換掉，自己改過的不動", () => {
  assert.equal(adaptPresetFactoryText(`開頭\n${PREV_GROUP_SPECTATOR_ADVANCE_RULE}\n結尾`), `開頭\n${GROUP_SPECTATOR_ADVANCE_RULE}\n結尾`);
  assert.equal(adaptPresetFactoryText("- 我自己寫的：翻舊賬也可以。"), "- 我自己寫的：翻舊賬也可以。");
});

test("自己寫提示詞的：時光信、陪讀的一句話、攻略本送出的都有一次", async () => {
  const { id } = newChar();
  const seen = async (run: () => Promise<unknown>, reply = "好。") => {
    setModel(() => reply);
    await run().catch(() => undefined);
    assert.ok(calls.length > 0, "有送出");
    for (const sent of calls) assert.equal(count(sent), 1);
  };
  const { writeFutureLetter } = await import("../../lib/future-letters");
  await seen(() => writeFutureLetter(id));
  const { generateCompanionText } = await import("../../lib/companion-line");
  await seen(() => (generateCompanionText as (...args: unknown[]) => Promise<unknown>)(id, () => "在旁邊看書。", "請說一句。", 30));
  const { startStrategyGame } = await import("../../lib/strategy-book");
  await seen(() => startStrategyGame({ characterId: id, mode: "novel", totalRounds: 3 } as never));
});

test("其他自己寫提示詞的檔案都接了共用規則", () => {
  const EXPECT: Record<string, number> = { "lib/dream-story.ts": 1, "lib/dream-theatre.ts": 2, "lib/float-invites.ts": 1, "lib/focus.ts": 1, "lib/now-moment.ts": 1, "lib/peek-phone.ts": 1, "lib/threads-reply-engine.ts": 1, "lib/map-rpg-engine.ts": 3, "lib/mixology/engine.ts": 1, "lib/future-letters.ts": 2, "components/chat/chat-settings-panel.tsx": 1 };
  for (const [file, times] of Object.entries(EXPECT)) {
    const source = readFileSync(file, "utf8").replace(/^import .*$/gm, "");
    // plainTalkAndRested、shortTalkAndRested 就是這條規則加上她說過不要再提的事
    assert.equal(source.split(/PLAIN_TALK_RULE|TalkAndRested\(/).length - 1, times, file);
  }
  assert.ok(hasPlainTalk(PLAIN_TALK_RULE));
  assert.equal(plainTalkAndRested("nobody", "小滿"), PLAIN_TALK_RULE);
});
