// 查錯「高」的一批：手記、時光信、朋友圈、攻略本、劇情、夢境。等的時候改掉的、換掉的、刪掉的不照舊的寫回；相反的事不當成同一件。
import Dexie from "dexie";
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { addChatContact, pushChatMessage, retractChatMessage, saveChatContacts } from "../../lib/chat-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { generateDiaryEntryForCharacter } from "../../lib/diary-entry-engine";
import * as diary from "../../lib/diary-entry-utils";
import * as diaryStore from "../../lib/diary-entry-storage";
import type { DiaryEntry } from "../../lib/diary-entry-types";
import { generateDream, loadDreams } from "../../lib/dream-theatre";
import * as future from "../../lib/future-letters";
import * as moments from "../../lib/moments-engine";
import * as momentStore from "../../lib/moments-storage";
import { loadBindingConfig, saveBindingConfig, saveWorldBooks } from "../../lib/settings-storage";
import * as file from "../../lib/story-file";
import * as story from "../../lib/story-storage";
import * as world from "../../lib/story-world";
import { isClearRefusal, refusalStands, saysTogether } from "../../lib/strategy-book";

// 圖片快取走 Dexie，測試環境沒有：當成裡面是空的
const table = Object.getPrototypeOf((new Dexie("stub") as unknown as { Table: { prototype: object } }).Table.prototype) as Record<string, unknown>;
table.get = async () => undefined;

const ticks = async (n = 3) => { for (let i = 0; i < n; i += 1) await Promise.resolve(); };
const until = async (done: () => boolean) => { for (let i = 0; i < 200 && !done(); i += 1) await new Promise(r => setTimeout(r, 10)); };
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
let n = 0;
const id = () => `q${++n}`;

// ── 手記 ──
const page = (characterId: string, over: Partial<DiaryEntry> = {}) => ({ id: "d1", characterId, characterName: "阿澈", title: "日常", dateLabel: "", mood: "", weather: "", tags: [], body: "摘草莓", blocks: [], trigger: "manual", createdAt: ago(600), updatedAt: "", ...over }) as DiaryEntry;
const parse = (value: object) => diary.parseDiaryEntryContent(JSON.stringify(value));

test("DX01 找記憶的時候收回的話，不再拿來觸發世界書", async () => {
    for (const back of [false, true]) {
        const { id: a, sid } = newChar();
        saveWorldBooks([{ id: "w", name: "書", entries: [{ uid: 1, id: "e", key: "飛砂路", keysecondary: [], content: "路口有一座藍色鐘塔", comment: "", constant: false, enabled: true, disable: false, order: 1, position: 0, depth: 4, probability: 100 }] }] as never);
        const bind = loadBindingConfig(); saveBindingConfig({ ...bind, globalDefaults: { ...bind.globalDefaults, worldBookIds: ["w"] } });
        const said = pushChatMessage({ sessionId: sid, role: "user", content: "我在飛砂路三十號" } as never);
        setModel(() => JSON.stringify({ body: "寫好了" }));
        const writing = generateDiaryEntryForCharacter(a, []); await ticks();
        if (back) retractChatMessage(said.id);
        await writing; saveWorldBooks([]);
        assert.equal(calls[0].includes("藍色鐘塔"), !back);
    }
});

test("DX02 找記憶的時候改過的日記，送出去的是改好的", async () => {
    const { id: a } = newChar(); diaryStore.saveDiaryEntries([page(a)]);
    setModel(() => JSON.stringify({ body: "寫好了" }));
    const writing = generateDiaryEntryForCharacter(a, diaryStore.loadDiaryEntries()); await ticks();
    diaryStore.saveDiaryEntries([page(a, { body: "改去買花" })]); await writing;
    assert.doesNotMatch(calls[0], /摘草莓/); assert.match(calls[0], /改去買花/);
});

