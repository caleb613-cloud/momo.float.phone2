// 脆查錯：帳號歸屬、晚回的請求、清單與回覆清理、送給模型前的整理（假 API、假模型）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as t from "../../lib/threads-client";
import { cleanReply, generateThreadsReply } from "../../lib/threads-reply-engine";
import { POST } from "../../app/api/threads/route";
import { loadCrossAppItems } from "../../lib/cross-app-timeline";
import { collectPeekSummaries } from "../../lib/peek-phone";
import { pushChatMessage } from "../../lib/chat-storage";
import { loadBindingConfig, loadWorldBooks, saveBindingConfig, saveWorldBooks } from "../../lib/settings-storage";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";

const AUTH = "float_threads_auth_v1", POSTS = "float_threads_posts_v1", OWNER = "float_threads_posts_owner_v1", REPLIES = "float_threads_replies_v1";
const g = globalThis as { fetch: unknown };
const llmFetch = g.fetch;
const write = (key: string, value: unknown) => kvSet(key, JSON.stringify(value));
const reset = () => [AUTH, POSTS, OWNER, REPLIES].forEach(key => kvRemove(key));
const auth = (name: string, savedAt = Date.now()) => write(AUTH, { token: name, username: name, savedAt });
const post = (id = "p", text = "貼文") => ({ id, text, timestamp: new Date().toISOString() });
const reply = (text = "好", extra: Partial<t.ThreadsReply> = {}): t.ThreadsReply => ({ id: "r", postId: "p", characterId: "c", characterName: "阿澈", text, createdAt: Date.now(), ...extra });
type Body = { action: string; token: string };
const proxy = (fn: (body: Body) => unknown) => { g.fetch = async (_u: string, init: { body: string }) => Response.json(await fn(JSON.parse(init.body))); };
const route = (upstream: unknown, action: string, status = 200) => {
    g.fetch = async () => Response.json(upstream, { status });
    return POST(new Request("http://local.test/api/threads", { method: "POST", body: JSON.stringify({ action, token: "x" }) }));
};
const gate = () => { let open!: (v: unknown) => void; const wait = new Promise(r => { open = r; }); return { wait, open }; };
const cross = () => loadCrossAppItems("c", { enabled: { threads: true }, userName: "小滿", nowMs: Date.now() });
/** 沒有落單的半個字元 */
const wellFormed = (text: string) => !/\p{Surrogate}/u.test(text);

test("代理：格式不對要回失敗，不回空清單或空帳號", async () => {
    for (const bad of [{}, { data: {} }]) assert.equal((await route(bad, "posts")).status, 502);
    assert.equal((await route({ data: [] }, "posts")).status, 200);
    for (const bad of [{}, { id: "1" }, { username: " " }]) assert.equal((await route(bad, "profile")).status, 502);
    assert.equal((await route({ error: { message: "x" } }, "posts", 401)).status, 401);
    assert.equal((await route({ access_token: "  " }, "refresh")).status, 502);
});

test("快取和回覆分帳號；沒記帳號的舊資料照樣看得到", () => {
    reset();
    write(POSTS, [post()]); write(REPLIES, [reply("舊回覆")]); auth("B");
    assert.equal(t.loadCachedThreadsPosts().length, 1);
    assert.equal(cross().length, 2);
    kvSet(OWNER, "A");
    assert.deepEqual(t.loadCachedThreadsPosts(), []);
    assert.equal(collectPeekSummaries(["threads"]).threads, undefined);
    write(REPLIES, [reply("給甲的", { owner: "A" })]);
    assert.deepEqual(cross(), []);
    auth("A");
    assert.equal(cross().length, 2);
});

test("晚回的請求：舊清單不蓋新的、中斷後不再送也不交出", async () => {
    reset(); auth("A");
    const slow = gate(); let n = 0;
    proxy(() => ++n === 1 ? slow.wait : { posts: [post("new")] });
    const first = t.fetchThreadsPosts();
    await t.fetchThreadsPosts();
    slow.open({ posts: [post("old")] });
    assert.equal((await first)[0].id, "new");
    assert.equal(t.loadCachedThreadsPosts()[0].id, "new");

    auth("A", Date.now() - 8 * 86400000);
    const seen: string[] = [];
    proxy(({ action }) => { seen.push(action); t.clearThreadsAuth(); return { accessToken: "n" }; });
    assert.deepEqual(await t.fetchThreadsPosts(), []);
    assert.deepEqual(seen, ["refresh"]);

    auth("A");
    proxy(() => { t.clearThreadsAuth(); return { posts: [post()] }; });
    assert.deepEqual(await t.fetchThreadsPosts(), []);

    auth("A");
    proxy(() => ({ posts: [{ text: "沒編號" }] }));
    await assert.rejects(t.fetchThreadsPosts());
});

