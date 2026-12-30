// 查手機的小紅書、YouTube、抖音、Reddit、Instagram、X、微博、Telegram 頁：晚到的舊資料、手勢、截字、數字。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { mountFile } from "./helpers/mount-file";
import { tick } from "./helpers/mini-mount";
import * as time from "../../lib/chat-time";
import * as bilingual from "../../lib/bilingual-text";
import * as compat from "../../lib/checkphone-text-compat";
import * as instagramParts from "../../components/checkphone/checkphone-instagram-parts";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Options = { cached?: any; next?: any; slow?: boolean; fail?: boolean; win?: Record<string, unknown>; kv?: Map<string, string>; name?: string };

function open(app: string, options: Options = {}) {
    const Name = app === "x" ? "X" : app[0].toUpperCase() + app.slice(1);
    const snap = (payload: any) => payload ? { id: `甲:${app}`, characterId: "甲", appId: app, updatedAt: "2026-01-01T00:00:00Z", payload } : null;
    let stored = snap(options.cached), first = true;
    let release = () => { };
    const late = new Promise<any>(resolve => { const old = stored; release = () => resolve(old); });
    const kv = options.kv ?? new Map<string, string>();
    const host = mountFile(join(__dirname, "..", "..", `components/checkphone/checkphone-${app}-page.tsx`), `CheckPhone${Name}Page`, {
        "@/lib/checkphone-storage": {
            loadPhoneSnapshot: async () => { if (options.slow && first) { first = false; return late; } return stored; },
            savePhoneSnapshot: async (next: any) => { stored = next; },
            clearPhoneSnapshot: async () => { stored = null; },
        },
        "@/lib/checkphone-engine": { [`generateCheckPhone${Name}`]: async () => options.fail ? { payload: null, error: "失敗" } : { payload: options.next ?? options.cached, summary: "" } },
        "@/lib/checkphone-refresh-tracker": {
            useCheckPhoneRefresh: () => [false, () => { }],
            isCheckPhoneRefreshing: () => false, beginCheckPhoneRefresh: () => { }, endCheckPhoneRefresh: () => { }, takeCheckPhoneFailure: () => null, subscribeCheckPhoneRefresh: () => () => { },
        },
        "@/lib/kv-db": { kvGet: (key: string) => kv.get(key) ?? null, kvSet: (key: string, value: string) => { kv.set(key, value); } },
        "@/lib/chat-time": time, "@/lib/bilingual-text": bilingual, "@/lib/checkphone-text-compat": compat,
        "@/components/checkphone/checkphone-bilingual-text": { CheckPhoneBilingualText: "BT", normalizeCheckPhoneText: (v: string) => v },
        "@/components/checkphone/checkphone-instagram-parts": instagramParts,
        "pinyin-pro": { pinyin: () => ["a"] },
        "lucide-react": new Proxy({}, { get: (_, key) => String(key) }),
    }, { requestAnimationFrame: () => 1, cancelAnimationFrame: () => { }, window: options.win ?? {} });
    const view = () => host.render({ character: { id: "甲", name: options.name ?? "小明" }, onBack: () => { } });
    const label = (text: string | RegExp) => view().find(n => typeof n.props["aria-label"] === "string" && (typeof text === "string" ? n.props["aria-label"] === text : text.test(n.props["aria-label"])))?.props;
    const cls = (name: string) => view().find(n => n.props.className === name)?.props;
    return {
        view, label, cls, kv,
        ready: async () => { view(); await tick(); view(); },
        refresh: async () => { await label("重新整理")!.onClick(); view(); },
        release: async () => { release(); await tick(); view(); },
        text: () => JSON.stringify(view().map(n => n.props.children)),
    };
}

const comment = (id: string) => ({ id, authorName: "乙", text: "回覆" });
const person = { name: "🍍甲", handle: "u/jia", username: "jia", bio: "", followingCount: 0, followerCount: 0, followers: 0, likedAndSavedCount: 0, postKarma: 1, commentKarma: 1, cakeDay: "2025-01-01T00:00:00Z" };
const note = (id: string, title: string) => ({ id, title, body: "", tags: [], comments: [], likeCount: 1, saveCount: 1, commentCount: 0, authorName: "🍍乙", videoDescription: "" });
const thread = { id: "t", name: "乙", type: "direct", messages: [{ id: "m", text: "嗨", direction: "incoming", timeLabel: "昨天", authorName: "乙" }] };
const video = (id: string, title: string) => ({ id, title, caption: "", comments: [], playCount: 9, likeCount: 1 });
const chat = (id: string, text: string, direction: string) => ({ id, text, direction, authorName: "乙", createdAt: "2026-01-01T08:00:00Z" });