test("DX04 分段跟正文說的相反，照正文；一致的、只是換寫法的照原本的分段", () => {
    const shown = (value: object) => JSON.stringify(diary.readableDiaryBlocks(parse(value)));
    assert.match(shown({ body: "小滿沒有答應", blocks: ["小滿答應"] }), /沒有答應/);
    assert.doesNotMatch(shown({ body: "小滿答應了。", blocks: ["小滿沒答應了。"] }), /沒答應/);
    for (const value of [{ body: "小滿沒有答應", blocks: [{ type: "quote", text: "小滿沒有答應" }] }, { body: "我沒去買菜，心情還行", blocks: ["沒去買菜", { type: "todo", items: ["買蔥"] }] }, { body: "她答應了", blocks: [{ type: "correction", text: "她沒答應", replacement: "她答應了" }] }]) {
        const entry = parse(value); assert.deepEqual(diary.readableDiaryBlocks(entry), entry.blocks);
    }
});

test("DX05 只劃掉、沒寫新字的，不當成他寫下的事；畫面上照樣看得到劃掉的字", () => {
    const entry = parse({ blocks: [{ type: "correction", text: "她答應了" }, "我應該再問問"] });
    assert.equal(entry.body, "我應該再問問"); assert.equal(entry.title, "我應該再問問");
    assert.deepEqual(diary.readableDiaryBlocks(entry), entry.blocks);
    assert.equal(parse({ blocks: [{ type: "correction", text: "週六", replacement: "週日" }] }).body, "週日");
    // 整篇都是劃掉的：存得起來，看得出是劃掉的
    assert.equal(parse({ blocks: [{ type: "correction", text: "她答應了" }] }).body, "（劃掉）她答應了");
});

// ── 時光信 ──
const slow = (characterId: string, over: Partial<future.FutureLetter> = {}): future.FutureLetter => ({ id: "x", characterId, writtenAt: ago(3 * 24 * 60), title: "慢信", body: "給他的信", deliverOn: "2024-02-28", delivered: true, deliveredAt: ago(24 * 60), from: "user", replyPending: true, ...over });
const letters = () => future.loadFutureLetters();

test("TX05 續寫的時候同一個編號換成別人的信：接下來的字不貼過去；沒換的照樣接上", async () => {
    for (const swapped of [true, false]) {
        const { id: a } = newChar(), half = { replyPending: false, reply: "早安", replyCut: true as const };
        future.saveFutureLetters([slow(a, half)]);
        setModel(() => { if (swapped) future.saveFutureLetters([slow("乙", { ...half, body: "新信" })]); return "今天的日記寫到海邊"; });
        await future.finishSlowLetterReply("x");
        assert.equal(calls.length, 1); assert.equal(letters()[0].reply!.includes("海邊"), !swapped);
    }
});

test("TX09 找記憶的時候同一個編號換成別的信：不送、不記到新的那封；寫回來前換掉也不寫進去", async () => {
    const { id: a } = newChar(); setModel(() => "回信");
    future.saveFutureLetters([slow(a)]);
    const writing = future.writeSlowLetterReply("x"); await ticks(); future.saveFutureLetters([slow("乙", { body: "別封" })]); await writing;
    assert.deepEqual([calls.length, letters()[0].replyTries ?? 0], [0, 0]);
    future.saveFutureLetters([slow(a, { id: "y" })]);
    setModel(() => { future.saveFutureLetters([slow("乙", { id: "y", body: "別封" })]); return "回信"; });
    await future.writeSlowLetterReply("y");
    assert.deepEqual([letters()[0].replyDraft, letters()[0].reply, letters()[0].replyPending], [undefined, undefined, true]);
});

test("TX06 一封日期壞掉的回信不擋別封", () => {
    const { id: a } = newChar(), ready = { replyPending: false, replyDueAt: ago(5) };
    future.saveFutureLetters([slow(a, { ...ready, id: "bad", deliveredAt: "?", deliverOn: "2025-02-29", replyDueAt: "?", replyDraft: "舊稿" }), slow(a, { ...ready, id: "good", replyDraft: "新稿" })]);
    assert.doesNotThrow(() => future.postDueReplies());
    assert.deepEqual(letters().map(l => l.reply), ["舊稿", "新稿"]);
});

