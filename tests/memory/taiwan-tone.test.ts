// 說話的口氣：禁止大陸用語、北方口語、兒化音，題材不改變角色口氣，之前的對話和世界書裡的用詞不照抄。
// 每個會寫角色說話的請求剛好帶一次，而且放在整包最後面。
import test from "node:test";
import assert from "node:assert/strict";
import { newChar } from "./helpers/memory-kit";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { toLlmRequestMessages } from "../../lib/llm-provider-adapter";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { createGroupSession, loadChatAppSettings, loadChatMessages, loadChatSessions, pushChatMessage, saveChatAppSettings } from "../../lib/chat-storage";
import { houseProse, PROSE_BOOK_ID, PROSE_DEFAULTS, proseText, saveProse } from "../../lib/house-prose";
import { assemblePromptPayload } from "../../lib/llm-prompt-assembler";
import { TONE_RULE, toneAfter, toneRule, withToneLast } from "../../lib/tone-rule";
import { keepToneLast, TAIWAN_LEAD } from "../../lib/tone-rule-text";
import { parseWorldBookFromJson, loadBindingConfig, saveBindingConfig, saveWorldBooks } from "../../lib/settings-storage";

const times = (text: string) => text.split(TONE_RULE).length - 1;
/** 加了三句之前的原文：一個字都不能少 */
const BEFORE = "禁止大陸用語、中國北方口語和兒化音。古風、奇幻、末日這些題材只影響場景和物件，角色怎麼說話照人設；人設沒寫粗獷，禁止寫成粗獷口氣。人設另有指定口音或語言時照人設。";
const textOf = (messages: ReadonlyArray<{ content: unknown }>) => messages.map(m => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n");
const set = (patch: Record<string, unknown>) => saveChatAppSettings({ ...loadChatAppSettings(), ...patch } as never);
const BOOK = [{ id: PROSE_BOOK_ID, name: "20-文風校正", entries: [] }];
const one = (appTags: string[], worldBooks: unknown[] = []) => textOf(assemblePromptPayload({
  character: { id: "c1", name: "阿澈", persona: "船長" } as never,
  history: [{ id: "u1", sessionId: "s", role: "user", content: "在嗎", status: "sent", createdAt: new Date().toISOString() }] as never,
  preset: createBuiltinPreset(), worldBooks, regexes: [], userName: "小滿", appId: appTags[0], appTags,
} as unknown as Parameters<typeof assemblePromptPayload>[0]));

test("那一條寫全了：大陸用語、北方口語、兒化音、題材不改口氣、人設指定的照人設；不放被點名的詞", () => {
  for (const part of ["禁止大陸用語", "北方口語", "兒化音", "只影響場景和物件", "禁止寫成粗獷口氣", "指定口音或語言時照人設"]) assert.ok(TONE_RULE.includes(part), part);
  assert.doesNotMatch(TONE_RULE + PROSE_DEFAULTS.common, /疙瘩/);
  assert.match(PROSE_DEFAULTS.common, /禁止大陸用語：質量（指品質）、視頻、軟件、立馬/);
  assert.match(TAIWAN_LEAD, /嘴欠/);
  assert.ok(TONE_RULE.startsWith(BEFORE), "原本的一字不差");
  for (const part of ["說話時一律換成台灣說法，禁止照抄", "人名、地名、作品名和其他專有名詞照原樣", "禁止說：折騰、夠嗆、「挺」加形容詞、這會兒、一會兒、咋、啥、利索、靠譜", "禁止用粗話、短促命令或大哥口氣裝強勢，也禁止霸總腔", "身分高、古風、吃醋、保護對方的場面也一樣", "人設真的這樣寫的照人設"]) assert.ok(TONE_RULE.includes(part), part);
  assert.doesNotMatch(TONE_RULE, /「行」/);
});

test("走預設的 App：長文、短文都剛好一次，關掉文風、綁文風世界書、自己改過文風也一樣；排行程不帶", () => {
  const apps = [["story"], ["vn"], ["black_market_theater"], ["diary", "entries"], ["interview_magazine", "answer"], ["cocreate", "write"], ["diary", "notewall"], ["moments"], ["xiaohongshu", "comment"], ["checkphone"], ["reading"], ["game"]];
  const check = (why: string, books: unknown[] = []) => { for (const tags of apps) { const sent = one(tags, books); assert.equal(times(sent), 1, `${why} ${tags.join("/")}`); assert.ok(sent.endsWith(TONE_RULE), `${why} ${tags.join("/")} 在最後`); } };
  check("預設"); check("綁書", BOOK);
  set({ houseProse: false }); check("關掉"); set({ houseProse: true });
  saveProse("common", "【文風】照我寫的。"); check("自己改過");
  assert.equal(proseText("common"), "【文風】照我寫的。");
  saveProse("common", null);
  assert.equal(times(one(["calendar"])), 0);
  assert.equal(PROSE_DEFAULTS.common.includes(BEFORE), false, "內建文風裡那一行移到最後了");
  // 改過內建文風、存著的那份還有舊的那一行：不送兩次
  saveProse("common", `【文風】照我寫的。\n【台灣語感】照我寫的。\n- ${BEFORE}\n- 我加的一行。`);
  const mine = one(["story"]); assert.equal(times(mine), 1); assert.equal(mine.split(BEFORE).length - 1, 1); assert.match(mine, /- 我加的一行。/);
  assert.match(proseText("common"), /禁止大陸用語、中國北方口語/, "她存的不動"); saveProse("common", null);
});

/** 聊過天、世界書有大陸用語的私聊 */
function chatted() {
  const { id, sid } = newChar({ persona: "阿澈，船長。\n\n【說話方式】\n話少。" });
  const book = parseWorldBookFromJson(JSON.stringify({ id: "wb_cn", name: "設定", description: "", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", entries: [{ uid: 1, key: "", content: "【設定】他愛看視頻，屏幕很大。", comment: "常駐", constant: true, disable: false, use_regex: false, position: 1, depth: 4, insertion_order: 10 }] }), "a.json")!;
  saveWorldBooks([book]);
  const b = loadBindingConfig(); b.globalDefaults = { ...b.globalDefaults, worldBookIds: [book.id] }; saveBindingConfig(b);
  pushChatMessage({ sessionId: sid, role: "assistant", content: "這趟夜車夠折騰的" } as never);
  pushChatMessage({ sessionId: sid, role: "user", content: "那你回家早點睡" } as never);
  return { id, session: loadChatSessions().find(item => item.id === sid)!, history: loadChatMessages(sid) };
}
const wire = (messages: Parameters<typeof toLlmRequestMessages>[0]) => textOf(toLlmRequestMessages(messages) as never);

test("私聊、線下：剛好一次，在世界書和聊天紀錄後面、整包最後；接在他自己的說話方式那段", async () => {
  const { session, history } = chatted();
  for (const appTags of [["chat", "text"], ["chat", "voice"], ["chat", "text", "idle_wake"], ["chat", "offline"]]) {
    const { llmMessages } = await buildChatPromptMessages(session, history, { appTags, noLiveLocation: true, ...(appTags.includes("idle_wake") ? { timedWakeElapsedMinutes: 90 } : {}) } as never);
    const sent = wire(llmMessages), why = appTags.join("/");
    assert.equal(times(sent), 1, why); assert.equal(sent.split(TAIWAN_LEAD).length - 1, 1, why);
    assert.ok(sent.endsWith(TAIWAN_LEAD + TONE_RULE), `${why} 在最後`);
    for (const before of ["屏幕很大", "夠折騰的", "那你回家早點睡"]) assert.ok(sent.indexOf(before) >= 0 && sent.indexOf(before) < sent.indexOf(TONE_RULE), `${why} ${before}`);
    const last = String(llmMessages.at(-1)!.content);
    assert.match(last, appTags.includes("offline") ? /### 這一輪的寫法/ : /【回話前的提醒】/, why);
  }
  set({ taiwanPhrasing: false });
  const off = wire((await buildChatPromptMessages(session, history, { appTags: ["chat", "text"], noLiveLocation: true } as never)).llmMessages);
  set({ taiwanPhrasing: true });
  assert.equal(times(off), 0); assert.doesNotMatch(off, /台灣慣用語/);
});

test("群聊、群聊線下：剛好一次，在整包最後", async () => {
  const { id } = chatted();
  const session = createGroupSession("晚餐", [id]);
  pushChatMessage({ sessionId: session.id, role: "user", content: "誰要吃飯" } as never);
  for (const appTags of [undefined, ["group_chat", "offline"]]) {
    const sent = textOf((await previewGroupPromptRequestSnapshot(session, loadChatMessages(session.id), { appTags } as never)).messages as never);
    assert.equal(times(sent), 1); assert.ok(sent.endsWith(TONE_RULE)); assert.ok(sent.indexOf("誰要吃飯") < sent.indexOf(TONE_RULE));
  }
});

test("組好之後又接了別的，送出前帶到最後；後面已經有他的回覆或工具結果的不動", () => {
  const system = (content: string) => ({ role: "system" as const, content });
  const said = { role: "user" as const, content: "在嗎", _debugMeta: { _fromHistory: true } };
  const built = withToneLast([system("規則"), said]);
  assert.deepEqual(built.map(m => m.role), ["system", "user", "system"]);
  const sent = keepToneLast([...built, system("篇幅 300 字")]);
  assert.deepEqual(sent.map(m => m.content), ["規則", "在嗎", `篇幅 300 字\n\n${TONE_RULE}`]);
  assert.deepEqual(keepToneLast([...built, { role: "user" as const, content: "資料" }]).map(m => m.content), ["規則", "在嗎", `資料\n\n寫的時候：${TONE_RULE}`]);
  const photo = keepToneLast([...built, { role: "user" as const, content: [{ type: "text", text: "配圖" }, { type: "image_url" }] }]);
  assert.equal(JSON.stringify(photo).split("兒化音").length - 1, 1); assert.match(JSON.stringify(photo.at(-1)), /兒化音/); assert.equal(keepToneLast(photo), photo);
  for (const later of [[{ role: "assistant" as const, content: "佔位" }, { role: "user" as const, content: "結果" }], [{ role: "tool" as const, content: "結果" }]]) {
    const messages = [...built, ...later]; assert.equal(keepToneLast(messages), messages);
  }
  const none = [system("整理記憶")]; assert.equal(keepToneLast(none), none);
  assert.equal(toneAfter("請輸出。"), `請輸出。\n\n寫的時候：${TONE_RULE}`);
});

/** 真的送出去的每一包（全部訊息） */
function captureBodies(): string[] {
  const bodies: string[] = [];
  (globalThis as { fetch: unknown }).fetch = async (_url: string, init?: { body?: string }) => {
    const body = JSON.parse(init?.body ?? "{}"); if (!body.messages) return new Response("{}", { status: 503 });
    bodies.push(textOf(body.messages));
    return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "好。" } }] }), { status: 200 });
  };
  return bodies;
}

