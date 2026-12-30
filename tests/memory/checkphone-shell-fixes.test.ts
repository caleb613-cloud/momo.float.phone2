// 查手機外殼、遞手機給他看、查手機金額：晚到的結果不寫錯地方，讀寫不互相蓋掉
import "./helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as peek from "../../lib/peek-phone";
import * as runs from "../../lib/generation-runs";
import * as config from "../../lib/checkphone-config";
import * as storage from "../../lib/checkphone-storage";
import * as tracker from "../../lib/checkphone-refresh-tracker";
import * as settings from "../../lib/checkphone-settings";
import * as prompts from "../../lib/bilingual-prompt-defaults";
import * as bilingual from "../../lib/bilingual-text";
import * as zone from "../../lib/character-time";
import * as engine from "../../lib/checkphone-engine";
import * as order from "../../lib/time-order";
import { chatDb } from "../../lib/chat-db";
import { loadChatMessages, loadChatSessions, createOrGetSession, pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { loadBindingConfig, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import { cleanupDeletedCharacter } from "../../lib/character-delete";
import { saveCalendarWeekPlan } from "../../lib/calendar-storage";
import { formatMoney, mainCurrency, sumMoneyLabels } from "../../lib/checkphone-money";
import { currencyForCountryCode } from "../../lib/currency";
import { kvSet } from "../../lib/kv-db";
import { mountFile } from "./helpers/mount-file";
import { localFn } from "./helpers/local-fn";
import { tick } from "./helpers/mini-mount";

/* eslint-disable @typescript-eslint/no-explicit-any */
const later = <T = any>() => { let done!: (value: T) => void; const wait = new Promise<T>(resolve => { done = resolve; }); return { wait, done }; };

// 測試環境沒有資料庫：刪除當作成功，看的是記憶體裡那份
for (const table of [chatDb.messages, chatDb.sessions, chatDb.contacts]) Object.assign(table, { bulkDelete: async () => undefined, delete: async () => undefined, clear: async () => undefined, bulkPut: async () => undefined, where: () => ({ equals: () => ({ delete: async () => 0 }) }) });

// ── 遞手機給他看 ──
const MUSIC = { app: "music", saw: "一首歌", says: "還不錯" };
const VOCAB = { app: "vocab", saw: "單字本", says: "加油" };
function handPhone(sources: peek.PeekSourceId[] = ["music"]) {
    const reply = later(), sent: string[] = [];
    const [a, b] = ["甲", "乙"].map(name => createCharacter({ name, persona: "", personality: "", tags: [], avatar: null } as never));
    saveCharacters([a, b]);
    saveApiConfigs([{ id: "api", name: "api", baseUrl: "https://example.invalid/v1", apiKey: "stub", defaultModel: "m" } as never]);
    const binding = loadBindingConfig();
    saveBindingConfig({ ...binding, globalDefaults: { ...binding.globalDefaults, apiConfigId: "api" } });
    globalThis.fetch = (async (_: unknown, options: any) => {
        sent.push(options.body);
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(await reply.wait) }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as never;
    kvSet("float_music_recent_v1", JSON.stringify([{ title: "測試曲" }]));
    for (const c of [a, b]) peek.setPeekPrefs(c.id, { enabled: true, sources });
    const open = (first = a.id) => {
        let id = first;
        const page = mountFile("components/chat/peek-phone-section.tsx", "PeekPhoneSection", { "@/lib/peek-phone": peek, "@/lib/generation-runs": runs }, { window: globalThis });
        const draw = () => { page.render({ characterId: id, accent: "" }); return page.render({ characterId: id, accent: "" }); };
        return {
            draw, leave: page.leave, show: (next: string) => { id = next; draw(); },
            hand: () => draw().find(n => n.type === "button" && ["遞給他", "分享"].includes(n.props.children)),
            busy: () => draw().some(n => /正在(拿手機|分享)/.test(String(n.props.children))),
            sheet: () => draw().find(n => n.props.onDone)?.props as any,
        };
    };
    return { a, b, open, sent, reply: reply.done, lines: (id: string) => loadChatSessions().filter(s => s.contactId === id).flatMap(s => loadChatMessages(s.id)).map(m => m.content) };
}
const settle = async () => { for (let i = 0; i < 6; i += 1) await tick(); };

test("遞手機後離開並刪掉角色：晚到的失敗或結果都不替他重開私聊；沒刪的照舊留一句失敗", async () => {
    for (const answer of [{}, { steps: [MUSIC], closing: "收尾" }]) {
        const r = handPhone(), page = r.open();
        createOrGetSession(r.a.id);
        const waiting = page.hand()!.props.onClick();
        page.leave();
        await cleanupDeletedCharacter(r.a, false);
        saveCharacters([r.b]);
        r.reply(answer); await waiting;
        peek.finishPeek(r.a.id, [MUSIC as never], "收尾", false);
        assert.equal(loadChatSessions().some(s => s.contactId === r.a.id), false);
        assert.deepEqual(peek.loadPeekHistory(r.a.id), []);
    }
    const r = handPhone(), page = r.open(), waiting = page.hand()!.props.onClick();
    page.leave(); r.reply({}); await waiting;
    assert.deepEqual(r.lines(r.a.id), [peek.peekFailLine(r.a.id)]);
});

test("等的時候畫面換成別人：甲的內容和收尾不進乙的私聊，乙那邊也不卡著", async () => {
    const r = handPhone(), page = r.open(), waiting = page.hand()!.props.onClick();
    page.show(r.b.id);
    assert.equal(page.busy(), false);
    r.reply({ steps: [MUSIC], closing: "甲的收尾" }); await waiting;
    assert.equal(page.sheet(), undefined);
    assert.deepEqual([peek.loadPeekHistory(r.b.id), r.lines(r.b.id)], [[], []]);
    // 平常：同一個人從頭看到尾，寫進他自己的
    const own = handPhone(), mine = own.open(), done = mine.hand()!.props.onClick();
    own.reply({ steps: [MUSIC], closing: "甲的收尾" }); await done;
    const sheet = mine.sheet();
    sheet.onDone(sheet.state.steps, false);
    assert.equal(peek.loadPeekHistory(own.a.id).length, 1);
    assert.equal(own.lines(own.a.id).at(-1), "甲的收尾");
});

test("關掉就作廢：播到一半關、或等的時候關了又開，都不再跳出來、不存紀錄", async () => {
    const r = handPhone(), page = r.open(), waiting = page.hand()!.props.onClick();
    r.reply({ steps: [MUSIC], closing: "收尾" }); await waiting;
    assert.ok(page.sheet());
    peek.setPeekPrefs(r.a.id, { enabled: false, sources: ["music"] });
    assert.equal(page.sheet(), undefined);
    peek.setPeekPrefs(r.a.id, { enabled: true, sources: ["music"] });
    assert.equal(page.sheet(), undefined);

    const again = handPhone(), other = again.open(), old = other.hand()!.props.onClick();
    for (const enabled of [false, true]) peek.setPeekPrefs(again.a.id, { enabled, sources: ["music"] });
    assert.ok(other.hand(), "可以重新按");
    again.reply({}); await old;
    assert.equal(other.sheet(), undefined);
    assert.deepEqual([again.lines(again.a.id), peek.loadPeekHistory(again.a.id)], [[], []]);
});

test("等的時候取消勾選：那一項不給看，收尾也不留；都沒取消的照舊", async () => {
    const view = async (answer: unknown, left: peek.PeekSourceId[]) => {
        const r = handPhone(["music", "vocab"]);
        const page = r.open(), waiting = page.hand()!.props.onClick();
        peek.setPeekPrefs(r.a.id, { enabled: true, sources: left });
        r.reply(answer); await waiting;
        const state = page.sheet()?.state;
        return state && [state.steps.map((s: any) => s.app), state.closing];
    };
    // 只有音樂有內容，一步就夠
    assert.deepEqual(await view({ steps: [MUSIC], closing: "收尾" }, ["music", "vocab"]), [["music"], "收尾"]);
    assert.equal(await view({ steps: [MUSIC], closing: "收尾" }, ["vocab"]), undefined);
    const page = mountFile("components/chat/peek-phone-section.tsx", "PeekPhoneSection", { "@/lib/peek-phone": {
        ...peek, canPeek: () => true, isRemotePeek: () => false, loadPeekHistory: () => [], getPeekPrefs: () => ({ enabled: true, sources: ["vocab"] }),
        generatePeek: async () => ({ ok: true, steps: [MUSIC, VOCAB], closing: "提到歌的收尾", sources: [] }),
    } }, { window: globalThis });
    const draw = () => page.render({ characterId: "x", accent: "" });
    await draw().find(n => n.props.children === "遞給他")!.props.onClick();
    const state = draw().find(n => n.props.onDone)!.props.state;
    assert.deepEqual([state.steps, state.closing], [[VOCAB], ""]);
});

test("等的時候離開再回來：看得到還在拿手機，接同一次，只送一次、失敗也只留一句", async () => {
    for (const ok of [true, false]) {
        const r = handPhone(), first = r.open(), waiting = first.hand()!.props.onClick();
        first.leave();
        const back = r.open();
        assert.equal(back.busy(), true);
        r.reply(ok ? { steps: [MUSIC], closing: "收尾" } : {}); await waiting; await settle();
        assert.equal(r.sent.length, 1);
        assert.equal(back.busy(), false);
        assert.equal(back.sheet()?.state.closing, ok ? "收尾" : undefined);
        assert.equal(r.lines(r.a.id).length, ok ? 0 : 1);
        assert.equal(runs.isGenerationRunning(`peek:${r.a.id}`), false);
    }
});

test("給他看的摘要：不切壞表情，行程照鐘點排、照日曆週拿", () => {
    kvSet("float_music_recent_v1", JSON.stringify([{ title: `${"字".repeat(22)}🐈尾巴` }]));
    assert.ok((peek.collectPeekSummaries(["music"]).music as any).isWellFormed());
    const parsed = peek.parsePeekOutput(JSON.stringify({ steps: [{ ...MUSIC, saw: `${"字".repeat(28)}🐈尾巴` }], closing: "好" }), ["music"]);
    assert.ok((parsed!.steps[0].saw as any).isWellFormed());

    const item = (date: string, startTime: string, endTime: string, title: string) => ({ date, startTime, endTime, title });
    const titles = (items: any[], now: string) => peek.upcomingItems(items, new Date(now)).map(x => x.title);
    const day = "2024-02-29", nine = item(day, "9:00", "10:00", "早"), ten = item(day, "10:00", "11:00", "晚");
    assert.deepEqual(titles([ten, nine], `${day}T08:00:00`), ["早", "晚"]);
    assert.deepEqual(titles([nine], `${day}T15:00:00`), []);
    assert.deepEqual(titles([item(day, "23:30", "00:20", "跨夜")], "2024-03-01T00:10:00"), ["跨夜"]);

    const before = process.env.TZ;
    try {
        process.env.TZ = "America/New_York";
        const week = (weekStart: string, date: string, title: string) => saveCalendarWeekPlan({ ownerType: "user", ownerId: "self", weekStart, items: [item(date, "09:00", "10:00", title)] } as never);
        week("2024-03-04", "2024-03-04", "春天門診"); week("2024-10-28", "2024-11-01", "秋天門診"); week("2024-06-10", "2024-06-12", "平常門診");
        const seen = (now: string, title: string) => peek.collectPeekSummaries(["calendar"], new Date(now)).calendar?.split(title).length ?? 1;
        assert.deepEqual([seen("2024-03-03T23:30:00", "春天門診"), seen("2024-10-28T00:30:00", "秋天門診"), seen("2024-06-05T12:00:00", "平常門診")], [2, 2, 2]);
    } finally { process.env.TZ = before; }
});

// ── 存放 ──
function openStorage() {
    const reads: ReturnType<typeof later>[] = [], writes: ReturnType<typeof later>[] = [];
    let holdWrites = false;
    const write = () => { if (!holdWrites) return Promise.resolve(); const w = later(); writes.push(w); return w.wait; };
    class Dexie { version() { return { stores() { } }; } }
    class DurableTable { put = write; deleteMany = write; }
    const { out } = mountFile("lib/checkphone-storage.ts", "loadPhoneSnapshot", {
        dexie: { default: Dexie }, "./durable-table": { DurableTable, readWithReopen: () => { const r = later(); reads.push(r); return r.wait; } },
        "./checkphone-config": config, "./time-order": order,
    });
    return { api: out as typeof storage, reads, writes, holdWrites: () => { holdWrites = true; } };
}
const snap = (payload: string) => ({ id: "c:notes", characterId: "c", appId: "notes", generatedAt: "", updatedAt: "", payload }) as any;
const desk = (updatedAt: string) => ({ characterId: "c", updatedAt }) as any;

test("讀資料庫晚回來：不蓋掉剛存的，也不把清掉的帶回來；沒人動過就照讀到的", async () => {
    const init = openStorage(), boot = init.api.hydrateCheckPhoneStorage();
    await init.api.savePhoneSnapshot(snap("新")); await init.api.clearPhoneManifest("c");
    init.reads[0].done([[desk("舊"), { characterId: "d" }], [snap("舊"), { ...snap("別人"), id: "d:notes" }]]); await boot;
    assert.equal(init.api.readPhoneSnapshotCache("c", "notes")?.payload, "新");
    assert.equal(init.api.readPhoneManifestCache("c"), null);
    assert.equal(init.api.readPhoneSnapshotCache("d", "notes")?.payload, "別人");
    assert.ok(init.api.readPhoneManifestCache("d"));

    const one = openStorage(), slow = one.api.loadPhoneSnapshot("c", "notes");
    await one.api.clearPhoneSnapshot("c", "notes");
    one.reads[0].done(snap("舊"));
    assert.equal(await slow, null);
    assert.equal(one.api.readPhoneSnapshotCache("c", "notes"), null);
    const list = one.api.loadPhoneManifest("c");
    await one.api.savePhoneManifest(desk("新")); one.reads[1].done(desk("舊"));
    assert.equal((await list)?.updatedAt, "新");
    assert.equal(one.api.readPhoneManifestCache("c")?.updatedAt, "新");

    const usual = openStorage(), read = usual.api.loadPhoneSnapshot("c", "notes");
    usual.reads[0].done(snap("存著的"));
    assert.equal((await read)?.payload, "存著的");
});

test("清空還在寫進資料庫時再打開：當成沒有；清完又生成的看得到", async () => {
    const s = openStorage();
    s.holdWrites();
    const clearing = s.api.clearPhoneSnapshot("c", "notes");
    const open = s.api.loadPhoneSnapshot("c", "notes");
    s.reads.forEach(r => r.done(snap("舊")));
    assert.equal(await open, null);
    void s.api.savePhoneSnapshot(snap("新的"));
    s.writes.forEach(w => w.done(undefined)); await clearing;
    assert.equal((await s.api.loadPhoneSnapshot("c", "notes"))?.payload, "新的");
});

test("查看紀錄：很長的編號讀得回來、不會跑到別人那裡；時間照實際時刻比", () => {
    const base = "a".repeat(160);
    storage.recordCheckPhonePeek(`${base}b`, "chat");
    assert.deepEqual([`${base}b`, `${base}...`].map(id => storage.loadCheckPhoneProjectionEntries(id).length), [1, 0]);
    assert.equal(storage.recordCheckPhonePeek(" ", "chat"), false);

    storage.recordCheckPhonePeek("zone", "notes", new Date("2024-02-29T17:00:00Z"));
    const after = (afterTimestamp: string) => storage.loadCheckPhoneProjectionEntries("zone", { afterTimestamp }).length;
    assert.deepEqual(["2024-03-01T00:00:00+08:00", "2024-02-29T12:00:00-05:00", "2024-02-29T16:59:59.000Z", "2024-02-29T17:00:00.000Z"].map(after), [1, 0, 1, 0]);

    // 同一時刻滿了：剛記的那筆要留著
    const apps = Object.keys(config.CHECKPHONE_APP_SPECS) as config.CheckPhoneAppId[], start = Date.parse("2024-02-29T08:00:00Z");
    for (let i = 0; i < 120; i += 1) storage.recordCheckPhonePeek("full", apps[i % 20], new Date(start + 3_600_000 * Math.floor(i / 20)));
    assert.equal(storage.recordCheckPhonePeek("full", apps[20], new Date(start)), true);
    const kept = storage.loadCheckPhoneProjectionEntries("full");
    assert.deepEqual([kept.length, kept.some(entry => entry.appId === apps[20])], [120, true]);
});

// ── 金額 ──
test("查手機合計：各國幣別分得開、不混著加，剛好抵銷就是 0", () => {
    for (const code of ["CA", "MO", "NZ", "IN", "ID", "CH", "PH", "VN", "RU", "AU", "HK", "SG", "MY", "JP", "GB"]) {
        const { symbol } = currencyForCountryCode(code);
        assert.equal(mainCurrency([`${symbol}100`], "?"), symbol, code);
        assert.equal(sumMoneyLabels(["NT$10", `${symbol}20`], "$"), 10, code);
        assert.equal(sumMoneyLabels(["NT$10", `${symbol} 20`], symbol), 20, code);
    }
    assert.deepEqual([mainCurrency(["CA$5"], "$"), mainCurrency(["AU$5"], "$")], ["C$", "A$"]);
    assert.equal(formatMoney(sumMoneyLabels(["0.3", "-0.1", "-0.2"], "$"), "$"), "$0");
    assert.equal(formatMoney(sumMoneyLabels(["$0.1", "$0.2", "NT$1,000"], "$"), "$"), "$1,000.30");
});

// ── 鎖屏與選角頁 ──
const HOME = "components/checkphone/checkphone-home.tsx", APP = "components/checkphone/checkphone-app.tsx";
const person = { id: "p", name: "小明", timeZone: "America/New_York" } as any;
const homeParts = (rows: any) => ({ "@/lib/bilingual-text": bilingual, "@/lib/character-time": zone, "@/lib/time-order": order, "@/lib/checkphone-storage": { readPhoneSnapshotCache: (_: string, id: string) => rows[id] ?? null } });

test("鎖屏通知：只列桌面上有的 App，日期跟時鐘同時區，壞時間不出錯，圖示對得上", () => {
    const at = "2024-12-31T17:00:00Z";
    const texts = (time = at) => ({ updatedAt: at, payload: { threads: [{ unread: true, preview: "簡訊", timeLabel: time }] } });
    const telegram = (updatedAt: string) => ({ updatedAt, payload: { threads: [{ unreadCount: 1, messages: [{ direction: "incoming", text: "私訊", createdAt: at }] }] } });
    const notice = (rows: any, apps = ["messages", "telegram"]) => mountFile(HOME, "readLockNotice", homeParts(rows)).out.readLockNotice({ character: person, unlocked: true, unread: [], apps });
    assert.equal(notice({ telegram: telegram(at) }, ["messages"]), null);
    assert.equal(notice({ telegram: telegram(at) }).app, "Telegram");
    assert.equal(notice({ messages: texts() }).time, "12/31");
    assert.equal(notice({ messages: texts("昨天") }).time, "昨天");
    assert.deepEqual([notice({ messages: texts("2024-99-00T11:00:00Z") }).text, notice({ messages: texts("2024-99-00T11:00:00Z") }).time], ["簡訊", ""]);
    assert.equal(notice({ messages: texts(), telegram: telegram("2025-01-01T00:00:00+08:00") }).app, "訊息");
    const icon = (rows: any) => mountFile(HOME, "DeviceScreen", homeParts(rows)).render({ device: { character: person, unlocked: true, unread: [], apps: ["messages", "telegram"] }, now: null }).find(n => n.props.appId)!.props.appId;
    assert.deepEqual([icon({ messages: texts() }), icon({ telegram: telegram(at) })], ["messages", "telegram"]);
});

test("鎖屏通知：私聊收回之後不再露出原文，沒收回的和他自己跟別人聊的照舊", () => {
    const sid = createOrGetSession("p").id;
    const said = pushChatMessage({ sessionId: sid, role: "user", content: "門牌是九月" } as any)!;
    const talk = (id: string, messageId: string, text: string) => ({ chat: { updatedAt: "2025-01-01T00:00:00Z", payload: { conversations: [{ id, preview: text, timeLabel: "10:00", messages: [{ id: messageId, text, direction: "incoming", timeLabel: "10:00" }] }] } } });
    const text = (rows: any) => mountFile(HOME, "readLockNotice", { ...homeParts(rows), "@/lib/checkphone-engine": engine }).out.readLockNotice({ character: person, unlocked: true, unread: ["chat"], apps: ["chat"] })?.text;
    const real = talk(`real_conv_${sid}`, said.id, "門牌是九月");
    assert.equal(text(real), "門牌是九月");
    retractChatMessage(said.id);
    assert.doesNotMatch(text(real) ?? "", /九月/);
    assert.equal(text(talk("supp_conv_1", "s1", "門牌是八月")), "門牌是八月");
    // 動態已經刪掉、抄在補充對話裡的：鎖屏要用整份快照比
    const copied: any = talk("supp_conv_1", "s1", "鑰匙放在花盆底下");
    copied.chat.payload.momentsFeed = [{ id: "real_moment_gone", body: "鑰匙放在花盆底下", comments: [] }];
    assert.equal(text(copied), undefined);
});

test("左右滑換人：手勢被系統收走就不換，平常放開照換", () => {
    const swipe = (end: string) => {
        const page = mountFile(HOME, "CheckPhoneHome", homeParts({}), { window: { setTimeout: () => 1, clearTimeout() { } } });
        let index = 0;
        const stage = page.render({ devices: ["a", "b"].map(id => ({ character: { id }, unread: [], apps: [] })), index: 0, onIndex: (n: number) => { index = n; } }).find(n => n.props.className === "cph-stage")!.props;
        stage.onTouchStart({ touches: [{ clientX: 100, clientY: 10 }] }); stage.onTouchMove({ touches: [{ clientX: 40, clientY: 10 }] }); stage[end]();
        return index;
    };
    assert.deepEqual([swipe("onTouchCancel"), swipe("onTouchEnd")], [0, 1]);
});

// ── 手機桌面 ──
let seat = 0;
function phone(options: { id?: string; desktop?: { now: any }; load?: () => Promise<any>; engine?: any } = {}) {
    const me = { ...person, id: options.id ?? `phone${++seat}` }, next = { ...person, id: `next${seat}` };
    const apps = ["notes", "messages", "chat", "telegram"], box = options.desktop ?? { now: { characterId: me.id, topAppIds: apps, dockAppIds: [], allAppIds: apps } };
    const page = mountFile(APP, "CheckPhoneApp", {
        "@/lib/character-storage": { loadCharacters: () => [me, next] }, "@/lib/character-view": { visibleCharacters: (_: string, list: any) => list }, "@/components/ui/use-character-view": { useVisibleCharacters: (_: string, list: any) => list },
        "@/lib/checkphone-config": config, "@/lib/checkphone-refresh-tracker": tracker, "@/lib/checkphone-settings": settings, "@/lib/bilingual-prompt-defaults": prompts, "@/lib/checkphone-engine": options.engine ?? {},
        "@/components/checkphone/checkphone-home": { CheckPhoneHome: "home", CharacterFace: "face", LockMark: "lock", plain: (text = "") => text, zonedNow: () => ({ date: "2024-02-29", time: "09:00" }) },
        "@/lib/checkphone-storage": { ...storage, hydrateCheckPhoneStorage: async () => { }, savePhoneSnapshot: async () => { }, loadPhoneSnapshot: async () => null,
            readPhoneManifestCache: (id: string) => id === me.id ? box.now : null, loadPhoneManifest: async (id: string) => options.load ? options.load() : id === me.id ? box.now : null, savePhoneManifest: async (m: any) => { box.now = m; } },
    }, { window: { setTimeout: () => 1, clearTimeout() { } }, document: new EventTarget() });
    const draw = () => page.render({ onClose() { } });
    const find = (label: string) => draw().find(n => n.type === "button" && (n.props["aria-label"] === label || n.props.children === label))?.props;
    const has = (key: string) => draw().find(n => key in n.props)?.props as any;
    return {
        id: me.id, next: next.id, box, draw, find, leave: page.leave,
        enter: async (id = me.id) => { has("onEnter").onEnter(id, null); draw(); await settle(); draw(); },
        batch: (count: number) => { find("批次生成應用")!.onClick(); for (let i = 0; i < count; i += 1) draw().filter(n => n.props.className === "cp-batch-choice")[i].props.onClick(); return has("onConfirm"); },
        dialog: () => has("onConfirm"), device: () => has("devices").devices[0], error: () => draw().find(n => "debugRawOutput" in n.props)?.props.error as string | undefined,
    };
}

test("舊桌面還沒讀完：不先說沒有、也送不出生成；真的沒有才出現開始查看", async () => {
    let sent = 0;
    const engine = { generateCheckPhoneManifest: async () => { sent += 1; return { manifest: null, error: "沒寫成" }; } };
    const slow = later(), p = phone({ load: () => slow.wait, engine });
    await p.enter();
    assert.equal(p.find("開始查看"), undefined);
    assert.equal(p.find("重新整理")!.disabled, true);
    await p.find("重新整理")!.onClick();
    assert.equal(sent, 0);
    slow.done(p.box.now); await settle(); p.draw();
    assert.equal(p.find("重新整理")!.disabled, false);
    const none = phone({ desktop: { now: null }, engine });
    await none.enter(); await none.find("開始查看")!.onClick();
    assert.equal(sent, 1);
    assert.equal(none.error(), "沒寫成");
});

test("離開再開：上次按的寫完時，選角頁的解鎖和紅點跟著更新", async () => {
    const wait = later(), box = { now: null as any }, id = "reopen";
    const old = phone({ id, desktop: box, engine: { generateCheckPhoneManifest: () => wait.wait } });
    await old.enter(); const job = old.find("開始查看")!.onClick(); old.leave();
    const fresh = phone({ id, desktop: box }); fresh.draw(); await settle();
    assert.equal(fresh.device().unlocked, false);
    wait.done({ manifest: { characterId: id, topAppIds: ["notes"], dockAppIds: [], allAppIds: ["notes"] } }); await job;
    assert.equal(fresh.device().unlocked, true);

    const batch = later(), first = phone({ id, desktop: box, engine: { generateCheckPhoneAppBatch: () => batch.wait } });
    await first.enter(); const run = first.batch(1).onConfirm(); await settle(); first.leave();
    const again = phone({ id, desktop: box }); again.draw(); await settle();
    batch.done({ items: [{ appId: "notes", payload: { notes: [] } }] }); await run;
    assert.deepEqual(again.device().unread, ["notes"]);
});

test("批次生成：寫的時候關得掉；關了或離開後有沒寫好的，會說是哪個；視窗開著就在視窗裡說", async () => {
    const part = { items: [{ appId: "notes", payload: { notes: [] } }, { appId: "messages", error: "壞了" }] };
    const start = async () => { const wait = later(), p = phone({ engine: { generateCheckPhoneAppBatch: () => wait.wait } }); await p.enter(); const job = p.batch(2).onConfirm(); await settle(); return { p, job, wait }; };
    const closed = await start();
    closed.p.dialog().onCancel();
    assert.equal(closed.p.dialog(), undefined);
    closed.wait.done(part); await closed.job; closed.p.draw();
    assert.match(closed.p.error() ?? "", /已更新 1 個.*沒有更新/);
    // 退出去再進來，看過的說明不再跳一次
    closed.p.find("返回")!.onClick(); await closed.p.enter();
    assert.ok(!closed.p.error());

    const left = await start(); left.p.leave(); left.wait.done(part); await left.job;
    assert.match(tracker.takeCheckPhoneFailure(`${left.p.id}:batch`) ?? "", /沒有更新/);

    const open = await start(); open.wait.done(part); await open.job; open.p.draw();
    assert.ok(!open.p.error());
    assert.ok(open.p.draw().some(n => /沒有更新/.test(String(n.props.children))));
    const fine = await start(); fine.p.leave(); fine.wait.done({ items: part.items.slice(0, 1) }); await fine.job;
    assert.equal(tracker.takeCheckPhoneFailure(`${fine.p.id}:batch`), null);
});

test("手機桌面：上下滑不翻頁、返回收起設定、提示詞清空就是預設", async () => {
    const p = phone();
    await p.enter();
    const swipe = (x: number, y: number) => {
        const slider = () => p.draw().find(n => n.props.className === "cp-page-slider")!.props;
        slider().onTouchStart({ touches: [{ clientX: 150, clientY: 20 }] }); slider().onTouchEnd({ changedTouches: [{ clientX: x, clientY: y }] });
        return p.find("第 2 頁")!["aria-current"];
    };
    assert.deepEqual([swipe(105, 590), swipe(60, 40)], [undefined, "page"]);

    const edit = () => { p.find("查手機設定")!.onClick(); p.find("編輯雙語提示詞")!.onClick(); return p.draw().find(n => n.type === "textarea")!.props; };
    for (const [typed, want] of [["自己寫的規則", "自己寫的規則"], [" \n ", prompts.DEFAULT_CHECKPHONE_BILINGUAL_PROMPT]]) {
        edit().onChange({ target: { value: typed } }); p.find("儲存")!.onClick();
        assert.equal(edit().value, want);
        assert.equal(settings.loadCheckPhoneSettings().bilingualTranslationPrompt, want);
        p.find("取消")!.onClick();
    }
    p.find("查手機設定")!.onClick();
    assert.equal(p.find("查手機設定")!["aria-expanded"], true);
    p.find("返回")!.onClick(); await p.enter(p.next);
    assert.equal(p.find("查手機設定")!["aria-expanded"], false);
});

test("名字有特殊符號照原樣、同一個 App 只列一次、複製失敗會說", async () => {
    const line = localFn(APP, "formatHistoryContent", { checkPhoneUiLabel: config.checkPhoneUiLabel });
    assert.deepEqual([line("{{user}}看{{char}}", "$&"), line("{{user}}看{{char}}", "小明")], ["你看$&", "你看小明"]);
    const clean = localFn(APP, "sanitizeCheckPhoneAppIds", { isCheckPhoneAppId: config.isCheckPhoneAppId });
    assert.deepEqual(clean(["notes", "chat", "notes", "沒有這個"]), ["notes", "chat"]);

    const copy = async (writeText: () => Promise<void>) => {
        const card = mountFile("components/checkphone/checkphone-debug-error-card.tsx", "CheckPhoneDebugErrorCard", { "react-dom": { createPortal: (x: unknown) => x }, "@/lib/generate-error": { explainGenerateError: () => ({ title: "", text: "" }) } },
            { document: { body: {} }, navigator: { clipboard: { writeText } }, window: { setTimeout() { } } });
        const draw = () => card.render({ error: "壞了", debugRawOutput: "原文" });
        draw(); draw().find(n => n.props.children === "檢視原因")!.props.onClick();
        const button = () => draw().find(n => String(n.props.className).includes("cp-sync-error-copy"))!.props;
        await button().onClick();
        return button().children as string;
    };
    assert.match(await copy(async () => { throw new Error("被擋"); }), /^複製失敗/);
    assert.equal(await copy(async () => { }), "已複製");
});
