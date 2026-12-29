// 小手機聊完接回劇情的逐字稿：「聊天接進劇情」關著不送；聊天室收回、刪掉、改過的那句不送；存著的不動
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as chat from "../../lib/chat-storage";
import { chatDb } from "../../lib/chat-db";
import { generateStoryCompletion, previewStoryPromptPayload } from "../../lib/story-engine";
import * as story from "../../lib/story-storage";

let sent = "";
const real = globalThis.fetch;
(globalThis as { fetch: unknown }).fetch = async (url: string, init: { body: string }) => { sent = init.body; return real(url, init as never); };
const HEAD = "【線上聊天 · 12/28 16:00】";
const ON = { floatingPhoneInContext: true };

/** 小手機聊一輪；source：有沒有記是哪幾則（舊的沒有） */
function scene(source: boolean, replies = ["帶傘", "門口的\n藍色那把", "好"]) {
    const { id, sid } = newChar({ name: "阿澈" });
    const asked = chat.pushChatMessage({ sessionId: sid, role: "user", content: "明天看海", origin: "story_floating_phone", createdAt: "2026-12-28T08:00:00.000Z" });
    const said = replies.map((content, i) => chat.pushChatMessage({ sessionId: sid, role: "assistant", content, origin: "story_floating_phone", senderCharacterId: id, senderName: "阿澈", createdAt: `2026-12-28T08:00:0${i + 1}.000Z` }));
    const all = [asked, ...said], lines = all.map((m, i) => ({ id: m.id, content: m.content, text: `${i ? "阿澈" : "小滿"}：${m.content}` }));
    const at = (minute: number) => `2026-12-28T08:0${minute}:00.000Z`;
    const rows: story.StoryMessage[] = [
        { id: "u1", sessionId: "st", role: "user", rawContent: "我把窗戶關上", createdAt: at(0) },
        { id: "a1", sessionId: "st", role: "assistant", rawContent: "<content>他看著雨。</content>", createdAt: at(0) },
        { id: "p1", sessionId: "st", role: "system", rawContent: [HEAD, ...lines.map(line => line.text)].join("\n"), createdAt: at(1), ...(source ? { phone: { sessionId: sid, lines } } : {}) },
        { id: "u2", sessionId: "st", role: "user", rawContent: "走吧", createdAt: at(2) },
    ];
    const send = async (settings: object | undefined, over: object = {}) => {
        setModel(() => "<content>好</content>");
        const before = JSON.stringify([rows, chat.loadChatMessages(sid)]);
        await generateStoryCompletion(id, rows, { settings, storyMemory: { independent: true }, ...over } as never);
        assert.equal(JSON.stringify([rows, chat.loadChatMessages(sid)]), before, "存著的不動");
        return sent;
    };
    return { id, sid, asked, said, rows, send };
}
const phonePart = (body: string) => { const text = (JSON.parse(body).messages as { content: string }[]).map(m => m.content).join("\n"); const at = text.indexOf(HEAD); return at < 0 ? null : text.slice(at + HEAD.length + 1).split(/\n\n|\n\(2026/)[0]; };

test("自己關掉：每一段逐字稿都不送，她和他寫的劇情照送；打開、沒碰過開關的照常帶", async () => {
    for (const source of [true, false]) for (const extra of [{}, { world: {}, script: undefined }]) {
        const s = scene(source);
        {
            const body = await s.send({ floatingPhoneInContext: false }, extra);
            assert.doesNotMatch(body, /線上聊天 ·|明天看海|藍色那把/); assert.match(body, /窗戶關上/); assert.match(body, /他看著雨/); assert.match(body, /走吧/);
        }
        for (const on of [ON, undefined, {}]) assert.equal(phonePart(await s.send(on, extra)), "小滿：明天看海\n阿澈：帶傘\n阿澈：門口的\n藍色那把\n阿澈：好");
    }
});

test("收回：只拿掉那一句，其他句留著；新舊兩種逐字稿一樣", async () => {
    for (const source of [true, false]) {
        const s = scene(source);
        chat.retractChatMessage(s.said[1].id);
        assert.equal(phonePart(await s.send(ON)), "小滿：明天看海\n阿澈：帶傘\n阿澈：好");
        chat.retractChatMessage(s.asked.id);
        assert.equal(phonePart(await s.send(ON)), "阿澈：帶傘\n阿澈：好");
        for (const m of s.said) chat.retractChatMessage(m.id);
        assert.equal(phonePart(await s.send(ON)), null, "一句都不剩，標題也不送");
    }
});

test("同一句說過兩次，只收回後面那次：前面那次照送", async () => {
    for (const source of [true, false]) {
        const s = scene(source, ["好", "帶傘", "好"]);
        chat.retractChatMessage(s.said[2].id);
        assert.equal(phonePart(await s.send(ON)), "小滿：明天看海\n阿澈：好\n阿澈：帶傘");
    }
    // 舊的：別的時候收回過一樣的字，不算這段的
    const s = scene(false);
    const later = chat.pushChatMessage({ sessionId: s.sid, role: "assistant", content: "帶傘", origin: "story_floating_phone", senderName: "阿澈", createdAt: "2026-12-29T08:00:00.000Z" });
    chat.retractChatMessage(later.id);
    assert.match(phonePart(await s.send(ON))!, /帶傘/);
});

test("刪掉、改過：記得是哪一則的拿掉那句；以前存的對不上就留著", async t => {
    for (const table of ["sessions", "contacts", "messages"] as const) t.mock.method(chatDb[table], "toArray", async () => []);
    await chat.hydrateChatStorage(); assert.ok(chat.isChatStorageHydrated());
    const s = scene(true);
    chat.deleteChatMessage(s.said[0].id); chat.editChatMessage(s.asked.id, "後天看海");
    assert.equal(phonePart(await s.send(ON)), "阿澈：門口的\n藍色那把\n阿澈：好");
    const old = scene(false);
    chat.deleteChatMessage(old.said[0].id); chat.editChatMessage(old.asked.id, "後天看海");
    assert.match(phonePart(await old.send(ON))!, /^小滿：明天看海\n阿澈：帶傘/);
});

test("她自己改過那段逐字稿：改的字照送，收回的原句還是拿掉", async () => {
    const s = scene(true);
    s.rows[2] = { ...s.rows[2], rawContent: s.rows[2].rawContent.replace("帶傘", "帶兩把傘") };
    chat.retractChatMessage(s.said[2].id);
    assert.equal(phonePart(await s.send(ON)), "小滿：明天看海\n阿澈：帶兩把傘\n阿澈：門口的\n藍色那把");
});

test("看提示詞的預覽跟送出的一樣", async () => {
    const s = scene(true), session = story.createOrGetStorySession(s.id), rows = s.rows.map(row => ({ ...row, sessionId: session.id }));
    const look = async () => JSON.stringify((await previewStoryPromptPayload(s.id, rows)).messages);
    story.updateStorySession(session.id, { independentStory: true, settings: ON as never }); assert.match(await look(), /明天看海/);
    story.updateStorySession(session.id, { settings: { floatingPhoneInContext: false } as never }); assert.doesNotMatch(await look(), /明天看海/);
});
