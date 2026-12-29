// 脆補修：不知道是誰的舊貼文不算到新帳號身上；長私聊截短時留住結尾
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as t from "../../lib/threads-client";
import { generateThreadsReply } from "../../lib/threads-reply-engine";
import { recentPrivateChat } from "../../lib/app-character-context";
import { loadCrossAppItems } from "../../lib/cross-app-timeline";
import { collectPeekSummaries } from "../../lib/peek-phone";
import { pushChatMessage } from "../../lib/chat-storage";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";

const AUTH = "float_threads_auth_v1", POSTS = "float_threads_posts_v1", OWNER = "float_threads_posts_owner_v1";
const g = globalThis as { fetch: unknown };
const llmFetch = g.fetch;
const post = (text: string) => ({ id: "p", text, timestamp: new Date().toISOString() });
const seen = () => JSON.stringify([t.loadCachedThreadsPosts(), collectPeekSummaries(["threads"]).threads, loadCrossAppItems("c", { enabled: { threads: true }, userName: "小滿" })]);

test("更新前就解除連結、沒寫是誰的貼文：連上後先不給，抓到新的才有；存著的不刪", async () => {
    for (const key of [AUTH, POSTS, OWNER]) kvRemove(key);
    kvSet(POSTS, JSON.stringify([post("上一個人的住址")]));
    g.fetch = async (_u: string, init: { body: string }) => {
        const { action, token } = JSON.parse(init.body);
        return Response.json(action === "profile" ? { profile: { id: token, username: token } } : action === "posts" ? { posts: [post("新帳號的貼文")] } : {});
    };
    for (const name of ["B", "C"]) {
        await t.connectThreads(name);
        assert.doesNotMatch(seen(), /上一個人的住址/);
        assert.match(kvGet(POSTS) ?? "", /上一個人的住址/);
        t.clearThreadsAuth();
    }
    await t.connectThreads("B");
    await t.fetchThreadsPosts();
    assert.match(seen(), /新帳號的貼文/);
    t.clearThreadsAuth();
    await t.connectThreads("B");
    assert.match(seen(), /新帳號的貼文/);
});

test("長私聊截短：開頭和結尾都留，標明中間省略；總長照舊，不留半個表情", async () => {
    g.fetch = llmFetch;
    const { id, sid } = newChar();
    const say = (content: string) => pushChatMessage({ sessionId: sid, role: "user", content } as never);
    say("甲".repeat(156) + "我會去的才怪");
    setModel(() => "早點睡");
    await generateThreadsReply(post("冬天"), id, []);
    assert.ok(calls[0].includes("我會去的才怪"));
    const last = (max: number) => recentPrivateChat(id, { char: "阿澈", user: "小滿" }, 1, max, undefined, true)[0].text.replace(/^[^：]*：/, "");
    assert.match(last(160), /^甲+…（略）…甲+我會去的才怪$/);
    assert.equal(last(160).length, 160);
    assert.equal(recentPrivateChat(id, { char: "阿澈", user: "小滿" }, 1, 160)[0].text, `小滿：${"甲".repeat(156)}我會去的`, "其他 App 照舊");
    say("乙".repeat(160));
    assert.equal(last(160), "乙".repeat(160));
    for (let i = 0; i < 4; i++) {
        say("a".repeat(i) + "😀".repeat(120));
        assert.ok(!/\p{Surrogate}/u.test(last(160)), String(i));
        assert.ok(last(160).length <= 160);
    }
});