// ── 朋友圈 ──
test("FX08 等留言的時候她改了貼文：寫到改掉的字才不放、留著可以重新生成；只改標點、沒寫到的照放", async () => {
    for (const [after, said, kept] of [["我回家了", "海路八號嗎？", false], ["我家在海路八號！", "海路八號嗎？", true], ["我回家了", "早點休息", true]] as const) {
        const { id: a } = newChar(); saveChatContacts([]); addChatContact(a);
        momentStore.saveMomentsConfig({ ...momentStore.DEFAULT_MOMENTS_CONFIG, likeProb: 0 }); momentStore.savePendingReactions([]);
        momentStore.saveMomentPosts([]);
        const post = momentStore.addMomentPost({ authorType: "user", authorId: "user", content: "我家在海路八號", visibility: [a] })!;
        setModel(() => { momentStore.updateMomentPost(post.id, { content: after }); return said; });
        momentStore.addPendingReaction({ type: "ai_comment", postId: post.id, characterId: a, fireAt: Date.now() - 1 });
        moments.startMomentsService(); moments.stopMomentsService();
        await until(() => momentStore.loadPendingReactions().every(task => task.failed)); await new Promise(r => setTimeout(r, 5));
        assert.equal(momentStore.loadMomentComments(post.id).length, kept ? 1 : 0); assert.equal(calls.length, 1, "不自己重送");
        const failed = moments.failedMomentReactions(post.id); assert.equal(failed.length, kept ? 0 : 1);
        if (kept) continue;
        setModel(() => "路上小心"); await moments.retryMomentReaction(failed[0].id);
        assert.deepEqual(momentStore.loadMomentComments(post.id).map(c => c.content), ["路上小心"]);
    }
});

test("FX08 等回覆的時候她改了留言：照舊留言寫的回覆不放上去", async () => {
    const { id: a } = newChar(); saveChatContacts([]); addChatContact(a); momentStore.savePendingReactions([]);
    const post = { id: id(), authorType: "character", authorId: a, content: "在海邊", visibility: [a], likes: [], createdAt: ago(60) };
    momentStore.saveMomentPosts([post as never]);
    const mine = momentStore.addMomentComment({ postId: post.id, authorType: "user", authorId: "user", content: "我住海路八號" })!;
    setModel(() => { momentStore.updateMomentComment(mine.id, { content: "好漂亮" }); return `[回覆 "我住海路八號"]海路八號很近[/回覆]`; });
    momentStore.addPendingReaction({ type: "character_reply", postId: post.id, characterId: a, fireAt: Date.now() - 1, triggeringCommentIds: [mine.id] });
    moments.startMomentsService(); moments.stopMomentsService();
    await until(() => momentStore.loadPendingReactions().every(task => task.failed)); await new Promise(r => setTimeout(r, 5));
    assert.equal(calls.length, 1); assert.deepEqual(momentStore.loadMomentComments(post.id).map(c => c.content), ["好漂亮"]);
});

// ── 攻略本 ──
test("SX01、02、04 拒絕之後的抱歉、道謝、答應幫忙，不算改口；真的改口照樣算", () => {
    const no = "我不想跟你交往。";
    for (const after of ["抱歉，再見。", "謝謝你喜歡我，再見。", "我願意跟你一起搬書。", "我願意跟你做朋友。"]) assert.equal(refusalStands([no, after]), true, after);
    for (const after of ["我抱住你。", "謝謝你喜歡我，我也喜歡你。", "我願意跟你一起走下去。", "我願意跟你在一起。", "我願意。"]) assert.equal(refusalStands([no, after]), false, after);
    assert.equal(isClearRefusal(`${no}我願意跟你一起搬書。`), true);
    for (const said of [`${no}才怪，我願意跟你在一起。`, `以前說過${no}現在我願意和你一起生活。`]) assert.equal(isClearRefusal(said), false, said);
});

test("SX03、05 希望天晴、不久後，不影響後面寫死的在一起；真的沒在一起的照放行", () => {
    const says = (text: string) => saysTogether({ title: "河邊", text, comment: "晚安。" });
    for (const text of ["大家都希望天晴，兩人正式交往了。", "兩人不久後正式交往了。"]) assert.equal(says(text), true, text);
    for (const text of ["他希望有一天，兩人在一起了。", "他希望兩人正式交往了。", "兩人沒有正式交往，不久後各自回家。", "兩人不久後沒有在一起了。"]) assert.equal(says(text), false, text);
});

// ── 劇情 ──
const ops = (block: string, shown: file.StoryFileItem[] = []) => file.parseStoryFileOps(block, shown, id);
const items = (block: string) => file.buildStoryFile([{ role: "assistant", fileOps: ops(block) }]);