test("連結：中斷或後來的連結優先", async () => {
    reset();
    proxy(({ action }) => { if (action === "profile") return { profile: { username: "A" } }; t.clearThreadsAuth(); return { accessToken: "n" }; });
    await assert.rejects(t.connectThreads("A"));
    const slow = gate();
    proxy(({ action, token }) => action !== "profile" ? { accessToken: null } : token === "A" ? slow.wait : { profile: { username: "B" } });
    const first = t.connectThreads("A");
    await t.connectThreads("B");
    slow.open({ profile: { username: "A" } });
    await assert.rejects(first);
    assert.equal(t.loadThreadsAuth()?.username, "B");
});

test("編號與回覆清理", () => {
    reset();
    assert.deepEqual(t.normalizeThreadsPosts([{ id: 0 }, { id: "0" }, { id: " " }, { id: " p " }, { id: 2 ** 60 }]).map(p => p.id), ["0", "p"]);
    write(REPLIES, [null, {}, reply()]);
    assert.equal(t.loadThreadsReplies().length, 1);
    t.addThreadsReply(reply()); t.addThreadsReply(reply(" \n", { id: "blank" }));
    assert.equal(t.loadThreadsReplies().length, 1);
    for (let i = 0; i < 19; i++) t.addThreadsReply(reply(String(i), { id: String(i) }));
    assert.equal(t.addThreadsReply(reply("新的", { id: "0" })).length, 20);
    let events = 0;
    const onChange = () => { events += 1; };
    window.addEventListener(t.THREADS_REPLIES_CHANGED_EVENT, onChange);
    t.deleteThreadsReply("1");
    window.removeEventListener(t.THREADS_REPLIES_CHANGED_EVENT, onChange);
    assert.equal(events, 1);
});

test("重複判斷：數字、表情、算式不同就不算同一句", () => {
    for (const [a, b] of [["-5 度", "5 度"], ["1.5 公里", "15 公里"], ["我支持👍", "我支持👎"], ["3+4", "3×4"], ["1:30", "130"], ["50%", "50"]])
        assert.equal(t.isRepeatedReply([reply(a)], reply(b)), false, `${a} / ${b}`);
    for (const [a, b] of [["好呀。", " 好呀！"], ["好呀～", "好呀"], ["走吧...", "走吧"]])
        assert.equal(t.isRepeatedReply([reply(a)], reply(b)), true, `${a} / ${b}`);
});

test("時間軸和查手機摘要不留半個表情", () => {
    reset(); auth("A");
    write(POSTS, [post("p", "甲".repeat(78 - "小滿在脆發文：「".length) + "😂")]);
    assert.ok(wellFormed(cross()[0].summary));
});

test("模型回覆整理：只拿掉包住整段的引號和署名", () => {
    for (const [raw, want] of [["「去嗎？」我會說「好」", "「去嗎？」我會說「好」"], ["「嗨”", "「嗨”"], ["「阿澈：早安」", "早安"], ["阿澈 ：早安", "早安"], ["「他說「好」了」", "他說「好」了"], ["阿澈：「早安」", "早安"]])
        assert.equal(cleanReply(raw, "阿澈"), want, raw);
    assert.ok(wellFormed(cleanReply("字".repeat(279) + "😀", "阿澈")));
});

test("請角色回覆：刪掉的不送、掃描只看最近幾則、不留半個表情、記下帳號", async () => {
    reset(); auth("A");
    g.fetch = llmFetch;
    const { id, sid } = newChar();
    saveWorldBooks([{ ...(loadWorldBooks()[0] ?? {}), id: "wb", name: "w", enabled: true, entries: [{ uid: 1, key: "琥珀山洞", keySecondary: "", content: "海鳥會敲門", constant: false, disable: false, scanDepth: 1, insertion_order: 1, use_regex: false, scenes: ["other_apps"] }] } as never]);
    const b = loadBindingConfig(); b.globalDefaults = { ...b.globalDefaults, worldBookIds: ["wb"] }; saveBindingConfig(b);
    setModel(() => "早點睡");
    await generateThreadsReply(post("p", "琥珀山洞"), id, []);
    assert.ok(calls[0].includes("海鳥會敲門"));
    for (const content of ["琥珀山洞", "甲".repeat(159) + "😀"]) pushChatMessage({ sessionId: sid, role: "user", content } as never);
    const gone = reply("以前的住址", { id: "gone" });
    t.addThreadsReply(gone);
    setModel(() => "早點睡");
    const pending = generateThreadsReply(post("p", "冬天"), id, t.loadThreadsReplies());
    t.deleteThreadsReply("gone");
    const made = await pending;
    assert.ok(!calls[0].includes("以前的住址"));
    assert.ok(!calls[0].includes("海鳥會敲門"));
    assert.ok(wellFormed(calls[0]));
    assert.equal(made.owner, "A");
    for (const bad of ["{}", "\u200b"]) {
        setModel(() => bad);
        await assert.rejects(generateThreadsReply(post(), id, []));
    }
    assert.ok(kvGet(AUTH));
});
