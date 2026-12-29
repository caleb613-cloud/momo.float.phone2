// 小紅書畫面：刪掉、隱藏、連點、切走之後的處理
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mountFile } from "./helpers/mount-file";
import * as e from "../../lib/xiaohongshu-engine";
import * as db from "../../lib/xiaohongshu-storage";
import * as m from "../../lib/xiaohongshu-memory";
import * as ids from "../../lib/xiaohongshu-comment-ids";
import * as types from "../../lib/xiaohongshu-types";
import * as digits from "../../lib/number-draft";
import * as bilingual from "../../lib/bilingual-text";
import { mergeXiaohongshuGenerated } from "../../lib/xiaohongshu-merge";

/* eslint-disable @typescript-eslint/no-explicit-any */
const SECTION = '<section className="xhs-app cp-xhs-module">';
const source = readFileSync("components/xiaohongshu/xiaohongshu-app.tsx", "utf8");
assert.ok(source.includes(SECTION));
const probed = join(mkdtempSync(join(tmpdir(), "xhs-")), "app.tsx");
writeFileSync(probed, source.replace(SECTION, SECTION.slice(0, -1) + " data-qa={Object.assign(__probe,{state,discoverNotes,profileNotes,shownNotifications,dmThreads,selectedNote,busy,openNote,setDraft,setTagInput,handlePublish,handleDeleteNote,handleDeleteComment,submitUserComment,handleGenerateDmReply,handleOpenDmThread,setDmDraft,setSelectedDmThreadId,handleOpenMessagePanel,setSelectedTab,setProfileTab,handleClearAllContent,generateCharacterActivityState,setReplyTarget,handleMentionCharacter,findMentionCharacterInText,formatNotificationPreview,getGenderClassName})}>"));

const note = (a: Record<string, unknown> = {}) => db.normalizeXiaohongshuNote({ id: "n", title: "茶", body: "喝茶", authorId: "user", authorName: "小滿", source: "user", ...a })!;
const com = (a: Record<string, unknown> = {}) => db.normalizeXiaohongshuComment({ id: "c", noteId: "n", authorName: "小滿", authorType: "user", authorId: "user", text: "嗨", ...a })!;
const named = () => com({ authorType: "character", authorId: "a", authorName: "晴", text: "舊地址" });
const notice = (v: Record<string, unknown> = {}) => db.makeXiaohongshuNotification({ type: "comment", actorName: "晴", noteId: "n", text: "舊地址", unread: true, ...v } as never);
const dm = (v: Record<string, unknown> = {}) => notice({ type: "dm", direction: "incoming", threadName: "晴", threadId: "dm:晴", ...v });
const account = (id: string) => ({ id, name: "晴", type: "character", followedAt: "2026-01-01T00:00:00Z" });
const gate = () => { let open!: (v: any) => void; const wait = new Promise<any>(r => { open = r; }); return { open, wait }; };
const reaction = { comment: "好啊", followedAuthor: true, liked: true, saved: true };

