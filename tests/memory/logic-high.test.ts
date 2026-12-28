import test from "node:test";
import assert from "node:assert/strict";
import "./helpers/env";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";
import * as threads from "../../lib/threads-client";
import { loadBlackMarketState, normalizeBlackMarketTheaterTemplate, purchaseBlackMarketTheater, saveBlackMarketState } from "../../lib/black-market-storage";
import { buildOccupancyGrid, loadWidgets, saveWidgets } from "../../lib/widget-storage";
import { planXiaohongshuCommentIds } from "../../lib/xiaohongshu-comment-ids";

const POSTS = "float_threads_posts_v1", OWNER = "float_threads_posts_owner_v1", AUTH = "float_threads_auth_v1";
const shown = () => threads.loadCachedThreadsPosts().map(p => p.id);

/** 假的脆：帳號名稱就是權杖；beforePosts 在貼文回來之前跑 */
async function withThreads(run: () => Promise<void>, beforePosts?: (token: string) => Promise<void>) {
    const original = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: { body: string }) => {
        const { action, token } = JSON.parse(init.body);
        if (action === "posts") await beforePosts?.(token);
        return Response.json(action === "profile" ? { profile: { username: token } } : action === "posts" ? { posts: [{ id: `p-${token}`, text: "貼文" }] } : { accessToken: null });
    }) as never;
    for (const key of [POSTS, OWNER, AUTH]) kvRemove(key);
    try { await run(); } finally { globalThis.fetch = original; }
}

test("脆：換成別的帳號，看不到前一個人的貼文；同一個人重連還在", () => withThreads(async () => {
    await threads.connectThreads("linA");
    await threads.fetchThreadsPosts();
    threads.clearThreadsAuth();
    await threads.connectThreads("linA");
    assert.deepEqual(shown(), ["p-linA"]);
    threads.clearThreadsAuth();
    await threads.connectThreads("zhouB");
    assert.deepEqual(shown(), []);
    // 別的地方直接讀這個鍵，也不能還是前一個人的
    assert.equal(kvGet(POSTS), null);
    await threads.fetchThreadsPosts();
    assert.deepEqual(shown(), ["p-zhouB"]);
}));

test("脆：以前存的快取沒寫是誰的，中斷再換帳號、或直接換權杖，都不會留給下一個人", () => withThreads(async () => {
    for (const unlink of [true, false]) {
        kvRemove(OWNER);
        kvSet(AUTH, JSON.stringify({ token: "linA", username: "linA", savedAt: 1 }));
        kvSet(POSTS, JSON.stringify([{ id: "old" }]));
        assert.deepEqual(shown(), ["old"], "還是同一個人時照常看得到");
        if (unlink) threads.clearThreadsAuth();
        await threads.connectThreads("zhouB");
        assert.deepEqual(shown(), []);
    }
}));

test("脆：前一個帳號比較晚回來的貼文，不蓋掉現在這個帳號的", () => withThreads(async () => {
    await threads.connectThreads("linA");
    const late = await threads.fetchThreadsPosts();
    assert.deepEqual(late.map(p => p.id), ["p-zhouB"], "畫面拿到的也是現在這個人的");
    assert.deepEqual(shown(), ["p-zhouB"]);
}, async token => {
    if (token !== "linA") return;
    threads.clearThreadsAuth();
    await threads.connectThreads("zhouB");
    await threads.fetchThreadsPosts();
}));

test("脆：等的時候中斷連結，不把貼文寫回去", () => withThreads(async () => {
    await threads.connectThreads("linA");
    await threads.fetchThreadsPosts();
    assert.equal(kvGet(POSTS), null);
}, async () => threads.clearThreadsAuth()));

const theater = (id: string) => normalizeBlackMarketTheaterTemplate({ id, title: `檔案${id}`, price: 1, openingHtml: "文字", aiInstruction: "測試" })!;

test("資源庫：第 201 件不擠掉舊的，買過的不會再扣一次點", () => {
    const state = loadBlackMarketState();
    state.wallet.balance = 500;
    state.ownedTheaters = Array.from({ length: 200 }, (_, i) => ({ localId: `l${i}`, remoteTemplateId: `r${i}`, templateSnapshot: theater(`r${i}`), purchasedAt: "2026-12-01T00:00:00.000Z", status: "unused" as const, useCount: 0 }));
    saveBlackMarketState(state);
    assert.equal(purchaseBlackMarketTheater(theater("new")).ok, true);
    assert.equal(loadBlackMarketState().ownedTheaters.length, 201);
    assert.equal(loadBlackMarketState().wallet.balance, 499);
    for (const id of ["r199", "new"]) assert.equal(purchaseBlackMarketTheater(theater(id)).ok, false);
    assert.equal(loadBlackMarketState().wallet.balance, 499);
});

test("資源庫：讀不懂的那件原樣留著，刪掉的不會回來", () => {
    const state = saveBlackMarketState({ ...loadBlackMarketState(), ownedTheaters: loadBlackMarketState().ownedTheaters.slice(0, 2) });
    const key = "ai_phone_black_market_state_v1";
    const odd = { localId: "odd" };
    kvSet(key, JSON.stringify({ ...state, ownedTheaters: [...state.ownedTheaters, odd] }));
    const loaded = loadBlackMarketState();
    assert.equal(loaded.ownedTheaters.length, 2);
    saveBlackMarketState({ ...loaded, ownedTheaters: loaded.ownedTheaters.slice(1) });
    saveBlackMarketState(loadBlackMarketState());
    const raw = JSON.parse(kvGet(key)!).ownedTheaters;
    assert.equal(loadBlackMarketState().ownedTheaters.length, 1);
    assert.deepEqual(raw.slice(1), [odd]);
});

test("桌面：尺寸不認得、位置是小數的舊小工具不拖垮整頁，原樣留著", () => {
    const good = { id: "ok", type: "clock", size: "2x2", page: 1, row: 1, col: 1 };
    const odd = [{ ...good, id: "bad", size: "bad" }, { ...good, id: "proto", size: "toString" }, { ...good, id: "half", row: 1.5 }];
    kvSet("ai_phone_widgets_v1", JSON.stringify([odd[0], good, odd[1], odd[2]]));
    const widgets = loadWidgets();
    assert.deepEqual(widgets.map(w => w.id), ["ok"]);
    assert.equal(buildOccupancyGrid([], widgets, 1)[0][0], "widget:ok");
    saveWidgets([{ ...widgets[0], row: 3 }]);
    saveWidgets(loadWidgets());
    assert.deepEqual(JSON.parse(kvGet("ai_phone_widgets_v1")!), [{ ...good, row: 3 }, ...odd]);
});

test("小紅書：很大的舊評論編號不會讓配號停不下來，正常的照舊往後接", () => {
    const huge = `n_comment_${2 ** 53}`, edge = `n_comment_${Number.MAX_SAFE_INTEGER}`;
    assert.deepEqual(planXiaohongshuCommentIds("n", [huge, edge, "n_comment_7"], [{}, {}]).map(p => p.id), ["n_comment_8", "n_comment_9"]);
    assert.deepEqual(planXiaohongshuCommentIds("n", [], [{}]).map(p => p.id), ["n_comment_1"]);
});
