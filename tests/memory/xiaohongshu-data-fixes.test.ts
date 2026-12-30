// 小紅書：讀檔、解析、配號、合併和記憶紀錄的小邏輯錯
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as e from "../../lib/xiaohongshu-engine";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";
import * as db from "../../lib/xiaohongshu-storage";
import * as m from "../../lib/xiaohongshu-memory";
import { planXiaohongshuCommentIds, toGeneratedCommentRef } from "../../lib/xiaohongshu-comment-ids";
import { mergeXiaohongshuGenerated as merge } from "../../lib/xiaohongshu-merge";

const note = (a: Record<string, unknown> = {}) => db.normalizeXiaohongshuNote({ id: "n", title: "茶", body: "喝茶", authorId: "user", authorName: "小滿", source: "user", ...a })!;
const com = (a: Record<string, unknown> = {}) => db.normalizeXiaohongshuComment({ id: "c", noteId: "n", authorName: "小滿", authorType: "user", authorId: "user", text: "嗨", ...a })!;
const feed = (s: string) => e.parseXiaohongshuNpcFeed("#首頁筆記1\n[作者]山\n[正文]雨\n" + s).homeNotes[0];
const reload = (patch: Record<string, unknown>) => { db.saveXiaohongshuState({ ...db.createDefaultXiaohongshuState(), ...patch } as never); return db.loadXiaohongshuState(); };
const state = (n: ReturnType<typeof note>) => ({ ...db.createDefaultXiaohongshuState(), notes: [n] });
const who = (id: string, name = "晴") => ({ id, name }) as never;
const liked = { comment: "", liked: true, saved: true, followedAuthor: false };

test("數字：全形、1萬2000、2千300、英文單位詞", () => {
    for (const [raw, want] of [["１，２００", 1200], ["1萬2000", 12000], ["2千300", 2300], ["12 likes", 12], ["1萬2", 12000], ["1.2萬", 12000], ["3k", 3000], ["1萬2千", 12000]] as const) {
        assert.equal(feed("[點讚]" + raw).likeCount, want, raw);
        assert.equal(note({ likeCount: raw }).likeCount, want, raw);
    }
    assert.equal(db.normalizeXiaohongshuSettings({ sendToCharacterProbability: "xyz" }).sendToCharacterProbability, 60);
    assert.equal(db.normalizeXiaohongshuSettings({ sendToCharacterProbability: "５０" }).sendToCharacterProbability, 50);
    for (const [raw, want] of [["１２", 12], ["1萬2千", 12000]] as const)
        assert.equal(reload({ notifications: [{ type: "like", actorName: "山", text: `山等${raw}人讚了你的筆記` }] }).notifications[0].count, want);
});

test("存了再讀：自己寫的提示詞、清空的簽名、長私信都照原樣；舊出廠提示詞照樣換新", () => {
    const settings = db.createDefaultXiaohongshuState().settings;
    assert.equal(reload({ settings: { ...settings, npcFeedPrompt: "只生成 #首頁筆記1" } }).settings.npcFeedPrompt, "只生成 #首頁筆記1");
    assert.equal(reload({ settings: { ...settings, npcFeedPrompt: "你正在生成一個仿小紅書首頁內容流。\n請輸出 6 條 #首頁筆記。" } }).settings.npcFeedPrompt, settings.npcFeedPrompt);
    assert.equal(reload({ profile: { ...db.createDefaultXiaohongshuState().profile, signature: "" } }).profile.signature, "");
    const text = "甲".repeat(700);
    assert.equal(reload({ notifications: [{ type: "dm", direction: "outgoing", actorName: "我", text }] }).notifications[0].text, text);
});

test("截字不把表情切半；自己打的反斜線 n 不變成換行", () => {
    const profile = db.createDefaultXiaohongshuState().profile;
    const body = "甲".repeat(2999) + "😀";
    assert.equal(db.createUserXiaohongshuNote({ title: "茶", body, tags: [] }, profile).body, body);
    assert.equal(db.makeXiaohongshuComment({ ...com(), text: "甲".repeat(599) + "😀" }).text, "甲".repeat(599) + "😀");
    assert.doesNotMatch(db.createUserXiaohongshuNote({ title: "", body: "甲".repeat(23) + "🤣", tags: [] }, profile).title, /[\uD800-\uDFFF]/u);
    const typed = String.raw`C:\notes`;
    const made = db.createUserXiaohongshuNote({ title: "路徑", body: typed, tags: [] }, profile);
    assert.equal(reload({ notes: [made] }).notes[0].body, typed);
    assert.equal(note({ source: "npc", body: String.raw`一\n二` }).body, "一\n二");
    assert.equal(note({ commentCount: 0, comments: [com()] }).commentCount, 1);
});