test("自己寫提示詞的：真正送出的每一次都剛好一次", async () => {
  const { id } = newChar();
  const bodies = captureBodies();
  const seen = async (name: string, run: () => Promise<unknown>) => {
    bodies.length = 0;
    await run().catch(() => undefined);
    assert.ok(bodies.length > 0, name);
    for (const sent of bodies) { assert.equal(times(sent), 1, name); assert.ok(sent.trimEnd().endsWith(TONE_RULE), `${name} 在最後`); }
  };
  const { writeFutureLetter } = await import("../../lib/future-letters");
  const { generateDream } = await import("../../lib/dream-theatre");
  const { startStrategyGame, draftStrategyQuiz } = await import("../../lib/strategy-book");
  const { generateDiaryEntryForCharacter } = await import("../../lib/diary-entry-engine");
  const { generateNoteWallCharacterNote } = await import("../../lib/notewall-engine");
  const { sayFocusEnd } = await import("../../lib/focus");
  const { sayVocabCheer } = await import("../../lib/vocab");
  const { suggestCharGoals } = await import("../../lib/char-goals");
  const { generateThreadsReply } = await import("../../lib/threads-reply-engine");
  const { generateCoCreateChapterAutoArchive } = await import("../../lib/cocreate-engine");
  for (const on of [true, false]) {
    set({ houseProse: on });
    await seen("時光信", () => writeFutureLetter(id));
    await seen("入夢", () => generateDream(id));
    await seen("攻略本", () => startStrategyGame({ characterId: id, mode: "novel", totalRounds: 3 } as never));
    await seen("攻略本出題", () => draftStrategyQuiz(id));
    await seen("日記", () => generateDiaryEntryForCharacter(id, []));
    await seen("便籤牆", () => generateNoteWallCharacterNote(id, []));
    await seen("陪專注", () => sayFocusEnd({ characterId: id, minutes: 25, calls: 0 } as never));
    await seen("背單字", () => sayVocabCheer(id, 10, 2));
    await seen("他的目標", () => suggestCharGoals(id));
    await seen("脆的回覆", () => generateThreadsReply({ id: "p", text: "今天好累", author: { name: "小滿" } } as never, id, []));
    await seen("共創的路人短評", () => generateCoCreateChapterAutoArchive({ partnerCharacterId: id, title: "海邊" } as never, { num: 1, title: "一", titleEn: "one", content: "她走到海邊。" } as never));
  }
  set({ houseProse: true });
  assert.equal(times(houseProse("base")), 0);
});

