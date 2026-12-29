// 遊戲大廳與聯機房間：讀不懂的回覆不能當成功、資料庫的數字不被舊畫面蓋掉、斷線要說
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as hall from "../../lib/game-hall-client";
import { clipText } from "../../lib/clip-text";
import { gameSlotId } from "../../lib/game-slot-id";
import { GAME_SINGLE_FILE_EXAMPLE_HTML } from "../../lib/game-creator-guide";

function unit(path: string, imports: Record<string, unknown>, globals: Record<string, unknown>): any {
    const js = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const out = {};
    Function("exports", "require", ...Object.keys(globals), js)(out, (id: string) => imports[id] ?? {}, ...Object.values(globals));
    return out;
}
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const down = () => new Response("斷線", { status: 503 });

// ── 大廳客戶端 ──

const input = { id: "a", authorId: "me", gameId: "a", userId: "me", favorited: true, commentId: "c" };
const game = { id: "a", title: "測試" };

test("大廳回 200 但讀不懂或缺欄位時丟錯；正常的零筆照舊", async () => {
    const calls = [
        () => hall.fetchGameHallTemplates(), () => hall.fetchInstalledGameHallTemplates(), () => hall.fetchGameHallTemplate("a"),
        () => hall.publishGameTemplate(game as never), () => hall.updateGameTemplate(game as never), () => hall.deleteGameTemplate(input),
        () => hall.toggleGameLike(input), () => hall.setGameFavorite(input), () => hall.fetchGameComments("a"),
        () => hall.postGameComment(input as never), () => hall.deleteGameComment(input),
        () => hall.uploadGameHallAsset({ file: new Blob(["x"]), filename: "a.png", kind: "cover" }),
    ];
    for (const reply of [() => new Response("<html>請先登入網路</html>"), () => Response.json({ ok: true })]) {
        globalThis.fetch = async () => reply();
        for (const call of calls) await assert.rejects(call(), /讀不懂/);
    }
    globalThis.fetch = async () => Response.json({ ok: true, games: [], comments: [], likedIds: [], favoriteIds: [] });
    assert.deepEqual(await hall.fetchGameHallTemplates(), []);
    assert.deepEqual(await hall.fetchInstalledGameHallTemplates(), []);
    assert.deepEqual(await hall.fetchGameComments("a"), []);
});

test("讚和收藏狀態查不到時不改清單；查得到照舊", async () => {
    let stateUp = false;
    globalThis.fetch = async url => String(url).endsWith("state")
        ? (stateUp ? Response.json({ ok: true, likedIds: [], favoriteIds: ["a"] }) : down())
        : Response.json({ ok: true, games: [{ ...game, likedByMe: true }] });
    assert.equal((await hall.fetchGameHallTemplates())[0].likedByMe, true);
    stateUp = true;
    const [fresh] = await hall.fetchGameHallTemplates();
    assert.equal(fresh.likedByMe, false);
    assert.equal(fresh.favoritedByMe, true);
});

// ── 路由 ──

/** 假資料庫：只認路由用到的查詢；fail 回 true 的那次回 503 */
function database(fail: (table: string, method: string) => boolean = () => false) {
    const db = {
        games: [{ id: "a", title: "測試", picker_html: "選", game_html: "玩", author_id: "me", version: 3, like_count: 7, favorite_count: 2, comment_count: 8, role_slots: [{ id: "甲", label: "甲" }, { id: "乙", label: "乙" }] }] as any[],
        likes: [] as any[],
        favorites: [] as any[],
        comments: [] as any[],
    };
    const writes: any[] = [];
    const fetch = async (url: string, init: any = {}) => {
        const parsed = new URL(url);
        const table = parsed.pathname.split("game_hall_")[1] as keyof typeof db;
        const method = init.method ?? "GET";
        if (fail(table, method)) return down();
        const filters = [...parsed.searchParams].filter(([, value]) => value.startsWith("eq."));
        const rows = db[table].filter(row => filters.every(([key, value]) => String(row[key]) === value.slice(3)));
        if (method === "GET") return Response.json(rows);
        const body = init.body ? JSON.parse(init.body) : undefined;
        if (method === "POST") { db[table].push(body); return Response.json([body]); }
        if (method === "DELETE") { db[table] = db[table].filter(row => !rows.includes(row)); return Response.json([]); }
        writes.push(body);
        rows.forEach(row => Object.assign(row, body));
        return Response.json(rows);
    };
    return { db, writes, fetch };
}

