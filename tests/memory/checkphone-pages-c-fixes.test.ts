import test from "node:test";
import assert from "node:assert/strict";
import { localFn } from "./helpers/local-fn";
import { mountFile } from "./helpers/mount-file";
import { shoppingQuantityOf } from "../../lib/shopping-price-display";
import * as money from "../../lib/checkphone-money";
import * as time from "../../lib/chat-time";
import * as compat from "../../lib/checkphone-text-compat";

/* eslint-disable @typescript-eslint/no-explicit-any */
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const file = (app: string) => `components/checkphone/checkphone-${app}-page.tsx`;
const PAGES = ["assets", "bilibili", "browser", "douban", "music", "photos", "reading", "steam"];
const title = (app: string) => app[0].toUpperCase() + app.slice(1);

function open(app: string, cached: any, next: any = cached, options: { slow?: boolean; fail?: boolean } = {}) {
    let stored = cached ? { payload: cached } : null;
    let release = () => { };
    let first = true;
    const old = stored;
    const host = mountFile(file(app), `CheckPhone${title(app)}Page`, {
        "@/lib/checkphone-storage": {
            loadPhoneSnapshot: () => {
                if (first && options.slow) { first = false; return new Promise((resolve) => { release = () => resolve(old); }); }
                return Promise.resolve(stored);
            },
            savePhoneSnapshot: async (value: any) => { stored = value; },
        },
        "@/lib/checkphone-engine": { [`generateCheckPhone${title(app)}`]: async () => (options.fail ? { payload: null, error: "失敗" } : { payload: next }) },
        "@/lib/checkphone-refresh-tracker": { useCheckPhoneRefresh: () => [false, () => { }] },
        "./use-scroll-return": { useScrollReturn: () => null },
        "@/lib/checkphone-money": money,
        "@/lib/chat-time": time,
        "@/lib/checkphone-text-compat": compat,
        "@/lib/currency": { resolveCharacterCurrency: () => ({ symbol: "$" }) },
    });
    const view = () => host.render({ character: { id: "甲", name: "甲" }, onBack: () => { } });
    const by = (key: string, value: unknown) => view().find((node) => node.props[key] === value)?.props;
    return {
        view, by,
        ready: async () => { view(); await tick(); },
        refresh: async () => { await by("aria-label", "重新整理")!.onClick(); view(); await tick(); },
        arrive: async () => { release(); await tick(); },
        empty: () => view().some((node) => String(node.props.className).includes("cp-empty-copy")),
    };
}

const payloads: Record<string, any> = {
    assets: { headline: { totalLabel: "總資產", periodLabel: "今日" }, accounts: [], activities: [] },
    bilibili: { watchHistory: [], favorites: [] },
    browser: { history: [], bookmarks: [] },
    douban: { profile: { name: "甲" }, activities: [] },
    music: { profile: { monthlyMinutesLabel: "", topArtistLabel: "" }, recentTracks: [], likedTracks: [], playlists: [] },
    photos: { albums: [], photos: [] },
    reading: { profile: {}, currentBooks: [], libraryBooks: [], notes: [], highlights: [] },
    steam: { profile: { name: "甲" }, recentlyPlayed: [], library: [], wishlist: [] },
};

test("進頁讀到的舊結果晚到，不蓋掉剛重新整理的內容", async () => {
    for (const app of PAGES) {
        const ui = open(app, null, payloads[app], { slow: true });
        ui.view();
        await ui.refresh();
        assert.equal(ui.empty(), false, app);
        await ui.arrive();
        assert.equal(ui.empty(), false, app);
    }
});

test("平常進頁讀得到舊內容；重新整理失敗時，晚到的舊內容照樣顯示", async () => {
    for (const app of PAGES) {
        const normal = open(app, payloads[app]);
        await normal.ready();
        assert.equal(normal.empty(), false, app);

        const failed = open(app, payloads[app], null, { slow: true, fail: true });
        failed.view();
        await failed.refresh();
        await failed.arrive();
        assert.equal(failed.empty(), false, app);
    }
});