test("解析：內文的 #話題、[表情]、換行的描述與角色回覆、空正文", () => {
    assert.equal(feed("#海邊\n很冷\n[點讚]20").likeCount, 20);
    assert.ok(feed("[笑]今天有雨").body.includes("今天有雨"));
    assert.equal(e.parseXiaohongshuNpcFeed("#影片1\n[正文]風\n[影片描述]第一幕\n第二幕").videoNotes[0].videoDescription, "第一幕\n第二幕");
    assert.equal(e.parseXiaohongshuCharacterReaction("#角色互動\n[評論]我會去\n才怪\n[點讚]是").comment, "我會去\n才怪");
    assert.equal(e.parseXiaohongshuNpcFeed("#首頁筆記1\n[正文]\n[內容]雨").homeNotes[0]?.body, "雨");
    assert.equal(feed("[已收藏]是").saved, false);
    const six = Array.from({ length: 6 }, (_, i) => `#首頁筆記${i + 1}\n[正文]文${i}`).join("\n");
    assert.equal(e.parseXiaohongshuNpcFeed("#首頁筆記0\n" + six).homeNotes.length, 6);
    for (const bad of ["{}", "null", "<html>bad gateway</html>"]) assert.deepEqual(e.parseXiaohongshuNpcDmReply(bad).messages, [], bad);
});

test("網友互動：本人不冒充網友、人數是 0 就不列名字", () => {
    const r = e.parseXiaohongshuNpcReaction("#使用者筆記互動\n[點讚]1\n[點讚使用者1]小滿\n[收藏]1\n[收藏使用者1]小滿\n[新增關注]1\n[關注使用者1]小滿\n#私信1\n[名稱]小滿\n[正文]你好", "n", ["小滿"]);
    assert.deepEqual([r.recentLikeNames, r.recentSaveNames, r.followerNames, r.directMessages], [[], [], [], []]);
    const nr = (s: string) => e.parseXiaohongshuNpcReaction("#使用者筆記互動\n" + s, "n");
    assert.deepEqual(nr("[新增關注]0\n[關注使用者1]山").followerNames, []);
    assert.deepEqual(nr("[新增關注]1\n[關注使用者1]山\n[關注使用者2]水").followerNames, ["山"]);
    assert.deepEqual(nr("[關注使用者1]山").followerNames, ["山"]);
    assert.deepEqual(nr("[點讚]0\n[點讚使用者1]山").recentLikeNames, []);
});

test("按讚收藏按人算：同名兩人各算一次，同一人不重算、不重發通知", () => {
    const first = e.applyCharacterReaction(note(), who("a"), liked).note;
    assert.equal(e.applyCharacterReaction(first, who("b"), liked).note.likeCount, 2);
    assert.deepEqual(e.applyCharacterReaction(first, who("a"), liked).notifications, []);
    const names = ["晴", "雨", "雲", "晴"];
    assert.equal(names.reduce((n, name) => e.applyCharacterReaction(n, who(name, name), liked).note, note()).saveCount, 3);
    const long = who("x", "雲".repeat(25));
    assert.equal(e.applyCharacterReaction(e.applyCharacterReaction(note(), long, liked).note, long, liked).note.likeCount, 1);
    assert.equal(reload({ notes: [first] }).notes[0].likeCount, e.applyCharacterReaction(reload({ notes: [first] }).notes[0], who("a"), liked).note.likeCount);
});

const more = (text: string, n = note()) => e.applyNpcMoreComments(n, { comments: [{ authorName: "雲", text }] });

test("合併：兩批同號都留、回覆已刪留言的不留、時間不倒退、最近名字放前面", () => {
    const both = merge(state(note()), state(more("風")), state(more("雨"))).notes[0];
    assert.deepEqual(both.comments.map(c => c.text).sort(), ["雨", "風"].sort());
    assert.equal(new Set(both.comments.map(c => c.id)).size, 2);
    assert.equal(both.commentCount, 2);
    assert.equal(merge(state(more("風")), state(more("風")), state(more("風"))).notes[0].comments.length, 1);
    const mine = note({ comments: [com()] });
    const replied = e.applyNpcCommentReply(mine, { comments: [{ authorName: "山", text: "雨" }] }, "c").note;
    const gone = merge(state(mine), state(replied), state(note())).notes[0];
    assert.deepEqual([gone.comments.length, gone.commentCount], [0, 0]);
    const t = "2028-02-29T23:59:59Z";
    assert.equal(merge(state(note()), state({ ...more("風"), updatedAt: "2027-12-31T23:59:59Z" }), state(note({ updatedAt: t }))).notes[0].updatedAt, t);
    const two = note({ recentLikeNames: ["甲", "乙"], likeCount: 2 });
    assert.deepEqual(merge(state(two), state(e.applyCharacterReaction(two, who("a"), liked).note), state(two)).notes[0].recentLikeNames, ["晴", "甲"]);
});