const payloads: Record<string, any> = {
    xiaohongshu: { profile: person, homeNotes: [], videoNotes: [note("v1", "片一"), note("v2", "片二")], myNotes: [], messageThreads: [thread, { ...thread, id: "t2" }], messageOverview: { likesAndSavesCount: 0, newFollowersCount: 0, commentsAndMentionsCount: 0 } },
    youtube: { profile: { name: "甲" }, watchHistory: [], watchLater: [], likedVideos: [] },
    douyin: { profile: person, works: [video("a", "第一支"), video("b", "第二支")], savedVideos: [], likedVideos: [] },
    reddit: { profile: person, posts: [{ id: "p", communityName: "r/Test", title: "帖", body: "", createdAt: "2026-01-01T00:00:00Z" }], comments: [{ id: "c", communityName: "r/test", body: "言", postTitle: "帖", createdAt: "2026-01-01T00:00:00Z" }] },
    instagram: { profile: person, highlights: [], posts: [{ id: "p", createdAt: "2026-01-01T00:00:00Z", caption: "話", likeCount: 1, shareCount: 0, commentCount: 23, comments: [comment("1"), comment("2")] }] },
    x: { profile: person, posts: [], replies: [], likes: [] },
    weibo: { profile: person, homePosts: [{ id: "a", body: "主文", authorName: "🍍甲", commentCount: 12, repostCount: 0, likeCount: 0, comments: [] }], myPosts: [], trendingTopics: [], messageThreads: [] },
    telegram: { threads: [{ id: "t", title: "乙", kind: "direct", avatarLabel: "小🍍", lastStatus: "sent", messages: [chat("1", "先到的", "incoming"), chat("2", "中".repeat(66) + "🍍歲末年終", "outgoing")] }] },
};

test("八個查手機頁：重新整理完，進頁時讀到的舊結果晚到不會蓋掉新內容", async () => {
    for (const [app, payload] of Object.entries(payloads)) {
        const page = open(app, { next: payload, slow: true });
        page.view();
        await page.refresh();
        await page.release();
        if (app === "xiaohongshu") assert.ok(page.cls("cp-xhs-tabbar"), app);
        else assert.equal(page.label(/^清除/)!.disabled, false, app);
    }
});

test("八個查手機頁：平常進頁照樣顯示存著的內容，重新整理失敗時晚到的舊內容也照樣顯示", async () => {
    for (const [app, payload] of Object.entries(payloads)) {
        for (const slow of [false, true]) {
            const page = open(app, { cached: payload, slow, fail: true });
            page.view();
            if (slow) { await page.refresh(); await page.release(); } else await page.ready();
            if (app === "xiaohongshu") assert.ok(page.cls("cp-xhs-tabbar"), app);
            else assert.equal(page.label(/^清除/)!.disabled, false, app);
        }
    }
});

function timerWindow() {
    const timers = new Map<number, () => void>();
    let id = 0;
    return {
        win: { innerHeight: 800, setTimeout: (fn: () => void) => { timers.set(++id, fn); return id; }, clearTimeout: (key: number) => { timers.delete(key); } },
        flush: () => { for (const fn of timers.values()) fn(); timers.clear(); },
    };
}
const touch = (y: number) => ({ clientX: 50, clientY: y });
const swipe = (layer: () => any) => {
    layer().onTouchStart({ touches: [touch(400)] });
    layer().onTouchMove({ touches: [touch(300)], preventDefault() { } });
};
const lift = (layer: () => any) => layer().onTouchEnd({ changedTouches: [touch(300)] });
const wheel = (deltaY: number) => ({ deltaX: 0, deltaY, preventDefault() { } });