test("RX01、02、09 省略 0 的小數不當成第 1 條；No.1、「1.」照認", () => {
    const shown = items("說過｜週六去看海");
    for (const bad of ["更新｜.1｜取消", "更新｜．１｜取消"]) assert.equal(ops(bad, shown).length, 0, bad);
    for (const ok of ["更新｜1｜取消", "更新｜No.1｜取消", "更新｜1.｜取消", "更新｜第１條｜取消"]) assert.equal(ops(ok, shown).length, 1, ok);
    const open = world.buildStoryWorld([{ id: "m", role: "assistant", createdAt: ago(1), worldOps: world.parseStoryWorldOps("未了｜借錢｜一百", [], id) } as never]).items;
    assert.deepEqual(["結束｜.1", "結束｜．１", "結束｜1"].map(line => world.parseStoryWorldOps(line, open, id)[0].t), ["check", "check", "end"]);
});

test("RX05 還沒答應和答應了是兩件事；還沒了結的事照舊看成同一件", () => {
    assert.equal(items("說過｜他還沒答應週六去看海\n說過｜他答應週六去看海").length, 2);
    assert.equal(items("說過｜他還沒答應週六去看海\n說過｜他還沒答應週六一起去看海").length, 1);
    assert.equal(file.sameStoryThing("還沒把傘還給他", "把傘還給他"), true);
});

const chapter = (over: object) => { const { id: a } = newChar(), s = story.createOrGetStorySession(a); return { a, s, m: story.pushStoryMessage({ sessionId: s.id, role: "assistant", rawContent: "他答應去海邊。", ...over }) }; };

test("RY06 正文改成沒答應，記憶不再記成答應；改錯字照用原本的摘要", () => {
    const remembered = (next: string) => { const { a, m } = chapter({ rawContent: "他在窗邊答應去海邊。", storySummary: "答應去海邊" }); story.editStoryMessage(m.id, next); return story.loadStoryProjectionEntries(a)[0].content; };
    assert.match(remembered("他在窗邊沒答應去海邊。"), /沒答應/); assert.match(remembered("他在窗邊沒有正式答應去海邊。"), /沒有正式答應/);
    assert.match(remembered("他坐在窗邊笑著答應去海邊了。"), /）答應去海邊$/);
});

test("RY07 正文改掉的承諾、地點不再算數，存著不刪；改回來照常；只改幾個字的照舊", () => {
    const { s, m } = chapter({ fileOps: [{ t: "add", id: "p", kind: "said", text: "他答應去海邊" }], worldOps: [{ t: "set", id: "w", kind: "person", who: "阿澈", to: "在哪", text: "海邊" }] });
    const now = () => { const turns = story.loadStoryMessages(s.id); return [file.buildStoryFile(turns).map(i => i.text), world.buildStoryWorld(turns as never).items.map(i => i.text)]; };
    const all = [["他答應去海邊"], ["海邊"]];
    assert.deepEqual(now(), all);
    story.editStoryMessage(m.id, "他拒絕去山上。"); assert.deepEqual(now(), [[], []]); assert.equal(story.loadStoryMessages(s.id)[0].fileOps!.length, 1);
    story.editStoryMessage(m.id, "他答應去海邊。"); assert.deepEqual(now(), all);
    story.editStoryMessage(m.id, "他沒答應去海邊。"); assert.deepEqual(now()[0], []);
    story.editStoryMessage(m.id, "他笑著答應去海邊了。"); assert.deepEqual(now(), all);
});

// ── 夢境 ──
test("DM01 補寫醒來的時候角色被刪掉：這場夢不存", async () => {
    const { id: a } = newChar(), dream = Array.from({ length: 12 }, (_, i) => `【字幕】第${"一二三四五六七八九十甲乙"[i]}盞燈亮起來，他往前走。`).join("\n");
    setModel(() => { if (calls.length === 1) return `${dream}\n【醒來】安心｜手心還是暖的`; saveCharacters([{ ...loadCharacters()[0], id: "別人" }]); return "他坐起來，倒了一杯水，慢慢喝完。"; });
    await assert.rejects(generateDream(a), /已經刪掉/);
    assert.equal(calls.length, 2); assert.equal(loadDreams().filter(d => d.characterId === a).length, 0);
});