function rig(changes: any = {}, over: any = {}, hidden: string[] = [], chars: any[] = [{ id: "a", name: "晴" }, { id: "b", name: "雲" }]) {
    const p: any = {}, counted: string[] = [], timers: Array<() => void> = [];
    m.clearXiaohongshuProjectionEvents();
    const fresh = db.createDefaultXiaohongshuState();
    db.saveXiaohongshuState({ ...fresh, profile: { ...fresh.profile, nickname: "小滿" }, notes: [note()], settings: { ...fresh.settings, participantCharacterIds: ["a"], sendToCharacterProbability: 100 }, ...changes });
    const view = mountFile(probed, "XiaohongshuApp", {
        "@/lib/xiaohongshu-engine": { ...e, generateXiaohongshuNpcReplyToUserComment: async () => ({ comments: [] }), generateXiaohongshuNpcReactionForUserPost: async () => e.parseXiaohongshuNpcReaction("", "n"), generateXiaohongshuCharacterReactionToUserPost: async () => null, ...over },
        "@/lib/xiaohongshu-storage": db, "@/lib/xiaohongshu-types": types, "@/lib/xiaohongshu-comment-ids": ids, "@/lib/xiaohongshu-merge": { mergeXiaohongshuGenerated }, "@/lib/xiaohongshu-memory": m,
        "@/lib/xiaohongshu-character-profile": { resolveCharacterXiaohongshuDisplayName: (c: any) => c.name },
        "@/lib/character-storage": { loadCharacters: () => chars }, "@/lib/number-draft": digits, "@/lib/bilingual-text": bilingual,
        "@/lib/character-view": { hiddenIdsIn: () => hidden, isHiddenIn: (_: unknown, id: string) => hidden.includes(id), orderByCharacter: (x: any) => x },
        "@/components/ui/use-character-view": { useVisibleCharacters: (_: unknown, list: any[]) => list.filter(c => !hidden.includes(c.id)), useCharacterView: () => 0 },
        "@/lib/memory-storage": { incrementEventCounter: (id: string) => counted.push(id) }, "@/lib/memory-summarizer": { maybeRunSummarization: async () => { } },
    }, { __probe: p, window: { addEventListener() { }, removeEventListener() { }, clearTimeout: (i: number) => { timers[i - 1] = () => { }; }, setTimeout: (fn: () => void) => timers.push(fn), innerHeight: 660, requestAnimationFrame: () => 0, cancelAnimationFrame() { } } });
    let nodes: any[] = [];
    const render = () => { for (let i = 0; i < 3; i++) nodes = view.render({ onClose() { } }); };
    render();
    return {
        p, render, counted, timers, node: (match: (n: any) => boolean) => nodes.find(match),
        open(id = "n") { p.openNote(id); render(); },
        draft() { p.setDraft({ title: "秘密", body: "秘密地址", tags: [] }); render(); },
    };
}
const load = db.loadXiaohongshuState;
const events = () => m.loadXiaohongshuProjectionEntries("a");

test("發布後就把筆記刪了：不再叫角色、不留通知、粉絲和記憶", async () => {
    const g = gate(), seen: string[] = [];
    const { p, draft, render, counted } = rig({ notes: [] }, { generateXiaohongshuNpcReactionForUserPost: () => g.wait, generateXiaohongshuCharacterReactionToUserPost: async (id: string) => { seen.push(id); return reaction; } });
    draft(); const sent = p.handlePublish(); render();
    const id = p.state.notes[0].id; p.handleDeleteNote(id); render();
    g.open(e.parseXiaohongshuNpcReaction("#使用者筆記互動\n[新增關注]1\n[關注使用者1]路人", id)); await sent;
    assert.deepEqual([seen, load().notifications, load().socialGraph.followers, events(), counted], [[], [], [], [], []]);
});

test("角色回覆還沒到就刪了留言或整篇：不寫回去、不記、不交給網友", async () => {
    for (const whole of [false, true]) {
        const g = gate(), seen: string[] = [];
        const role = note({ source: "character", authorId: "a", authorName: "晴" });
        const { p, open, render, counted } = rig({ notes: [role] }, { generateXiaohongshuCharacterReplyToUserComment: () => g.wait, generateXiaohongshuNpcReplyToUserComment: async (_: unknown, c: any) => { seen.push(c.text); return { comments: [] }; } });
        open(); const sent = p.submitUserComment({ textOverride: "我家在石頭路" }); render();
        if (whole) p.handleDeleteNote("n"); else p.handleDeleteComment(p.selectedNote.comments[0]);
        render(); g.open(reaction); await sent;
        assert.deepEqual([load().notes.flatMap(n => n.comments), seen, events(), counted], [[], [], [], []]);
    }
});

