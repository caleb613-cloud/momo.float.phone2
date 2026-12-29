// 脆認帳號用帳號編號：改名不掉資料、同名別人不混、只記名稱的舊資料接得上
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as t from "../../lib/threads-client";
import { loadCrossAppItems } from "../../lib/cross-app-timeline";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";

const AUTH = "float_threads_auth_v1", POSTS = "float_threads_posts_v1", OWNER = "float_threads_posts_owner_v1", REPLIES = "float_threads_replies_v1";
const g = globalThis as { fetch: unknown };
const write = (key: string, value: unknown) => kvSet(key, JSON.stringify(value));
const post = { id: "p", text: "貼文", timestamp: new Date().toISOString() };
const reply = (text: string, more: object = {}) => ({ id: text, postId: "p", characterId: "c", characterName: "阿澈", text, createdAt: Date.now(), ...more });
const calls: string[] = [];
const connect = async (id: string, username: string) => {
    g.fetch = async (_u: string, init: { body: string }) => {
        const { action } = JSON.parse(init.body);
        calls.push(action);
        return Response.json(action === "profile" ? { profile: { id, username } } : { accessToken: null });
    };
    await t.connectThreads(username);
};
const shown = () => loadCrossAppItems("c", { enabled: { threads: true }, userName: "小滿", nowMs: Date.now() }).map(item => item.summary).join("\n");
test.beforeEach(() => { [AUTH, POSTS, OWNER, REPLIES].forEach(key => kvRemove(key)); calls.length = 0; });

test("改名後還是同一個帳號：貼文快取和回覆都在", async () => {
    await connect("1", "oldname");
    write(POSTS, [post]); kvSet(OWNER, "id:1");
    t.addThreadsReply(reply("早安"));
    await connect("1", "newname");
    assert.equal(t.loadCachedThreadsPosts().length, 1);
    assert.match(shown(), /早安/);
});

test("別人拿到同一個名稱：看不到前一個人的貼文和回覆", async () => {
    await connect("1", "samename");
    write(POSTS, [post]); kvSet(OWNER, "id:1");
    t.addThreadsReply(reply("早安"));
    t.clearThreadsAuth();
    await connect("2", "samename");
    assert.deepEqual(t.loadCachedThreadsPosts(), []);
    assert.doesNotMatch(shown(), /早安/);
});

test("只記名稱的舊資料：名稱對得上就補上編號，不重抓、不清掉", async () => {
    write(AUTH, { token: "x", username: "oldname", savedAt: Date.now() });
    write(POSTS, [post]); kvSet(OWNER, "oldname");
    write(REPLIES, [reply("舊回覆", { owner: "oldname" }), reply("別人的", { owner: "other" }), reply("沒記帳號")]);
    await connect("1", "oldname");
    assert.deepEqual(calls, ["profile", "refresh"]);
    assert.equal(kvGet(OWNER), "id:1");
    assert.equal(t.loadCachedThreadsPosts().length, 1);
    assert.deepEqual(t.loadThreadsReplies().map(r => [r.text, r.owner, r.ownerId]), [["舊回覆", "oldname", "1"], ["別人的", "other", undefined], ["沒記帳號", undefined, undefined]]);
    await connect("1", "newname");
    assert.equal(t.loadCachedThreadsPosts().length, 1);
    assert.match(shown(), /舊回覆/);
    assert.match(shown(), /沒記帳號/);
    assert.doesNotMatch(shown(), /別人的/);
});

test("中斷前沒寫是誰的快取，記下的是帳號編號", async () => {
    await connect("1", "samename");
    write(POSTS, [post]);
    t.clearThreadsAuth();
    assert.equal(kvGet(OWNER), "id:1");
});

test("抓貼文：快取記帳號編號", async () => {
    await connect("1", "name");
    g.fetch = async () => Response.json({ posts: [post] });
    await t.fetchThreadsPosts();
    assert.equal(kvGet(OWNER), "id:1");
});