function route(name: string, fetch: unknown, account = "me") {
    return unit(`app/api/game-hall/${name}/route.ts`, {
        "next/server": { NextResponse: Response },
        "@/lib/server/account-auth": { getCurrentAccount: async () => ({ id: account, displayName: "小滿" }) },
        "@/lib/server/supabase-rest": { getSupabaseServerConfig: () => ({}), supabaseRestFetch: async (path: string) => ({ ok: true, data: await (await (fetch as any)(`https://example.invalid/rest/v1/${path}`)).json() }) },
        "@/lib/game-slot-id": { gameSlotId },
        "@/lib/clip-text": { clipText },
    }, { fetch, process: { env: { SUPABASE_URL: "https://example.invalid", SUPABASE_SECRET_KEY: "fixture" } } });
}
const req = (data: unknown) => ({ url: "https://example.invalid/?id=a", json: async () => data });
const slot = (id: string) => ({ id, label: id });
const body = { id: "a", title: "測試", pickerHtml: "選", gameHtml: "玩", roleSlots: [slot("甲"), slot("乙"), slot("role_1")] };

test("中文角色槽編號在發布、詳情、改稿、清單都保留；重複的擋下", async () => {
    const data = database();
    const api = route("games", data.fetch);
    const ids = (value: any) => value.roleSlots.map((item: any) => item.id);
    assert.deepEqual(ids((await (await api.PUT(req(body))).json()).game), ["甲", "乙", "role_1"]);
    assert.deepEqual(ids((await (await api.GET(req(null))).json()).game), ["甲", "乙", "role_1"]);
    assert.deepEqual(ids((await (await api.POST(req({ ...body, id: "b" }))).json()).game), ["甲", "乙", "role_1"]);
    assert.deepEqual(ids((await (await route("list", data.fetch).GET()).json()).games[0]), ["甲", "乙", "role_1"]);
    for (const method of ["POST", "PUT"]) {
        const response = await api[method](req({ ...body, roleSlots: [slot("a b"), slot("a_b")] }));
        assert.equal(response.status, 400);
        assert.match((await response.json()).error, /重複/);
    }
});

test("改稿版本只加一、不蓋掉讚收藏留言數；別處剛改過回衝突", async () => {
    const data = database();
    const response = await route("games", data.fetch).PUT(req({ ...body, version: 4, likeCount: 6, favoriteCount: 1, commentCount: 4 }));
    assert.equal(response.status, 200);
    const [row] = data.db.games;
    assert.deepEqual([row.version, row.like_count, row.favorite_count, row.comment_count], [4, 7, 2, 8]);

    const racing = database();
    const raced = await route("games", async (url: string, init: any = {}) => {
        if (init.method === "PATCH") racing.db.games[0].version = 9;
        return racing.fetch(url, init);
    }).PUT(req(body));
    assert.equal(raced.status, 409);
});

test("兩人同時按讚兩個都算；總數寫不回去仍回成功，不會再按變取消", async () => {
    const data = database();
    data.db.games[0].like_count = 0;
    const toggle = (account: string) => route("games", data.fetch, account).PATCH(req({ id: "a", action: "toggle_like" }));
    await Promise.all([toggle("甲"), toggle("乙")]);
    assert.equal(data.db.games[0].like_count, 2);
    assert.equal(data.writes.some(write => "comment_count" in write || "favorite_count" in write), false);

    const broken = database((table, method) => table === "games" && method === "PATCH");
    const result = await (await route("games", broken.fetch).PATCH(req({ id: "a", action: "toggle_like" }))).json();
    assert.deepEqual([result.ok, result.liked, result.likeCount, broken.db.likes.length], [true, true, 1, 1]);
});