test("角色逛首頁：不讀隱藏角色和清空掉的筆記；等的時候刪掉的不記", async () => {
    const run = async (mode: "hidden" | "clear" | "deleted") => {
        const g = gate(), seen: any[] = [];
        const rigged = rig({ notes: mode === "hidden" ? [note({ source: "character", authorId: "b", authorName: "雲" })] : [note()] }, { generateXiaohongshuCharacterActivity: (_: unknown, list: any[]) => { seen.push(...list); return g.wait; } }, ["b"]);
        const { p, render, counted } = rigged;
        if (mode === "clear") { p.handleClearAllContent(); render(); }
        const sent = p.generateCharacterActivityState(p.state, p.state.settings);
        if (mode === "deleted") p.handleDeleteNote("n");
        g.open({ comments: [{ noteId: "n", text: "我好喜歡", liked: false, saved: false }] }); await sent;
        return { seen, counted, events: events() };
    };
    assert.deepEqual((await run("hidden")).seen, []);
    assert.deepEqual((await run("clear")).seen, []);
    const deleted = await run("deleted");
    assert.deepEqual([deleted.events, deleted.counted], [[], []]);
});

test("隱藏的角色不會被叫來回留言", async () => {
    const seen: string[] = [];
    const { p, open, render } = rig({ notes: [note({ comments: [named()] })] }, { generateXiaohongshuCharacterReplyToUserComment: async (id: string) => { seen.push(id); return null; } }, ["a"]);
    open(); p.setReplyTarget(p.selectedNote.comments[0]); render();
    await p.submitUserComment({ textOverride: "地址" });
    assert.deepEqual(seen, []);
});

test("隱藏角色不擋同名網友私信；打開訊息頁不把藏起來的標成已讀", () => {
    assert.equal(rig({ notifications: [dm()] }, {}, ["a"]).p.dmThreads.length, 1);
    const { p } = rig({ notifications: [notice()] }, {}, ["a"]);
    p.handleOpenMessagePanel("comment");
    assert.ok(load().notifications[0].unread);
});

test("名字帶括號不會讓訊息頁壞掉；刪整串後我的評論分頁清掉", () => {
    assert.doesNotThrow(() => rig().p.formatNotificationPreview(notice({ actorName: "晴(" })));
    const fresh = db.createDefaultXiaohongshuState();
    const { p, render } = rig({ notes: [note({ comments: [named(), com({ id: "r", replyToCommentId: "c" })] })], userInteractions: { ...fresh.userInteractions, commentedNoteIds: ["n"] } });
    p.handleDeleteComment(named()); p.setProfileTab("comments"); render();
    assert.equal(p.profileNotes.length, 0);
});

test("刪筆記不把私信刪掉一半", () => {
    const { p } = rig({ notifications: [dm({ noteId: undefined, direction: "outgoing", text: "好的" }), dm()] });
    p.handleDeleteNote("n");
    assert.equal(load().notifications.length, 2);
});

test("離開對話後才到的私信仍是未讀", async () => {
    const g = gate();
    const { p, render } = rig({ notifications: [dm()] }, { generateXiaohongshuNpcDmReply: () => g.wait });
    p.setSelectedTab("messages"); render(); p.handleOpenDmThread(p.dmThreads[0]); render();
    p.setDmDraft("今天呢"); render();
    const sent = p.handleGenerateDmReply(p.dmThreads[0]);
    p.setSelectedDmThreadId(null); render();
    g.open({ messages: ["下雨"] }); await sent;
    assert.equal(load().notifications.find(n => n.text === "下雨")?.unread, true);
});

test("同一時間的私信、不同時區寫法的筆記，照實際先後排", () => {
    const createdAt = "2026-12-27T15:59:59.000Z";
    assert.equal(rig({ notifications: [dm({ text: "後發", createdAt }), dm({ text: "先發", createdAt })].map(n => ({ ...n, createdAt })) }).p.dmThreads[0].latest.text, "後發");
    assert.equal(rig({ notes: [note({ createdAt: "2026-12-27T23:59:59Z" }), note({ id: "b", createdAt: "2026-12-28T00:00:00+08:00" })] }).p.discoverNotes[0].id, "n");
});

test("機率 0 一定不叫角色；角色只按讚沒留言也算數", async () => {
    const calls: string[] = [];
    const fresh = db.createDefaultXiaohongshuState();
    const zero = rig({ settings: { ...fresh.settings, participantCharacterIds: ["a"], sendToCharacterProbability: 0 } }, { generateXiaohongshuCharacterReactionToUserPost: async (id: string) => { calls.push(id); return null; } });
    zero.draft(); const random = Math.random;
    try { Math.random = () => 0; await zero.p.handlePublish(); } finally { Math.random = random; }
    assert.deepEqual(calls, []);
    const only = rig({}, { generateXiaohongshuCharacterReactionToUserPost: async () => ({ ...reaction, comment: "", followedAuthor: false }) });
    only.draft(); await only.p.handlePublish();
    assert.equal(load().notes[0].likeCount, 1);
});