test("資產：各種負號都用支出圖示；沒有尾號不編 0000", async () => {
    // 同一個時間：頁面照時間新到舊排，逐筆各取一次現在，剛好跨過一毫秒順序就反了
    const createdAt = new Date().toISOString();
    const account = { id: "a", title: "錢包", kind: "cash", balance: "$100", maskedNumber: "" };
    const activity = (id: string, amount: string) => ({ id, accountId: "a", title: "早餐", amount, createdAt });
    const ui = open("assets", { headline: { totalLabel: "總資產", periodLabel: "今日" }, accounts: [account], activities: ["NT$ -10", "－＄１０", "−10", "-$10", "+$10", "$10"].map((amount, i) => activity(String(i), amount)) });
    await ui.ready();
    const icons = ui.view().map((node) => node.props.className).filter((name) => name === "cp-icon-expense" || name === "cp-icon-income");
    assert.deepEqual(icons, [...Array(4).fill("cp-icon-expense"), ...Array(2).fill("cp-icon-income")]);
    const card = () => JSON.stringify(ui.view().map((node) => node.props.children));
    assert.ok(card().includes("•••• •••• •••• ••••"));
    assert.ok(!card().includes("0000"));

    const numbered = open("assets", { headline: { totalLabel: "總資產", periodLabel: "今日" }, accounts: [{ ...account, maskedNumber: "•••• 1234" }], activities: [] });
    await numbered.ready();
    assert.ok(JSON.stringify(numbered.view().map((node) => node.props.children)).includes("•••• •••• •••• 1234"));
});

test("B 站進度：百分比優先、全形讀得到、沒看完不算滿", () => {
    const host = mountFile(file("bilibili"), "calculateBilibiliProgress");
    const progress = (label: string) => host.out.calculateBilibiliProgress(label, "10:00");
    assert.equal(progress("還沒看完 50%"), 50);
    assert.equal(progress("５０％"), 50);
    assert.equal(progress("０５：００ / １０：００"), 50);
    assert.equal(progress("還沒看完"), 0);
    assert.equal(progress("已看完"), 100);
    assert.equal(progress("剛開始"), 2);
    assert.equal(progress("05:00 / 10:00"), 50);
});

test("瀏覽器：換了內容就收起展開的那筆；沒重新整理時照舊展開", async () => {
    const history = (name: string) => ({ history: [{ id: "history1", title: name, createdAt: "2024-01-01T00:00:00Z", innerThought: name }], bookmarks: [] });
    const ui = open("browser", history("早餐"), history("晚餐"));
    await ui.ready();
    ui.by("className", "cp-browser-item-header")!.onClick();
    assert.ok(ui.by("className", "cp-browser-item-details"));
    await ui.refresh();
    assert.equal(ui.by("className", "cp-browser-item-details"), undefined);
});

test("豆瓣註冊日期照當地日期，只寫日期的不位移", () => {
    const old = process.env.TZ;
    try {
        const format = mountFile(file("douban"), "formatJoinedAt", { "@/lib/chat-time": time }).out.formatJoinedAt;
        process.env.TZ = "Asia/Taipei";
        assert.equal(format("2025-01-01T00:30:00+08:00"), "2025-01-01");
        process.env.TZ = "America/New_York";
        assert.equal(format("2025-01-01"), "2025-01-01");
        assert.equal(format("2025-03-05T12:00:00-05:00"), "2025-03-05");
        assert.equal(format("不知道"), "");
    } finally {
        process.env.TZ = old ?? "Asia/Taipei";
    }
});

test("音樂：全形分鐘有單位；沒有內心的曲目不能按；正在播放和清單標同一首", async () => {
    const minutes = mountFile(file("music"), "getMusicMonthlyMinutes").out.getMusicMonthlyMinutes;
    assert.deepEqual(minutes("３００"), { value: "300", suffix: "分鐘" });
    assert.deepEqual(minutes("1,200 分鐘"), { value: "1,200", suffix: "分鐘" });
    assert.deepEqual(minutes("本月聽歌"), { value: "本月聽歌", suffix: "" });

    const track = (id: string, note: string) => ({ id, title: id, artist: "", albumTitle: "", note, tone: "ivory" });
    const music = (note: string) => ({ ...payloads.music, recentTracks: [track("a", note), track("b", "有話")] });
    const silent = open("music", music(" "));
    await silent.ready();
    assert.equal(silent.by("className", "cp-music-now-card")!.disabled, true);
    const rows = silent.view().filter((node) => node.props.track && "active" in node.props);
    assert.deepEqual(rows.map((node) => node.props.active), [true, false]);

    const spoken = open("music", music("想念"));
    await spoken.ready();
    assert.equal(spoken.by("className", "cp-music-now-card")!.disabled, false);
});

const photo = (i: number, shotAtLabel: string, albumId = "a") => ({ id: `p${i}`, albumId, title: `照片${i}`, shotAtLabel, locationLabel: "", description: "", tone: "mist" });
const shown = (nodes: { props: Record<string, any> }[]) => nodes.map((node) => node.props.text).filter((text) => /^照片\d+$/.test(String(text)));