async function douyin() {
    const clock = timerWindow();
    const page = open("douyin", { cached: payloads.douyin, win: clock.win });
    await page.ready();
    page.cls("cp-instagram-tile cp-douyin-tile")!.onClick();
    const layer = () => page.cls("cp-douyin-detail")!;
    const title = () => page.view().find(n => n.type === "BT" && n.props.text.endsWith("支"))?.props.text;
    const back = () => page.cls("cp-douyin-detail-topbar")!.children[0].props.onClick();
    const layers = () => page.view().filter(n => n.props.className === "cp-douyin-detail-layer").length;
    return { ...page, clock, layer, title, back, layers };
}

test("Reels：滑動照常換片；手勢被取消會復原，切換途中按返回就停在清單", async () => {
    const normal = await douyin();
    swipe(normal.layer); lift(normal.layer); normal.clock.flush();
    assert.equal(normal.title(), "第二支");

    const cancelled = await douyin();
    swipe(cancelled.layer);
    cancelled.layer().onTouchCancel();
    assert.equal(cancelled.layers(), 1);
    assert.equal(cancelled.title(), "第一支");

    const left = await douyin();
    swipe(left.layer); lift(left.layer);
    left.back();
    left.view();
    left.clock.flush();
    assert.equal(left.cls("cp-douyin-detail"), undefined);
});

test("Reels：滾輪往下看下一支，到頭的那一下不擋反向；播放數用實際的數字", async () => {
    const page = await douyin();
    page.layer().onWheel(wheel(-70));
    assert.equal(page.title(), "第一支");
    page.layer().onWheel(wheel(70));
    assert.equal(page.title(), "第二支");
    assert.ok(page.view().some(n => n.type === "span" && n.props.children === "9 次播放"));
});

test("Reels：跟 Instagram 頁同一套上半頁，獲讚、互關、訂單那些不顯示；舊存檔的收藏、喜歡都還在，點得開", async () => {
    const old = { headerTitle: "抖音", headerSubtitle: "作品、收藏與喜歡", profile: { name: "小明的碼頭", handle: "抖音號：ming", bio: "等船", likesTotal: 888, mutualFollowCount: 3, followingCount: 12, followerCount: 34567 }, works: [video("w", "作品")], savedVideos: [{ ...video("s", "收藏的"), authorName: "小明" }], likedVideos: [{ ...video("l1", "喜歡一"), commentCount: 40, comments: [{ ...comment("1"), createdAt: "2026-01-01T00:00:00Z" }, { ...comment("2"), createdAt: "2026-01-01T00:00:00Z", replyTo: "小明", replyToCommentId: "1" }] }, video("l2", "喜歡二")] };
    const page = open("douyin", { cached: old });
    await page.ready();
    const labels = page.view().filter(n => n.type === "span").map(n => n.props.children);
    for (const word of ["貼文", "粉絲", "追蹤中", "@ming"]) assert.ok(labels.includes(word), word);
    assert.ok(page.view().some(n => n.type === "strong" && n.props.children === "35K"));
    assert.doesNotMatch(page.text(), /獲讚|互關|訂單|預約|觀看歷史|創作者中心|全部功能|抖音/);
    const tiles = () => page.view().filter(n => n.props.className === "cp-instagram-tile cp-douyin-tile").map(n => n.props["aria-label"]);
    assert.deepEqual(tiles(), ["作品"]);
    page.label("收藏")!.onClick(); assert.deepEqual(tiles(), ["收藏的"]);
    page.label("喜歡")!.onClick(); assert.deepEqual(tiles(), ["喜歡一", "喜歡二"]);
    page.cls("cp-instagram-tile cp-douyin-tile")!.onClick(); page.view();
    page.label("留言")!.onClick();
    const sheet = page.view().find(n => n.type === instagramParts.InstagramCommentSheet)!.props;
    assert.deepEqual(sheet.comments.map((c: any) => [c.authorName, c.replyName]), [["乙", undefined], ["乙", "小明的碼頭"]]);
    assert.equal(sheet.note.props.children, "共 40 則，這裡看得到 2 則");
    sheet.onClose(); assert.equal(page.view().some(n => n.type === instagramParts.InstagramCommentSheet), false);
});

