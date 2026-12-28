// 回覆則數：設定、只多那一行、不限時逐字一樣、多回來的不丟也不重送
import { newChar, setModel, calls } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { buildReplyCountRule, normalizeReplyCount, replyCountOf } from "../../lib/reply-count";
import { findChatSessionById, loadChatAppSettings, loadChatMessages, loadChatSessions, pushChatMessage, saveChatAppSettings, saveChatSessions, type ChatSession } from "../../lib/chat-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { generateGroupChatCompletion } from "../../lib/group-chat-engine";
import { requestBackgroundChatReply } from "../../lib/follow-up-service";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";

const setGlobal = (replyCount: unknown) => saveChatAppSettings({ ...loadChatAppSettings(), replyCount } as never);
const patch = (sid: string, over: Partial<ChatSession>) => saveChatSessions(loadChatSessions().map(item => item.id === sid ? { ...item, ...over } : item));

test("設定：沒存過不限；寫壞的不會壞；單獨改的只管那個聊天；存檔再讀回來一樣", () => {
    const { sid } = newChar();
    setGlobal(undefined);
    assert.deepEqual(replyCountOf(findChatSessionById(sid)), { limited: false, min: 1, max: 6 });
    assert.equal(buildReplyCountRule(sid), "");
    assert.deepEqual(normalizeReplyCount({ limited: "yes", min: 9, max: 2 }), { limited: false, min: 9, max: 9 });
    assert.deepEqual(normalizeReplyCount({ limited: true, min: -4, max: 999 }), { limited: true, min: 1, max: 20 });
    setGlobal({ limited: true, min: 2, max: 5 });
    assert.match(buildReplyCountRule(sid), /2 到 5 則/);
    patch(sid, { replyCount: { limited: false } });
    assert.equal(buildReplyCountRule(sid), "", "全域有限制，這個聊天可以不限");
    patch(sid, { replyCount: { limited: true, min: 1, max: 1 } });
    assert.doesNotMatch(buildReplyCountRule(sid), /1 到|往最少靠/);
    const saved = JSON.parse(JSON.stringify([loadChatAppSettings(), loadChatSessions()]));
    setGlobal(undefined); patch(sid, { replyCount: undefined });
    saveChatAppSettings(saved[0]); saveChatSessions(saved[1]);
    assert.deepEqual([replyCountOf(findChatSessionById(sid)).max, replyCountOf(null).max], [1, 5]);
});

test("提示詞：不限逐字一樣；設了只多一則；線下、通話、沒說是線上聊天的呼叫不帶；一次全部出來也帶", async () => {
    const { sid } = newChar();
    pushChatMessage({ sessionId: sid, role: "user", content: "你在嗎" });
    const now = Date.now();
    const build = async (options: object) => (await buildChatPromptMessages(findChatSessionById(sid)!, loadChatMessages(sid), { now, noLiveLocation: true, ...options } as never)).llmMessages.map(item => ({ role: item.role, content: item.content }));
    const online = { appTags: ["chat", "text"], paceMarks: true };
    setGlobal(undefined);
    const plain = await build(online);
    setGlobal({ limited: false, min: 2, max: 4 });
    assert.deepEqual(await build(online), plain);
    setGlobal({ limited: true, min: 2, max: 4 });
    const limited = await build(online), rule = buildReplyCountRule(sid);
    assert.equal(rule.includes("\n"), false);
    assert.equal(limited.length, plain.length + 1);
    assert.deepEqual(limited.filter(item => item.content !== rule), plain);
    for (const options of [{ appTags: ["chat", "offline"], paceMarks: true }, { appTags: ["chat", "voice"], paceMarks: true }, { appTags: ["chat", "text"] }]) {
        assert.ok(!JSON.stringify(await build(options)).includes("2 到 4 則"), JSON.stringify(options));
    }
    // 跟打字速度無關：模擬開著、一次全部出來都一樣帶
    for (const typingSpeed of [{ simulate: true }, { allAtOnce: true }]) {
        patch(sid, { typingSpeed });
        assert.ok((await build(online)).some(item => item.content === rule), JSON.stringify(typingSpeed));
    }
});

test("超過最多：全部留著、只呼叫一次；群聊寫明各算各的", async () => {
    const { sid, id } = newChar();
    pushChatMessage({ sessionId: sid, role: "user", content: "你在嗎" });
    setGlobal({ limited: true, min: 1, max: 2 });
    setModel(() => "一\n\n二\n\n三\n\n四");
    calls.length = 0;
    assert.deepEqual(await requestBackgroundChatReply(sid), { ok: true });
    assert.deepEqual(loadChatMessages(sid).filter(item => item.role === "assistant").map(item => item.content), ["一", "二", "三", "四"]);
    assert.equal(calls.length, 1);

    const other = `${id}b`, gid = `${id}-group`;
    saveCharacters([...loadCharacters(), { ...createCharacter({ name: "小滿", persona: "店長", avatar: null, tags: [] } as never), id: other } as never]);
    saveChatSessions([...loadChatSessions(), { id: gid, contactId: gid, isGroup: true, groupName: "晚餐", participantIds: [id, other], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
    pushChatMessage({ sessionId: gid, role: "user", content: "吃什麼" });
    let prompt = "";
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => { prompt = init.body; return realFetch(url, init); }) as never;
    setModel(() => "[阿澈]: 火鍋\n\n[小滿]: 我都可以");
    try { await generateGroupChatCompletion(findChatSessionById(gid)!, loadChatMessages(gid), undefined, { paceMarks: true, skipMemorySummarization: true }); }
    finally { globalThis.fetch = realFetch; setGlobal(undefined); }
    assert.ok(prompt.includes(buildReplyCountRule(gid, true) || "每位開口的成員各自傳 1 到 2 則"));
});

test("跟模擬打字無關：開著、關著、一次全部出來，設了就帶；關著時不會多帶節奏那段", async () => {
    const { sid } = newChar();
    pushChatMessage({ sessionId: sid, role: "user", content: "你在嗎" });
    const build = async () => (await buildChatPromptMessages(findChatSessionById(sid)!, loadChatMessages(sid), { now: Date.now(), noLiveLocation: true, appTags: ["chat", "text"], paceMarks: true } as never)).llmMessages.map(item => String(item.content)).join("\n");
    setGlobal({ limited: true, min: 1, max: 6 });
    for (const typingSpeed of [undefined, { simulate: true }, { allAtOnce: true }]) {
        patch(sid, { typingSpeed });
        const text = await build();
        assert.equal(text.split("這次回覆一共傳 1 到 6 則訊息").length, 2);
        assert.equal(/### 傳訊息的節奏/.test(text), typingSpeed?.simulate === true);
    }
    setGlobal(undefined);
});