test("同名的兩位，點第二位就叫第二位", async () => {
    const calls: string[] = [];
    const { p, open, render } = rig({ socialGraph: { followers: [], following: [account("a"), account("b")] } }, { generateXiaohongshuCharacterMentionReply: async (id: string) => { calls.push(id); return null; } }, [], [{ id: "a", name: "晴" }, { id: "b", name: "晴" }]);
    open(); p.handleMentionCharacter("晴", "b"); render(); await p.submitUserComment();
    assert.deepEqual(calls, ["b"]);
});

test("電郵不當成提及；留言連按兩下只送一次", async () => {
    const { p } = rig({ socialGraph: { followers: [], following: [{ ...account("a"), name: "mail" }] } }, {}, [], [{ id: "a", name: "mail" }]);
    assert.equal(p.findMentionCharacterInText("回我 x@mail.com"), undefined);
    assert.equal(p.findMentionCharacterInText("找一下 @mail")?.id, "a");
    let calls = 0;
    const twice = rig({}, { generateXiaohongshuNpcReplyToUserComment: async () => { calls++; return { comments: [] }; } });
    twice.open();
    await Promise.all([twice.p.submitUserComment({ textOverride: "嗨" }), twice.p.submitUserComment({ textOverride: "嗨" })]);
    assert.equal(calls, 1);
    assert.equal(load().notes[0].comments.length, 1);
});

const videos = () => ({ notes: [1, 2].map(i => note({ id: `v${i}`, type: "video", createdAt: new Date(1_800_000_000_000 - i * 1000).toISOString() })) });
const touch = (y: number) => ({ touches: [{ clientX: 100, clientY: y }], changedTouches: [{ clientX: 100, clientY: y }], preventDefault() { } });

test("系統取消手勢不換片；滑到一半按返回不會又跳回影片", () => {
    const a = rig(videos());
    a.open("v1");
    const screen = () => a.node(n => n.props.onTouchCancel && n.props.onWheel)!.props;
    screen().onTouchStart(touch(400)); a.render(); screen().onTouchMove(touch(300)); a.render(); screen().onTouchCancel(touch(300)); a.render();
    a.timers.forEach(run => run()); a.render();
    assert.equal(a.p.selectedNote.id, "v1");
    screen().onWheel({ deltaY: 80, deltaX: 0, preventDefault() { } }); a.render();
    a.node(n => n.props["aria-label"] === "返回")!.props.onClick(); a.render();
    a.timers.forEach(run => run()); a.render();
    assert.equal(a.p.selectedNote, null);
});