test("收藏的回覆不帶按讚欄位；按讚的回覆照舊帶", async () => {
    const api = route("games", database().fetch);
    assert.equal("likedByMe" in (await (await api.PATCH(req({ id: "a", action: "favorite" }))).json()).game, false);
    assert.equal((await (await api.PATCH(req({ id: "a", action: "toggle_like" }))).json()).game.likedByMe, true);
});

test("留言數重新數；讀不到不寫成一，寫入後失敗不重複留言", async () => {
    const post = (data: ReturnType<typeof database>, content = "好玩") => route("comments", data.fetch).POST(req({ gameId: "a", content }));

    const unreadable = database((table, method) => table === "games" && method === "GET");
    assert.equal((await post(unreadable)).status, 503);
    assert.deepEqual([unreadable.db.games[0].comment_count, unreadable.db.comments.length], [8, 0]);

    const noCount = database((table, method) => table === "comments" && method === "GET");
    assert.equal((await (await post(noCount)).json()).commentCount, 9);

    const noWrite = database((table, method) => table === "games" && method === "PATCH");
    const saved = await (await post(noWrite, "字".repeat(599) + "🦊")).json();
    assert.deepEqual([saved.ok, noWrite.db.comments.length, saved.commentCount], [true, 1, 1]);
    assert.equal(saved.comment.content, "字".repeat(599));
});

test("空圖片不收", async () => {
    const api = route("assets", async () => Response.json({}));
    const form = new FormData();
    form.append("file", new File([], "a.png", { type: "image/png" }));
    assert.equal((await api.POST({ formData: async () => form })).status, 400);
});

// ── 聯機房間 ──

const me = { userId: "me", name: "我", joinedAt: 1 };
const host = { userId: "host", name: "房主", joinedAt: 2 };

function room(options: { track?: unknown; slow?: boolean; result?: string; offline?: boolean; config?: Response } = {}) {
    const handlers: any = {}, closed: string[] = [], states: any[] = [], received: any[] = [], backend: any[] = [], players: any[] = [];
    let present: any[] = [me, host], seq = 0, now = 0, configReads = 0;
    const timers = new Map<number, { due: number; fn: () => void }>();
    const window = { setTimeout: (fn: () => void, ms: number) => { timers.set(++seq, { fn, due: now + ms }); return seq; }, clearTimeout: (id: number) => timers.delete(id) };
    const advance = (ms: number) => {
        const end = now + ms;
        for (;;) {
            const next = [...timers].sort((a, b) => a[1].due - b[1].due)[0];
            if (!next || next[1].due > end) break;
            timers.delete(next[0]);
            now = next[1].due;
            next[1].fn();
        }
        now = end;
    };
    const channel = {
        on(_: unknown, { event }: { event: string }, fn: unknown) { handlers[event] = fn; return this; },
        subscribe(fn: (status: string) => void) { handlers.status = fn; fn("SUBSCRIBED"); },
        async track() { if (!options.slow) handlers.sync(); return options.track ?? "ok"; },
        presenceState: () => ({ peers: present }),
        async send() { if (options.offline) throw new Error("斷線"); return options.result ?? "ok"; },
        unsubscribe() {},
    };
    const fetch = async (url: string, init: any) => {
        if (url.endsWith("config")) {
            if (!configReads++ && options.config) return options.config;
            return Response.json({ configured: true, supabaseUrl: "https://example.invalid", anonKey: "test" });
        }
        const sent = JSON.parse(init.body);
        backend.push(sent);
        if (options.offline) throw new Error("斷線");
        return Response.json({ ok: true, room: { isHost: sent.action === "create", hostUserId: sent.action === "create" ? "me" : "host", id: "r", code: "one", maxPlayers: 2 } });
    };
    const lib = unit("lib/online-room-client.ts", {
        "@supabase/realtime-js": { RealtimeClient: class { channel() { return channel; } disconnect() {} connect() {} } },
        "./account-client": { fetchCurrentAccount: async () => ({ ok: true, account: { id: "me", displayName: "我" } }) },
    }, { fetch, window, Date: { now: () => now } });
    const events = { onMessage: (v: unknown) => received.push(v), onState: (v: unknown) => states.push(v), onClosed: (v: string) => closed.push(v), onPlayers: (v: unknown) => players.push(v) };
    return {
        options, handlers, closed, states, received, backend, players, advance, online: lib.isOnlinePlayAvailable,
        open: (asHost = false) => lib.OnlineRoomConnection[asHost ? "create" : "join"]({ namespace: "game:a", code: "one" }, events),
        sync: (...list: any[]) => { present = list; handlers.sync(); },
    };
}

