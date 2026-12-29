// 小紅書：送給模型的內容與收回來的結果（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as e from "../../lib/xiaohongshu-engine";
import * as db from "../../lib/xiaohongshu-storage";
import * as chat from "../../lib/chat-storage";
import { loadWorldBooks, saveWorldBooks, loadBindingConfig, saveBindingConfig } from "../../lib/settings-storage";

const note = (a: Record<string, unknown> = {}) => db.normalizeXiaohongshuNote({ id: "n", title: "茶", body: "喝茶", authorId: "user", authorName: "小滿", source: "user", ...a })!;
const com = (a: Record<string, unknown> = {}) => db.normalizeXiaohongshuComment({ id: "c", noteId: "n", authorName: "小滿", authorType: "user", authorId: "user", text: "嗨", ...a })!;
const settings = () => db.loadXiaohongshuState().settings;
const REPLY = "#角色回覆\n[內容]好\n[評論]好";

test("筆記很長時，要回的那則留言照樣觸發世界書", async () => {
    const { id } = newChar();
    saveWorldBooks([...loadWorldBooks(), { id: "wb", name: "w", createdAt: "", updatedAt: "", entries: [{ uid: 1, key: "琥珀山洞", keysecondary: "", content: "海鳥會敲門", comment: "", constant: false, selective: false, position: 0, order: 100, depth: 4, disable: false, use_regex: false }] }] as never);
    const binding = loadBindingConfig(); binding.globalDefaults = { ...binding.globalDefaults, worldBookIds: ["wb"] }; saveBindingConfig(binding);
    const c = com({ text: "琥珀山洞" }), n = note({ body: "晴".repeat(900), comments: [c] });
    for (const run of [e.generateXiaohongshuCharacterReplyToUserComment, e.generateXiaohongshuCharacterMentionReply]) {
        setModel(() => REPLY);
        await run(id, n, c);
        const preview = await e.previewXiaohongshuPromptPayload(id, "comment", [n]);
        assert.ok(JSON.stringify(preview.messages).includes("海鳥會敲門"));
    }
});

test("預覽跟實際送的一樣帶自己留過的話和被回覆的評論", async () => {
    const { id } = newChar();
    const own = com({ authorType: "character", authorId: id, authorName: "阿澈", text: "在哪兒" });
    const reply = com({ id: "r", replyToCommentId: "c" });
    const n = note({ comments: [own, reply] });
    const reaction = await e.previewXiaohongshuPromptPayload(id, "reaction", [n]);
    assert.match(JSON.stringify(reaction.messages), /你在這篇留過的話/);
    const comment = await e.previewXiaohongshuPromptPayload(id, "comment", [n]);
    assert.match(JSON.stringify(comment.messages), /#被回覆評論/);
});

test("網友不能用角色的名字留言", async () => {
    newChar();
    setModel(() => "#首頁筆記1\n[作者]山\n[正文]你好\n[評論數]5\n[評論1作者]阿澈\n[評論1內容]我去\n[評論2作者]水\n[評論2回覆對象]評論1\n[評論2內容]同去\n[評論3作者]雲\n[評論3內容]好");
    const [fresh] = await e.generateXiaohongshuNpcFeed(settings(), [], "", "小滿");
    assert.deepEqual(fresh.comments.map(item => item.authorName), ["雲"]);
    assert.equal(fresh.commentCount, 3);
});

test("空結構的回覆要提示，只送一次；全是 0 的正常回覆照收", async () => {
    newChar();
    setModel(() => "{}");
    await assert.rejects(() => e.generateXiaohongshuNpcReactionForUserPost(note(), settings()));
    assert.equal(calls.length, 1);
    setModel(() => "#使用者筆記互動\n[點讚]0\n[收藏]0");
    assert.equal((await e.generateXiaohongshuNpcReactionForUserPost(note(), settings())).likeCount, 0);
});

test("私信帶最近那一篇筆記", async () => {
    newChar();
    db.saveXiaohongshuState({ ...db.loadXiaohongshuState(), notes: [note({ body: "舊的燈籠" }), note({ id: "b", body: "新的燈籠" })] });
    setModel(() => "#私信1\n[內容]嗨");
    await e.generateXiaohongshuNpcDmReply({ threadName: "山", userName: "小滿", latestUserText: "後一個呢", settings: settings(), messages: ["n", "b"].map((noteId, i) => ({ direction: "incoming", actorName: "山", type: "dm", text: "燈籠" + i, noteId, createdAt: new Date(1000 * i).toISOString() })) as never });
    assert.ok(calls[0].includes("新的燈籠"));
});

test("等記憶的時候收回的訊息不會送出去", async () => {
    const { id, sid } = newChar();
    const secret = "我住在櫻桃巷三樓";
    const msg = chat.pushChatMessage({ sessionId: sid, role: "user", content: secret } as never);
    let sent = "";
    const real = globalThis.fetch;
    globalThis.fetch = (async (_: unknown, init: { body: string }) => { sent = init.body; return Response.json({ choices: [{ message: { content: REPLY }, finish_reason: "stop" }] }); }) as never;
    try {
        const running = e.generateXiaohongshuCharacterReactionToUserPost(id, note());
        await Promise.resolve();
        chat.retractChatMessage((msg as { id: string }).id);
        await running;
    } finally { globalThis.fetch = real; }
    assert.ok(sent && !sent.includes(secret));
});
