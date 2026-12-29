// LINE 中繼：手機帶來的 token 要對得上這個部署的 Bot（假的 LINE 和 Supabase）
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { GET, POST } from "../../app/api/line/route";
import { resetLineRelayAuthCache } from "../../lib/server/line-relay-auth";

const MINE = "U" + "a".repeat(32), OTHER = "U" + "b".repeat(32), OWNER = "U" + "c".repeat(32);
const tokens: Record<string, string> = { mine: MINE, other: OTHER };
let rows: Record<string, Record<string, unknown>> = {}, inbox: Record<string, unknown>[] = [], hits: string[] = [], lineDown = false, probeSecret = "";
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

const webhook = (secret: string, body: unknown) => {
    const raw = JSON.stringify(body);
    return POST(new Request("http://x/api/line", { method: "POST", body: raw, headers: { "x-line-signature": createHmac("sha256", secret).update(raw).digest("base64") } }));
};

globalThis.fetch = (async (input: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
    const url = String(input), token = (init.headers?.Authorization || "").replace("Bearer ", "");
    if (url.startsWith("https://api.line.me")) {
        if (lineDown) throw new TypeError("fetch failed");
        hits.push(url.replace("https://api.line.me/v2/bot/", ""));
        if (url.endsWith("/bot/info")) return tokens[token] ? json({ userId: tokens[token] }) : json({}, 401);
        if (url.endsWith("/webhook/test")) { const res = await webhook(probeSecret, { destination: tokens[token], events: [] }); return json({ success: res.ok }); }
        return json({});
    }
    if (url.includes("line_bot_config")) {
        if (init.method === "POST") { const row = JSON.parse(init.body!); if (!(rows[row.id] && /ignore/.test(init.headers?.Prefer || ""))) rows[row.id] = { ...rows[row.id], ...row }; return json([]); }
        const id = /id=eq\.(\w+)/.exec(url)![1];
        if (init.method === "PATCH") { rows[id] = { ...rows[id], ...JSON.parse(init.body!) }; return json([rows[id]]); }
        return json(rows[id] ? [rows[id]] : []);
    }
    if (url.includes("line_inbox")) { if (init.method === "PATCH") inbox.forEach(r => Object.assign(r, JSON.parse(init.body!))); return json(init.method ? [] : inbox); }
    throw new Error(url);
}) as never;

const reset = (envToken = "") => {
    Object.assign(process.env, { LINE_CHANNEL_SECRET: "secret", LINE_CHANNEL_ACCESS_TOKEN: envToken, SUPABASE_URL: "https://db.fake", SUPABASE_SERVICE_ROLE_KEY: "k" });
    rows = { default: { id: "default", owner_user_id: OWNER, whitelist: [] } };
    inbox = [{ id: "e1", user_id: OWNER, message_text: "在嗎", status: "pending", payload: {} }];
    hits = []; lineDown = false; probeSecret = "";
    resetLineRelayAuthCache();
};
const get = async (action: string, token?: string) => { const res = await GET(new Request(`http://x/api/line?action=${action}&id=1${token === undefined ? "" : `&token=${token}`}`)); return { status: res.status, ...(await res.json() as { error?: string; message?: string; items?: unknown[] }) }; };
const post = async (body: Record<string, unknown>) => { const res = await POST(new Request("http://x/api/line", { method: "POST", body: JSON.stringify(body) })); return { status: res.status, ...(await res.json() as { error?: string; items?: unknown[] }) }; };
const all = async (token?: string) => [
    await get("poll", token), await get("config", token), await get("content", token),
    ...await Promise.all(["ack", "save-config", "reset-owner", "send"].map(action => post({ action, id: "e1", messages: [{ type: "text", text: "a" }], mode: "push", to: OWNER, whitelist: [OTHER], ...(token === undefined ? {} : { token }) }))),
];

test("有放環境 token：沒帶、空白、帶錯都拒絕，資料不動；帶對照常", async () => {
    reset("mine");
    for (const token of [undefined, "", "%20", "other", "nope"]) for (const res of await all(token)) { assert.equal(res.status, 401); assert.equal(res.items, undefined); }
    assert.deepEqual([rows.default.owner_user_id, rows.default.whitelist, inbox[0].status, hits], [OWNER, [], "pending", []]);
    const poll = await get("poll", "mine");
    assert.equal(poll.status, 200); assert.equal(poll.items?.length, 1);
    assert.equal((await post({ action: "send", mode: "push", to: OWNER, messages: [{ type: "text", text: "在" }], token: "mine" })).status, 200);
});

test("沒放環境 token：自己的 Bot 第一次就能用，不用使用者動手", async () => {
    reset(); probeSecret = "secret";
    assert.equal((await get("poll", "mine")).status, 200);
    assert.equal(rows.bot.owner_user_id, MINE);
    assert.equal(rows.default.owner_user_id, OWNER, "擁有者沒被動到");
    for (let i = 0; i < 5; i++) assert.equal((await get("poll", "mine")).status, 200);
    assert.deepEqual(hits, ["info", "channel/webhook/test"], "認過就不再每 5 秒問 LINE");
    lineDown = true;
    assert.equal((await get("config", "mine")).status, 200);
});

test("沒放環境 token：別的 Bot、無效的、沒帶的都拒絕，也記不進來", async () => {
    reset(); probeSecret = "別的 secret";
    for (const token of [undefined, "nope", "other"]) for (const res of await all(token)) assert.ok(res.status === 401 || res.status === 403, String(res.status));
    assert.equal("bot" in rows, false);
    assert.equal((await get("poll", "other")).error, "line_bot_unknown");
    await webhook("secret", { destination: MINE, events: [] });
    assert.equal((await get("poll", "other")).error, "line_token_mismatch");
    assert.equal((await get("poll", "mine")).status, 200);
    assert.equal((await webhook("別的 secret", { destination: OTHER, events: [] })).status, 401);
    assert.deepEqual([rows.bot.owner_user_id, rows.default.owner_user_id, rows.default.whitelist, inbox[0].status === "done"], [MINE, OWNER, [], false]);
});

test("LINE 問不到就拒絕，不當成通過；訊息照中文說明", async () => {
    reset(); lineDown = true;
    const res = await get("poll", "mine");
    assert.equal(res.status, 503); assert.equal(res.error, "line_verify_unavailable"); assert.match(res.message!, /稍後會再試/);
});

test("LINE 群組和多人聊天室不收、不存，也不會被認成擁有者；一對一照舊", async () => {
    reset("mine"); rows.default.owner_user_id = null;
    const said = (source: object) => webhook("secret", { destination: MINE, events: [{ type: "message", webhookEventId: "e", replyToken: "r", timestamp: 1, source, message: { type: "text", text: "晚安" } }] }).then(res => res.json());
    for (const source of [{ type: "group", groupId: "Cg", userId: OTHER }, { type: "room", roomId: "Rr", userId: OTHER }]) {
        const res = await said(source); assert.deepEqual([res.enqueued, res.ignored, rows.default.owner_user_id], [0, 1, null]);
    }
    assert.equal((await said({ type: "user", userId: OWNER })).ignored, 0);
});