test("配號：回覆不成環、同一網友同一個編號", () => {
    const loop = planXiaohongshuCommentIds("n", [], [1, 2].map(i => ({ localNumber: i, replyToCommentId: toGeneratedCommentRef(3 - i) })));
    assert.ok(loop.some(item => !item.replyToCommentId));
    const npc = e.applyNpcCommentReply(note({ comments: [com()] }), { comments: [{ authorName: "雲", text: "雨" }] }, "c").note.comments[1];
    assert.equal(npc.authorId, more("雨").comments[0].authorId);
});

test("看得到影片內容", () => {
    const v = note({ type: "video", videoDescription: "船靠岸" });
    assert.match(e.formatXiaohongshuFeedContext([v]), /船靠岸/);
    assert.match(e.formatXiaohongshuCommentContext(v, com()), /船靠岸/);
});

const event = (extra: Record<string, unknown> = {}) => ({ characterId: "a", characterName: "晴", note: note(), comment: com({ authorType: "character", authorId: "a", authorName: "晴" }), ...extra }) as never;
const events = (afterTimestamp?: string) => m.loadXiaohongshuProjectionEntries("a", { afterTimestamp });

test("沒關注的角色，記憶裡不寫明那是使用者的帳號；關注後照寫", () => {
    reload({});
    m.clearXiaohongshuProjectionEvents();
    m.recordXiaohongshuCommentEvent(event());
    m.recordXiaohongshuReplyEvent(event({ targetComment: com(), comment: com({ id: "r", authorType: "character", authorId: "a", authorName: "晴" }) }));
    for (const item of events()) assert.doesNotMatch(item.content, /使用者的小紅書帳號/);
    reload({ socialGraph: { following: [], followers: [{ type: "character", id: "a", name: "晴" }] } });
    m.recordXiaohongshuCommentEvent(event());
    assert.ok(events().some(item => /使用者的小紅書帳號/.test(item.content)));
});

test("刪一篇的記憶不連到別篇；時間照實際先後；截字不切半", () => {
    m.clearXiaohongshuProjectionEvents();
    const post = (extra: Record<string, unknown>) => m.recordXiaohongshuPostEvent({ characterId: "a", characterName: "晴", note: note({ source: "character", ...extra }) });
    post({ id: "1234", body: "索引 noteId:1234" });
    m.deleteXiaohongshuProjectionEventsForNote("123");
    assert.equal(events().length, 1);
    m.clearXiaohongshuProjectionEvents();
    post({ createdAt: "2028-02-29T23:59:59Z" });
    assert.equal(events("2028-03-01T00:01:00+08:00").length, 1);
    m.clearXiaohongshuProjectionEvents();
    post({ body: "甲".repeat(499) + "😀" });
    assert.doesNotMatch(events()[0].content, /[\uD800-\uDFFF]/u);
});

test("舊筆記名單上的人還沒有編號：別人先讚過之後，他再讚不重算、不重發通知；重開也一樣", () => {
    const old = note({ likeCount: 1, saveCount: 1, recentLikeNames: ["澈"], recentSaveNames: ["澈"] });
    const kept = structuredClone(old);
    const second = reload({ notes: [e.applyCharacterReaction(old, who("b", "林"), liked).note] }).notes[0];
    assert.deepEqual(old, kept);
    assert.equal(second.likeCount, 2);
    const again = e.applyCharacterReaction(second, who("a", "澈"), liked);
    assert.deepEqual([again.note.likeCount, again.note.saveCount, again.notifications.length], [2, 2, 0]);
    // 名單上那位認出來以後，另一位同名的照樣另算一次
    const twin = e.applyCharacterReaction(again.note, who("c", "澈"), liked).note;
    assert.deepEqual([twin.likeCount, twin.saveCount], [3, 3]);
    assert.equal(e.applyCharacterReaction(twin, who("a", "澈"), liked).note.likeCount, 3);
});

test("整份存檔壞掉：第一次存之前原文先另存，沒存好就不蓋；只是讀不會寫", async () => {
    const KEY = "ai_phone_xiaohongshu_state_v1", COPY = "ai_phone_xiaohongshu_unreadable_v1";
    for (const bad of ['{"notes":[{"id"', "[]", '"x"', '{"notes":{}}', '{"notes":[],"notifications":"x"}']) {
        kvSet(KEY, bad);
        const before = db.loadXiaohongshuState();
        assert.equal(kvGet(COPY), null);
        // 測試環境沒有 IndexedDB：另存一定失敗
        db.saveXiaohongshuState({ ...before, notes: [note({ title: "新的" })] });
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal(kvGet(KEY), bad);
        assert.equal(db.loadXiaohongshuState().notes[0].title, "新的");
        assert.ok(Object.values(JSON.parse(kvGet(COPY)!)).includes(bad));
        kvRemove(COPY);
    }
    kvRemove(KEY);
    reload({ notes: [note()] });
    assert.equal(kvGet(COPY), null);
});