test("設定裡關掉「台灣用語」：其他 App 也不補這條，開回來就有", () => {
  const apps = [["story"], ["moments"], ["checkphone"], ["game"]];
  set({ houseProse: false, taiwanPhrasing: false });
  try {
    for (const tags of apps) assert.equal(times(one(tags)), 0, tags.join("/"));
    assert.equal(toneRule(), ""); assert.equal(toneAfter("請輸出。"), "請輸出。");
    set({ houseProse: true }); assert.doesNotMatch(one(["story"]), /兒化音/, "內建文風開著也沒有");
  } finally { set({ taiwanPhrasing: true }); }
  for (const tags of apps) assert.equal(times(one(tags)), 1, tags.join("/"));
  set({ houseProse: true });
});

test("關掉「台灣用語」：陪專注、背單字只說繁體中文，也不帶口氣規則；開著一字不變", async () => {
  const { id } = newChar(), bodies = captureBodies();
  const { sayFocusEnd } = await import("../../lib/focus");
  const { sayVocabCheer } = await import("../../lib/vocab");
  const send = async () => { bodies.length = 0; await sayFocusEnd({ characterId: id, minutes: 25, calls: 0 } as never); await sayVocabCheer(id, 10, 2); return [...bodies]; };
  for (const sent of await send()) assert.match(sent, /用你自己的口吻，繁體中文（台灣用語），/);
  set({ taiwanPhrasing: false });
  const off = await send(); set({ taiwanPhrasing: true });
  assert.equal(off.length, 2);
  for (const sent of off) { assert.match(sent, /用你自己的口吻，繁體中文，/); assert.doesNotMatch(sent, /台灣用語|兒化音/); }
});