async function xhsVideo() {
    const clock = timerWindow();
    const page = open("xiaohongshu", { cached: payloads.xiaohongshu, win: clock.win });
    await page.ready();
    page.view().find(n => n.type === "button" && n.props.children?.props?.children?.[0]?.props?.children === "影片")!.props.onClick();
    page.view().find(n => n.props.displayMode === "video")!.props.onOpen();
    page.view();
    const layer = () => page.cls("cp-xhs-video-detail-screen")!;
    const title = () => page.view().find(n => n.type === "BT" && n.props.text.startsWith("片"))?.props.text;
    return { ...page, clock, layer, title };
}

test("小紅書影片：滑動照常換片；返回、手勢取消、開留言都會停掉還沒完成的換片", async () => {
    const normal = await xhsVideo();
    swipe(normal.layer); lift(normal.layer); normal.clock.flush();
    assert.equal(normal.title(), "片二");

    const left = await xhsVideo();
    swipe(left.layer); lift(left.layer);
    left.label("返回")!.onClick();
    left.view();
    left.clock.flush();
    assert.equal(left.cls("cp-xhs-video-detail-screen"), undefined);

    const cancelled = await xhsVideo();
    swipe(cancelled.layer);
    cancelled.layer().onTouchCancel();
    assert.equal(cancelled.cls("cp-xhs-video-moving-layer cp-xhs-video-moving-layer--preview"), undefined);

    const commenting = await xhsVideo();
    swipe(commenting.layer); lift(commenting.layer);
    commenting.label("打開留言")!.onClick();
    commenting.view();
    commenting.clock.flush();
    assert.ok(commenting.label("關閉留言"));
    assert.equal(commenting.title(), "片一");

    const edge = await xhsVideo();
    edge.layer().onWheel(wheel(-60));
    edge.layer().onWheel(wheel(60));
    edge.clock.flush();
    assert.equal(edge.title(), "片二");
});

test("小紅書：個人頁不硬標性別、改名不換帳號編號、表情頭像完整；已讀紀錄併著存", async () => {
    const numbers: string[] = [];
    for (const name of ["小明", "小滿"]) {
        const page = open("xiaohongshu", { cached: payloads.xiaohongshu, name });
        await page.ready();
        page.view().find(n => n.type === "button" && n.props.children?.props?.children?.[0]?.props?.children === "我")!.props.onClick();
        assert.ok(!page.view().some(n => n.props.children === "♂"));
        assert.equal(page.cls("cp-xhs-profile-avatar")!.children, "🍍");
        numbers.push(page.view().find(n => n.props.children?.[0] === "小紅書號：")!.props.children[1]);
    }
    assert.equal(numbers[0], numbers[1]);

    const kv = new Map<string, string>();
    const inbox = async () => {
        const page = open("xiaohongshu", { cached: payloads.xiaohongshu, kv });
        await page.ready();
        page.view().find(n => n.type === "button" && n.props.children?.props?.children?.[0]?.props?.children === "訊息")!.props.onClick();
        return (index: number) => page.view().filter(n => n.props.className === "cp-xhs-thread-card")[index].props.onClick();
    };
    const one = await inbox(), two = await inbox();
    one(0);
    two(1);
    assert.deepEqual(JSON.parse([...kv.values()][0]).sort(), ["t", "t2"]);
});

test("表情開頭的名稱，各頁頭像都是完整的字；一般名稱照舊", async () => {
    for (const [app, className] of [["instagram", "cp-instagram-profile-avatar"], ["reddit", "cp-reddit-avatar"], ["x", "cp-x-profile-avatar"]]) {
        for (const [name, initial] of [["🍍甲", "🍍"], ["ming", "M"]]) {
            const page = open(app, { cached: { ...payloads[app], profile: { ...person, name } } });
            await page.ready();
            assert.equal(page.cls(className)!.children, initial, app);
        }
    }
    const weibo = open("weibo", { cached: payloads.weibo });
    await weibo.ready();
    weibo.view().find(n => n.type === "button" && n.props.children?.[1]?.props?.children === "我")!.props.onClick();
    assert.equal(weibo.view().find(n => n.props.style?.width === "62px")!.props.children, "🍍");
});