test("設定一時讀不到不記住；沒設定連線照樣記住", async () => {
    for (const status of [503, 200]) {
        const r = room({ config: new Response("離線", { status }) });
        assert.equal(await r.online(), false);
        assert.equal(await r.online(), true);
    }
    const unset = room({ config: Response.json({ configured: false }) });
    assert.equal(await unset.online(), false);
    assert.equal(await unset.online(), false);
});

test("報到失敗、逾時或沒回應就加入失敗", async () => {
    for (const track of ["error", "timed out"]) await assert.rejects(room({ track }).open());
    const stuck = room({ track: new Promise(() => {}) });
    const pending = assert.rejects(stuck.open(), /超時/);
    await tick();
    stuck.advance(16_000);
    await pending;
});

test("名單晚到才發現滿員就退房；一直沒名單也會結束", async () => {
    for (const late of [[me, host, { ...me, userId: "third" }], null]) {
        const r = room({ slow: true });
        const pending = r.open();
        await tick();
        r.advance(3000);
        await pending;
        if (late) r.sync(...late);
        r.advance(60_000);
        assert.deepEqual(r.closed, [late ? "room_full" : "host_left"]);
    }
    const normal = room({ slow: true });
    const pending = normal.open();
    await tick();
    normal.advance(3000);
    const joined = await pending;
    normal.sync(me, host);
    normal.advance(60_000);
    assert.equal(joined.isClosed, false);
});

test("房主消失 50 秒結束房間，中途回來就不算", async () => {
    const r = room();
    await r.open();
    r.sync(me);
    r.advance(49_000);
    r.sync(me, host);
    r.advance(60_000);
    assert.deepEqual(r.closed, []);
    r.sync(me);
    r.advance(49_000);
    assert.deepEqual(r.closed, []);
    r.advance(1_001);
    assert.deepEqual(r.closed, ["host_left"]);
});

test("通道出錯接不回來才通知；接回來就沒事", async () => {
    const r = room();
    await r.open();
    r.handlers.status("CHANNEL_ERROR");
    r.advance(30_000);
    r.handlers.status("SUBSCRIBED");
    await tick();
    r.advance(120_000);
    assert.deepEqual(r.closed, []);
    r.handlers.status("CHANNEL_ERROR");
    r.advance(60_001);
    assert.deepEqual(r.closed, ["connection_lost"]);
});

test("改名通知名單；取回的名單改了不影響裡面；離開後的舊訊息不理", async () => {
    const r = room();
    const c = await r.open();
    r.sync(me, { ...host, name: "新暱稱" });
    assert.equal(r.players.at(-1).find((p: any) => p.userId === "host").name, "新暱稱");
    c.players()[0].name = "亂改";
    assert.equal(c.players()[0].name, "我");
    r.handlers.msg({ payload: { from: host, payload: "1" } });
    r.handlers.state({ payload: { from: "host", state: { n: 1 } } });
    c.leave();
    r.handlers.msg({ payload: { from: host, payload: "舊" } });
    r.handlers.state({ payload: { from: "host", state: { n: 2 } } });
    assert.deepEqual([r.received.length, r.states.length], [1, 1]);
});

