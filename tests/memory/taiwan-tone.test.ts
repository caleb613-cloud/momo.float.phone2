// 說話的口氣：禁止大陸用語、北方口語、兒化音，題材不改變角色口氣。每個會寫角色說話的請求剛好帶一次。
import test from "node:test";
import assert from "node:assert/strict";
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { buildPrivateChatRealWorldParts } from "../../lib/chat-engine";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { loadChatAppSettings, saveChatAppSettings } from "../../lib/chat-storage";
import { houseProse, PROSE_BOOK_ID, PROSE_DEFAULTS, proseText, saveProse } from "../../lib/house-prose";
import { assembleGroupPromptPayload, assemblePromptPayload } from "../../lib/llm-prompt-assembler";
import { buildTaiwanPhrasingLine } from "../../lib/taiwan-phrasing";
import { TONE_RULE, toneRule, withTone } from "../../lib/tone-rule";

const times = (text: string) => text.split(TONE_RULE).length - 1;
const textOf = (messages: ReadonlyArray<{ content: unknown }>) => messages.map(m => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n");
const set = (patch: Record<string, unknown>) => saveChatAppSettings({ ...loadChatAppSettings(), ...patch } as never);
const BOOK = [{ id: PROSE_BOOK_ID, name: "20-文風校正", entries: [] }];
const one = (appTags: string[], worldBooks: unknown[] = []) => textOf(assemblePromptPayload({
  character: { id: "c1", name: "阿澈", persona: "船長" } as never,
  history: [{ id: "u1", sessionId: "s", role: "user", content: "在嗎", status: "sent", createdAt: new Date().toISOString() }] as never,
  preset: createBuiltinPreset(), worldBooks, regexes: [], userName: "小滿", appId: appTags[0], appTags,
} as unknown as Parameters<typeof assemblePromptPayload>[0]));
const group = (appTags: string[]) => textOf(assembleGroupPromptPayload({
  members: [{ character: { id: "c1", name: "阿澈", persona: "船長" }, worldBooks: [] }], history: [], preset: createBuiltinPreset(), regexes: [], userName: "小滿", groupName: "群", appTags,
} as unknown as Parameters<typeof assembleGroupPromptPayload>[0]));

test("那一條寫全了：大陸用語、北方口語、兒化音、題材不改口氣、人設指定的照人設；不放被點名的詞", () => {
  for (const part of ["禁止大陸用語", "北方口語", "兒化音", "只影響場景和物件", "禁止寫成粗獷口氣", "指定口音或語言時照人設"]) assert.ok(TONE_RULE.includes(part), part);
  assert.doesNotMatch(TONE_RULE + PROSE_DEFAULTS.common, /疙瘩/);
  assert.match(PROSE_DEFAULTS.common, /禁止大陸用語：質量（指品質）、視頻、軟件、立馬/);
  assert.match(buildTaiwanPhrasingLine(), /嘴欠/);
});

test("走預設的 App：長文、短文都剛好一次，關掉文風、綁文風世界書、自己改過文風也一樣；排行程不帶", () => {
  const apps = [["chat", "offline"], ["story"], ["vn"], ["black_market_theater"], ["diary", "entries"], ["interview_magazine", "answer"], ["cocreate", "write"], ["diary", "notewall"], ["moments"], ["xiaohongshu", "comment"], ["checkphone"], ["reading"], ["game"]];
  const check = (why: string, books: unknown[] = []) => { for (const tags of apps) assert.equal(times(one(tags, books)), 1, `${why} ${tags.join("/")}`); assert.equal(times(group(["group_chat", "offline"])), 1, `${why} 群聊線下`); };
  check("預設"); check("綁書", BOOK);
  set({ houseProse: false }); check("關掉"); set({ houseProse: true });
  saveProse("common", "【文風】照我寫的。"); check("自己改過");
  assert.equal(proseText("common"), "【文風】照我寫的。");
  saveProse("common", null);
  assert.equal(times(one(["calendar"])), 0);
});

test("線上聊天跟著「台灣繁中用語」那句，關掉就沒有；線下那句不重複", () => {
  assert.equal(times(one(["chat", "text"])), 0); assert.equal(times(group(["group_chat", "text"])), 0);
  const { id } = newChar();
  const parts = (isOfflineMode: boolean) => buildPrivateChatRealWorldParts({
    session: { id: "s", contactId: id, isGroup: false } as never, character: { id, name: "阿澈" } as never, userIdentity: null as never, includeLocation: false, location: null,
    timeAware: true, hasNowBlock: false, now: new Date(), noLive: true, customAppTask: false, sharingNow: false, isOfflineMode,
  }).realWorldBlocks.join("\n");
  assert.equal(times(parts(false)), 1); assert.equal(times(parts(true)), 0); assert.match(parts(true), /台灣慣用語/);
  set({ taiwanPhrasing: false }); assert.equal(times(parts(false)), 0); set({ taiwanPhrasing: true });
});

test("自己寫提示詞的：真正送出的每一次都剛好一次", async () => {
  const { id } = newChar();
  const seen = async (name: string, run: () => Promise<unknown>) => {
    setModel(() => "好。");
    await run().catch(() => undefined);
    assert.ok(calls.length > 0, name);
    for (const sent of calls) assert.equal(times(sent), 1, name);
  };
  const { writeFutureLetter } = await import("../../lib/future-letters");
  const { generateDream } = await import("../../lib/dream-theatre");
  const { startStrategyGame, draftStrategyQuiz } = await import("../../lib/strategy-book");
  for (const on of [true, false]) {
    set({ houseProse: on });
    await seen("時光信", () => writeFutureLetter(id));
    await seen("入夢", () => generateDream(id));
    await seen("攻略本", () => startStrategyGame({ characterId: id, mode: "novel", totalRounds: 3 } as never));
    await seen("攻略本出題", () => draftStrategyQuiz(id));
  }
  set({ houseProse: true });
  assert.deepEqual(withTone(houseProse("base")), [houseProse("base")]);
  assert.deepEqual(withTone(""), [TONE_RULE]);
  assert.equal(toneRule(houseProse("story")), "");
});

test("設定裡關掉「台灣用語」：其他 App 也不補這條，開回來就有", () => {
  const apps = [["story"], ["moments"], ["checkphone"], ["game"]];
  set({ houseProse: false, taiwanPhrasing: false });
  try {
    for (const tags of apps) assert.equal(times(one(tags)), 0, tags.join("/"));
    assert.equal(times(group(["group_chat", "offline"])), 0);
    assert.equal(toneRule(), ""); assert.deepEqual(withTone(""), []); assert.deepEqual(withTone("文風"), ["文風"]);
  } finally { set({ taiwanPhrasing: true }); }
  for (const tags of apps) assert.equal(times(one(tags)), 1, tags.join("/"));
  set({ houseProse: true });
});