test("Telegram：預覽不切壞表情、同時間的訊息預覽跟詳情最後一則一致、對方沒讀維持單勾", async () => {
    for (const [lastStatus, mark] of [["sent", "Check"], ["read", "CheckCheck"]]) {
        const page = open("telegram", { cached: { threads: [{ ...payloads.telegram.threads[0], lastStatus }] } });
        await page.ready();
        assert.equal(page.cls("cp-telegram-thread-avatar cp-telegram-thread-avatar--direct")!.children[0], "小🍍");
        const preview = page.cls("cp-telegram-thread-preview")!.children[0].props.children;
        assert.equal(preview, "中".repeat(66) + "...");
        page.cls("cp-telegram-thread-card")!.onClick();
        const last = page.view().filter(n => n.props.className === "cp-telegram-message-time").at(-1)!;
        assert.equal(last.props.children[1].type, mark);
    }
});

test("Instagram 與微博：只附部分留言時不說成全部，有留言數沒內容時不說沒有評論", async () => {
    for (const [commentCount, expected] of [[23, "查看其中 2 則留言"], [2, "查看全部 2 則留言"]] as const) {
        const page = open("instagram", { cached: { ...payloads.instagram, posts: [{ ...payloads.instagram.posts[0], commentCount }] } });
        await page.ready();
        page.cls("cp-instagram-tile")!.onClick();
        assert.ok(page.view().some(n => n.type === "button" && n.props.children === expected), expected);
    }
    for (const [commentCount, expected] of [[12, "這次沒有附上評論內容。"], [0, "這則串文暫時還沒有評論。"]] as const) {
        const page = open("weibo", { cached: { ...payloads.weibo, homePosts: [{ ...payloads.weibo.homePosts[0], commentCount }] } });
        await page.ready();
        page.view().find(n => n.props.post)!.props.onOpen();
        assert.equal(page.cls("cp-weibo-mini-empty")!.children, expected);
    }
});

test("Reddit：兩處貢獻數一致、同一社群不分大小寫、帳齡滿足月才進位", async () => {
    const page = open("reddit", { cached: payloads.reddit });
    await page.ready();
    const metric = (name: string) => page.view().find(n => n.props.label === name)!.props.value;
    assert.equal(metric("貢獻"), "2");
    assert.equal(metric("活躍社群"), "1");
    const real = Date.now;
    for (const [today, expected] of [["2026-02-19T12:00:00Z", "23 個月"], ["2026-03-02T12:00:00Z", "2 年"]]) {
        Date.now = () => Date.parse(today);
        try {
            const later = open("reddit", { cached: { ...payloads.reddit, profile: { ...person, cakeDay: "2024-02-29T00:00:00Z" } } });
            await later.ready();
            assert.equal(later.view().find(n => n.props.label === "帳號年齡")!.props.value, expected);
        } finally { Date.now = real; }
    }
});

test("YouTube：觀看進度認得否定詞和全形；從首頁直接開的清單返回首頁", async () => {
    const history = ["05:00 / 10:00", "還沒看完 05:00 / 10:00", "incomplete 05:00 / 10:00", "unfinished 05:00 / 10:00", "０５:００ / １０:００", "５０％", "已看完"]
        .map((progressLabel, i) => ({ id: String(i), title: "片", channelName: "台", progressLabel, durationLabel: "10:00", createdAt: "2026-01-01T00:00:00Z" }));
    for (const [i, video] of history.entries()) {
        const page = open("youtube", { cached: { ...payloads.youtube, watchHistory: [video] } });
        await page.ready();
        assert.equal(page.view().find(n => n.type === "i" && n.props.style?.width)!.props.style.width, i === history.length - 1 ? "100%" : "50%", video.progressLabel);
    }

    const page = open("youtube", { cached: payloads.youtube });
    await page.ready();
    page.cls("cp-youtube-playlist-card")!.onClick();
    page.label("返回")!.onClick();
    assert.ok(page.cls("cp-youtube-brand"));
    page.view().filter(n => n.props.className === "cp-youtube-section-heading")[1].props.onClick();
    page.cls("cp-youtube-playlist-row")!.onClick();
    page.label("返回")!.onClick();
    assert.ok(page.cls("cp-youtube-playlists-page"));
});