test("相簿：精選不在小圖重複、最近照時間排、詳情看得到相簿名", async () => {
    const photos = Array.from({ length: 16 }, (_, i) => photo(i, i === 15 ? "2024-03-01 00:00" : `2024-02-${String(i + 1).padStart(2, "0")} 12:00`));
    const ui = open("photos", { featuredPhotoId: "p1", albums: [{ id: "a", title: "出遊", updatedLabel: "" }], photos });
    await ui.ready();
    assert.deepEqual(shown(ui.view()), ["照片1", "照片0", "照片2", "照片3"]);
    ui.by("aria-label", "打開精選照片")!.onClick();
    assert.ok(ui.view().some((node) => node.props.children === "出遊"));
    ui.by("aria-label", "返回")!.onClick();
    ui.view().find((node) => node.type === "button" && node.props.children === "最近")!.props.onClick();
    assert.deepEqual(shown(ui.view()).slice(0, 2), ["照片15", "照片14"]);
    assert.equal(shown(ui.view()).length, 12);

    // 舊資料讀不出日期時照原本的順序
    const old = open("photos", { albums: [], photos: [photo(0, "今天 21:14"), photo(1, "2024-03-01 00:00")] });
    await old.ready();
    old.view().find((node) => node.type === "button" && node.props.children === "最近")!.props.onClick();
    assert.deepEqual(shown(old.view()), ["照片0", "照片1"]);
});

test("閱讀：書籍詳情列出這本書全部的書摘和筆記，別本的不混進來", async () => {
    const book = { id: "b1", title: "第一本", tags: [] };
    const ui = open("reading", {
        ...payloads.reading,
        currentBooks: [book],
        highlights: [1, 2, 3].map((i) => ({ id: `h${i}`, bookId: "b1", quote: `段${i}`, note: "" })).concat({ id: "x", bookId: "b2", quote: "別本", note: "" }),
        notes: [1, 2, 3].map((i) => ({ id: `n${i}`, bookId: "b1", title: `記${i}`, body: "" })),
    });
    await ui.ready();
    ui.view().find((node) => node.props.onOpen)!.props.onOpen();
    const texts = ui.view().map((node) => node.props.text);
    for (const text of ["段1", "段3", "記3"]) assert.ok(texts.includes(text), text);
    assert.ok(!texts.includes("別本"));
});

test("遊戲庫：同一款只算一次、表情頭像完整、換夏令時間隔天仍是一天前", async () => {
    const game = (id: string, name: string, totalHours: number) => ({ id, title: name, genre: "", totalHours, recentHours: 1, lastPlayedAt: "" });
    const ui = open("steam", { profile: { name: "🍍甲" }, recentlyPlayed: [game("r1", "一號", 10)], library: [game("l1", "一號", 10), game("l2", "二號", 5)], wishlist: [] });
    await ui.ready();
    assert.equal(ui.by("className", "cp-steam-profile-avatar")!.children, "🍍");
    const stats = ui.by("aria-label", "遊戲庫統計")!.children.slice(0, 2).map((node: any) => node.props.children[0].props.children);
    assert.deepEqual(stats, [2, "15h"]);

    const old = process.env.TZ;
    try {
        process.env.TZ = "America/New_York";
        const Fixed = class extends Date { constructor(...args: any[]) { super(...((args.length ? args : ["2024-03-11T12:00:00-04:00"]) as [string])); } };
        const ago = mountFile(file("steam"), "formatSteamDaysAgo", { "@/lib/chat-time": time }, { Date: Fixed }).out.formatSteamDaysAgo;
        assert.equal(ago("2024-03-10T12:00:00-04:00"), "1天前");
        assert.equal(ago("2024-03-11T01:00:00-04:00"), "0天前");
        assert.equal(ago("2024-03-01T12:00:00-05:00"), "10天前");
    } finally {
        process.env.TZ = old ?? "Asia/Taipei";
    }
});

test("CZ18、20、22、23 件數全形也讀得到；「沒有看完」不算滿；時長全形、百分號前有空格都照讀", () => {
    const host = mountFile(file("bilibili"), "calculateBilibiliProgress"), progress = (label: string, long = "10:00") => host.out.calculateBilibiliProgress(label, long);
    assert.equal(progress("還沒有看完"), 0); assert.equal(progress("０５：００", "１０：００"), 50); assert.equal(progress("３０ ％"), 30); assert.equal(progress("已經看完"), 100);
    const count = localFn(file("shopping"), "getShoppingQuantity", { shoppingQuantityOf });
    assert.equal(count("×１，２００"), 1200); assert.equal(count("×1,200"), 1200); assert.equal(count("x 3"), 3); assert.equal(count(undefined), 1);
});