test("傳送失敗要丟錯，狀態退回上次送出的那份", async () => {
    for (const result of ["error", "timed out"]) await assert.rejects((await room({ result }).open()).send("走一步"));
    const r = room();
    const c = await r.open(true);
    const data = { n: 1 };
    await c.setState(data);
    data.n = 5;
    assert.deepEqual(c.state(), { n: 1 });
    r.options.result = "error";
    await assert.rejects(c.setState({ n: 2 }));
    r.options.result = undefined;
    r.options.offline = true;
    await assert.rejects(c.setState({ n: 3 }));
    assert.deepEqual([c.state(), r.states.at(-1)], [{ n: 1 }, { n: 1 }]);
});

test("關房兩邊都失敗要說；房主重複離開只送一次關房", async () => {
    const r = room();
    const c = await r.open(true);
    r.options.offline = true;
    await assert.rejects(c.close(), /只有這台裝置/);
    assert.equal(c.isClosed, true);

    const again = room();
    const d = await again.open(true);
    d.leave();
    d.leave();
    assert.equal(again.backend.filter(item => item.action === "close").length, 1);
});

// ── 製作說明裡的示例遊戲 ──

function example() {
    const made = () => ({ disabled: false, textContent: "", onclick: null as null | (() => unknown), classList: { add() {}, remove() {} } });
    const buttons = ["甲", "乙"].map(name => ({ ...made(), getAttribute: (key: string) => (key === "data-id" ? "id" + name : name) }));
    const elements: Record<string, any> = { log: made(), start: made(), characters: { ...made(), querySelectorAll: () => buttons } };
    const calls = { packs: [] as string[], llm: [] as any[], records: [] as any[], saves: [] as any[] };
    const model = { reply: "歡迎", error: "", wait: Promise.resolve() };
    const AiPhoneGame = {
        setTitleBar: async () => {}, getPlayerProfile: async () => ({ name: "小滿" }),
        listAvailableCharacters: async () => [{ id: "id甲", name: "甲" }, { id: "id乙", name: "乙" }],
        getRoleLightPackage: async (id: string) => { calls.packs.push(id); await model.wait; return { messages: [] }; },
        callLLM: async (o: unknown) => { calls.llm.push(o); if (model.error) throw new Error(model.error); return { content: model.reply }; },
        saveGame: async (o: unknown) => { calls.saves.push(o); }, recordGameEvent: async (o: unknown) => { calls.records.push(o); },
    };
    const script = GAME_SINGLE_FILE_EXAMPLE_HTML.split("<script>")[1].split("</script>")[0];
    Function("document", "AiPhoneGame", script)({ getElementById: (id: string) => elements[id] }, AiPhoneGame);
    return { buttons, elements, calls, model };
}

test("示例遊戲：等回覆時換選角不串人、連按只跑一次", async () => {
    const g = example();
    await tick();
    let release = () => {};
    g.model.wait = new Promise<void>(resolve => { release = resolve; });
    g.buttons[0].onclick!();
    const first = g.elements.start.onclick();
    g.elements.start.onclick();
    g.buttons[1].onclick!();
    assert.equal(g.elements.start.disabled, true);
    release();
    await first;
    assert.deepEqual(g.calls.packs, ["id甲"]);
    assert.equal(g.calls.llm[0].characterId, "id甲");
    assert.deepEqual(g.calls.records[0].characterIds, ["id甲"]);
    assert.match(g.calls.records[0].summary, /甲陪小滿/);
    assert.equal(g.elements.start.disabled, false);
});

test("示例遊戲：模型失敗或空回覆有提示、可重試、不寫記憶", async () => {
    const g = example();
    await tick();
    g.buttons[0].onclick!();
    g.model.error = "斷線";
    await g.elements.start.onclick();
    assert.match(g.elements.log.textContent, /沒有成功：斷線\n/);
    assert.equal(g.elements.start.disabled, false);
    g.model.error = "";
    g.model.reply = "";
    await g.elements.start.onclick();
    assert.match(g.elements.log.textContent, /沒有返回內容/);
    assert.deepEqual([g.calls.records.length, g.calls.saves.length], [0, 0]);
});
