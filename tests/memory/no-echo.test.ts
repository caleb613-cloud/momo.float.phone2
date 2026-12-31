// 不拿她剛說的話重講一遍當開頭：私聊、主動、通話、群聊都有；改過聊天格式、存著舊預設的人也收得到
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_PRESET_VERSION, createBuiltinPreset } from "../../lib/builtin-preset";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import * as chat from "../../lib/chat-storage";
import { generateGroupRawCompletion } from "../../lib/group-chat-engine";
import { savePresets } from "../../lib/settings-storage";
import { CALL_TALK_RULES, CALL_TURN_LINES, CHAT_TALK_RULES, CHAT_TURN_LINES, LONG_TURN_LINES } from "../../lib/writing-habits";

/** 私聊、打字群聊只講一次，在最新訊息旁邊 */
const PRIVATE = /禁止照抄對方的話、把對方說過做過的事換句話重講、原句加個問號丟回去（帶新內容的反問、調侃、看法可以/g;
const FULL = /禁止照抄對方剛說的話，禁止把對方剛說的話、剛做的事只換句話重講一遍，也禁止把原句加個問號丟回去；[^\n]*帶新內容的反問、調侃和自己的看法可以/, SHORT = /照抄或換句話重講對方剛說剛做的、原句加問號丟回去（帶新內容的反問、調侃、看法可以/;
const textOf = (messages: ReadonlyArray<{ content: unknown }>) => messages.map(m => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n");

test("答過、聊完的事不隔幾輪又拿出來問；不每輪先評論她這句話；她再提起可以接", () => {
    for (const rules of [CHAT_TALK_RULES, CALL_TALK_RULES]) { assert.match(rules, /禁止把對方已經回答過、聊完的事，隔幾輪又拿出來問、猜或調侃[\s\S]*對方自己再提起才接/); assert.match(rules, /禁止每輪都先評論對方這句話本身才回應，偶爾才可以/); }
    for (const lines of [CHAT_TURN_LINES, CALL_TURN_LINES]) assert.match(lines[2], /每輪都先評論對方這句話本身[\s\S]*把對方答過或聊完的事又拿出來問或猜（對方再提起才接）/);
});

test("完整一份和每輪最後都有，寫明例外；長文那份不動", () => {
    for (const rules of [CHAT_TALK_RULES, CALL_TALK_RULES]) { assert.match(rules, FULL); assert.match(rules, /沒聽懂要確認、引用回覆時除外/); assert.match(rules, /角色固定的口頭禪除外/); }
    for (const lines of [CHAT_TURN_LINES, CALL_TURN_LINES]) { assert.match(lines[2], SHORT); assert.match(lines[2], /沿用自己上一輪的說法/); assert.match(lines[2], /角色固定的口頭禪除外；角色卡、世界書/); assert.match(lines[0], /先回應那件事，不用複述/); }
    assert.doesNotMatch(LONG_TURN_LINES.join(), SHORT);
});

test("改過聊天格式、存著舊版預設：私聊、追發、通話、群聊都收得到，不多打 API", async () => {
    const old = createBuiltinPreset();
    savePresets([{ ...old, builtInVersion: BUILTIN_PRESET_VERSION, prompts: old.prompts.map(p => p.marker ? p : { ...p, content: "我自己改過的格式" }) } as never]);
    const { id, sid } = newChar({ name: "阿澈" }), session = chat.loadChatSessions().find(item => item.id === sid)!;
    const talk = ["在嗎", "在", "吃了沒"].map((content, i) => ({ id: `m${i}`, sessionId: sid, role: i % 2 ? "assistant" : "user", content, status: "sent", createdAt: new Date(Date.now() - (9 - i) * 60_000).toISOString() }));
    for (const options of [{ appTags: ["chat", "text"] }, { appTags: ["chat", "text", "followup"], followUpCount: 1 }, { appTags: ["chat", "voice"] }]) {
        const text = textOf((await buildChatPromptMessages(session, talk as never, { noLiveLocation: true, ...options } as never)).llmMessages);
        if (options.appTags[1] === "voice") { assert.match(text, FULL); assert.match(text, SHORT); } else assert.equal(text.match(PRIVATE)?.length, 1);
    }
    const gid = chat.createGroupSession("港口群", [id]).id, group = chat.loadChatSessions().find(item => item.id === gid)!;
    let sent = "", count = 0; const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => { count += 1; sent ||= textOf(JSON.parse(init.body).messages); return real(url, init as never); }) as never;
    try { setModel(() => "[阿澈]: 好"); await generateGroupRawCompletion(group, talk.map(m => ({ ...m, sessionId: gid })) as never, { appTags: ["group_chat", "text"] } as never); } finally { globalThis.fetch = real; }
    assert.equal(sent.match(PRIVATE)?.length, 1); assert.doesNotMatch(sent, FULL); assert.doesNotMatch(sent, SHORT); assert.equal(count, 1); void calls;
});