test("性別 female 只亮一項", () => {
    const fresh = db.createDefaultXiaohongshuState();
    const a = rig({ profile: { ...fresh.profile, gender: "female" } });
    a.node(n => n.props.className === "xhs-profile-edit-gender");
    const male = source.match(/className=\{(\/男[^/]*\/i)\.test/)![1];
    assert.equal(new RegExp(male.slice(1, -2), "i").test("female"), false);
    assert.equal(new RegExp(male.slice(1, -2), "i").test("male"), true);
});

test("標題和標籤：離上限遠沒有提示；快到、到了、超過各有說明，超過不能發布也不截掉", async () => {
    const { p, render, node } = rig({ notes: [] });
    p.setSelectedTab("home"); node(n => n.props["aria-label"] === "發布" || n.props.className?.includes?.("cp-xhs-tab-publish"))!.props.onClick(); render();
    const nodes = () => ({ hints: hints(), blocked: node(n => n.props.className === "xhs-publish-submit-btn")!.props.disabled });
    const hints = () => { const list: string[] = []; node(n => { if (n.props.className === "menu-desc") list.push(n.props.children); return false; }); return list; };
    const type = (title: string, tags = "") => { p.setDraft({ title, body: "", tags: [] }); p.setTagInput(tags); render(); return nodes(); };
    assert.deepEqual(type("字".repeat(69), "一 二 三 四"), { hints: [], blocked: false });
    assert.deepEqual(type("字".repeat(77)), { hints: ["標題還能打 3 字"], blocked: false });
    assert.deepEqual(type("🌸".repeat(80)), { hints: ["標題已經 80 字，到上限了"], blocked: false });
    assert.deepEqual(type("茶", "一,二，三、四 #五"), { hints: ["標籤還能加 1 個"], blocked: false });
    assert.deepEqual(type("茶", "一 二 三 四 五 六 六"), { hints: ["標籤已經 6 個，到上限了"], blocked: false });
    assert.deepEqual(type("茶", "字".repeat(18)), { hints: ["標籤「字字字字字字…」已經 18 字，到上限了"], blocked: false });
    for (const [title, tags, hint] of [["字".repeat(82), "", "標題最多 80 字，超過 2 字，刪短才能發布"], ["茶", "一 二 三 四 五 六 七", "標籤最多 6 個，多了 1 個，刪掉才能發布"], ["茶", "字".repeat(19), "標籤「字字字字字字…」最多 18 字，超過 1 字，刪短才能發布"]]) {
        assert.deepEqual(type(title, tags), { hints: [hint], blocked: true });
        await p.handlePublish(); render();
        assert.equal(load().notes.length, 0);
    }
    type("字".repeat(80), "一 二 三 四 五 " + "六".repeat(18)); await p.handlePublish();
    assert.equal(load().notes[0].title.length, 80);
    assert.equal(load().notes[0].tags.join().length, 5 + 5 + 18);
});

test("同一瞬間按兩次發布：只發一篇、只叫一次路人", async () => {
    let calls = 0;
    const { p, render } = rig({ notes: [] }, { generateXiaohongshuNpcReactionForUserPost: async (n: any) => { calls++; return e.parseXiaohongshuNpcReaction("#使用者筆記互動\n[評論1作者]路人\n[評論1內容]想去", n.id); } });
    p.setDraft({ title: "茶", body: "", tags: [] }); render();
    await Promise.all([p.handlePublish(), p.handlePublish()]);
    assert.deepEqual([calls, load().notes.length], [1, 1]);
});

test("刪留言：那則和底下回覆的通知一起刪，別則、別篇、沒編號的、讚和私信都留著", () => {
    const reply = com({ id: "r", replyToCommentId: "c" }), other = com({ id: "o" });
    const { p } = rig({ notes: [note({ comments: [named(), reply, other] }), note({ id: "m", comments: [com({ noteId: "m" })] })], notifications: [
        notice({ commentId: "c" }), notice({ commentId: "r" }), notice({ commentId: "o", text: "別則" }), notice({ noteId: "m", commentId: "c", text: "別篇" }),
        notice({ text: "舊的" }), notice({ type: "like", text: "讚" }), notice({ type: "follow", text: "關注" }), dm({ text: "私信" }),
    ] });
    p.handleDeleteComment(named());
    assert.deepEqual(load().notifications.map(n => n.text), ["別則", "別篇", "舊的", "讚", "關注", "私信"]);
});

test("角色和網友的留言通知都記得是哪一則；存了再讀還在", async () => {
    const { p, render } = rig({ notes: [] }, {
        generateXiaohongshuNpcReactionForUserPost: async (n: any) => e.parseXiaohongshuNpcReaction("#使用者筆記互動\n[評論1作者]路人\n[評論1內容]想去", n.id),
        generateXiaohongshuCharacterReactionToUserPost: async () => ({ ...reaction, thread: [{ number: 1, authorName: "阿土", text: "帶我" }] }),
    });
    p.setDraft({ title: "茶", body: "", tags: [] }); render();
    await p.handlePublish();
    const notices = load().notifications.filter(n => n.type === "comment"), comments = load().notes[0].comments;
    assert.equal(notices.length, 3);
    for (const n of notices) assert.equal(comments.find(c => c.id === n.commentId)?.text, n.text);
});
