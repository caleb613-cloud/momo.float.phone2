// 提示詞檢視新加的 App：看到的跟真的送出的逐字一樣；看的時候不打 API、不存任何東西
import { newChar, put } from "./helpers/memory-kit";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { kvEntries, kvGet, kvSet } from "../../lib/kv-db";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { MEMORY_TALK_KEY } from "../../lib/memory-lifelike";
import { loadRecallStats } from "../../lib/memory-dynamics";
import { buildChatPromptMessages, previewPromptRequestSnapshot } from "../../lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import * as settings from "../../lib/settings-storage";
import * as chat from "../../lib/chat-storage";
import * as letters from "../../lib/future-letters";
import * as peek from "../../lib/dream-theatre";
import * as dreams from "../../lib/dream-story";
import * as threads from "../../lib/threads-reply-engine";
import * as strategy from "../../lib/strategy-book";
import * as market from "../../lib/black-market-scene-engine";
import * as shelf from "../../lib/black-market-storage";
import * as mix from "../../lib/mixology/engine";
import * as cellar from "../../lib/mixology/storage";
import { loadCharacterWorldGroups } from "../../lib/character-world-storage";
import { loadLinks } from "../../lib/memory-links";
import { loadMemoryEntries } from "../../lib/memory-storage";
import type { PromptPreview } from "../../lib/prompt-preview-recall";

type Any = any;
type Msg = { role: string; content: string };
const NOW = Date.parse("2026-12-30T12:34:00+08:00"), DAY = 86_400_000;
const urls: string[] = [];
let sent: Msg[] | null = null;
(globalThis as Any).fetch = async (url: string, init: { body: string }) => {
    urls.push(String(url)); const body = JSON.parse(init.body);
    if (/embeddings/.test(url)) return new Response(JSON.stringify({ data: [body.input].flat().map((_: unknown, index: number) => ({ index, embedding: [1, 0, 0] })) }));
    if (/rerank/.test(url)) return new Response(JSON.stringify({ results: [{ index: 0, relevance_score: 1 }] }));
    sent ??= body.messages; return new Response(JSON.stringify({ choices: [{ message: { content: "好" }, finish_reason: "stop" }] }));
};
/** 兩邊抽到一樣的 */
const seed = () => { let n = 7; Math.random = () => (n = (n * 16807) % 2147483647) / 2147483647; };
const plain = (list: readonly Any[]): Msg[] => list.map(({ role, content }) => ({ role, content }));
const saved = (): Record<string, string | null> => Object.fromEntries([...kvEntries().map(({ key, value }) => [key, value]), ...Array.from({ length: localStorage.length }, (_, i) => `本機 ${localStorage.key(i)}`).map(key => [key, localStorage.getItem(key.slice(3))])]);
/** 哪幾格跟之前不一樣 */
const changed = (before: Record<string, string | null>) => { const now = saved(); return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter(key => before[key] !== now[key]); };

async function setup() {
    mock.timers.reset(); mock.timers.enable({ apis: ["Date"], now: NOW }); seed();
    const { id, sid } = newChar({ name: "周遠", persona: "{{char}}是燈塔管理員，認識{{user}}三年。", personality: "話少" });
    settings.saveUserIdentities([{ id: "me", name: "小晴", bio: "喜歡看海", gender: "女" } as Any]);
    settings.saveWorldBooks([{ ...settings.createWorldBook("河堤"), id: "wb", entries: [{ uid: "1", key: "", constant: true, content: "鎮上只有{{random::一::兩}}條街。", comment: "" }, { uid: "2", key: "燈塔", content: "燈塔半夜會自己亮。", comment: "" }] } as Any]);
    const binding = settings.loadBindingConfig();
    settings.saveBindingConfig({ ...binding, globalDefaults: { ...binding.globalDefaults, userIdentityId: "me", worldBookIds: ["wb"] } });
    for (const [i, [role, content]] of ([["user", "今天去看了燈塔"], ["assistant", "風大嗎"], ["user", "很大，圍巾差點飛走"]] as const).entries()) chat.pushChatMessage({ sessionId: sid, role, content, createdAt: new Date(NOW - (9 - i) * 60_000).toISOString() } as Any);
    for (const [i, text] of ["小晴把圍巾忘在燈塔", "兩人約好冬天去河堤", "小晴怕黑，晚上要留燈"].entries()) await put(id, `m${id}${i}`, text, { importance: 0.6, createdAt: new Date(NOW - (i + 2) * DAY).toISOString(), keywords: ["燈塔", "圍巾"] } as Any);
    loadCharacterWorldGroups(); // 新角色第一次讀到時會補進預設世界，哪個 App 先開都一樣，不算預覽寫的
    urls.length = 0; sent = null; return { id, sid };
}

/** 準備資料時寫的先落完 */
const flushed = () => new Promise(done => setTimeout(done, 60));
/** 先看、再真的送：看的時候什麼都不動，送出去的第一包要跟看到的一樣 */
async function same(look: () => Promise<PromptPreview> | PromptPreview, send: () => Promise<unknown>, has: string[], roll = seed) {
    await flushed(); const before = saved(), dates = Date.now();
    roll(); const seen = await look();
    await new Promise(done => setTimeout(done, 20));
    assert.deepEqual(urls, [], "看的時候不能打 API"); assert.deepEqual(changed(before), [], "看的時候不能存東西"); assert.equal(Date.now(), dates);
    roll(); await send().catch(() => undefined);
    assert.ok(sent, "真的那次要有送出去");
    assert.deepEqual(plain(seen.messages), plain(sent!));
    for (const word of has) assert.ok(JSON.stringify(seen.messages).includes(word), `沒有「${word}」`);
    assert.equal(seen.characterName, "周遠"); assert.equal(seen.model, "m");
}
const last = (id: string) => strategy.loadStrategyGames().find(game => game.characterId === id)!;

test("脆：回一篇貼文", async () => {
    const { id } = await setup(), post = { id: "t1", text: "燈塔今天沒亮", timestamp: new Date(NOW - 3_600_000).toISOString() };
    const others = [{ id: "r1", postId: "t1", characterId: "x", characterName: "林澄", text: "停電了吧", createdAt: 1 }] as Any;
    kvSet("float_threads_replies_v1", JSON.stringify(others));
    await same(() => threads.previewThreadsReplyPrompt(post, id, others), () => threads.generateThreadsReply(post, id, others), ["燈塔今天沒亮", "停電了吧", "燈塔半夜會自己亮", "忘在燈塔", "圍巾差點飛走"]);
});

test("時光信：寫一封、回她寄的慢信；不記次數", async () => {
    const { id } = await setup();
    await same(() => letters.previewLetterPrompt(id, { note: "記得燈塔" }), () => letters.writeFutureLetter(id, "記得燈塔"), ["寄達日", "記得燈塔", "喜歡看海", "忘在燈塔"]);
    sent = null; urls.length = 0;
    const letter = { id: "fl_1", characterId: id, writtenAt: new Date(NOW - 5 * DAY).toISOString(), deliverOn: "2026-12-28", title: "慢信", body: "燈塔的圍巾找到了嗎", delivered: true, deliveredAt: new Date(NOW - 2 * DAY).toISOString(), from: "user" as const, replyPending: true, replyTries: 0 };
    letters.saveFutureLetters([letter]);
    await same(() => letters.previewLetterPrompt(id, { replyTo: letter }), () => letters.writeSlowLetterReply("fl_1"), ["燈塔的圍巾找到了嗎", "請開始回信"]);
});

test("夢境劇場：偷看一場、從頭寫一場、接著寫", async () => {
    const { id } = await setup();
    await same(() => peek.previewDreamPrompt(id, "action"), () => peek.generateDream(id, "action"), ["【字幕】", "燈塔管理員"]);
    sent = null; urls.length = 0;
    await same(() => dreams.previewDreamStoryPrompt(id, undefined, "一起修燈塔"), () => dreams.generateDreamStoryTurn(dreams.newDreamStory(id, "一起修燈塔", dreams.loadDreamStyle()), { kind: "start" }), ["一起修燈塔"]);
    const story = { ...dreams.newDreamStory(id, "一起修燈塔"), turns: [{ role: "char" as const, text: "燈一盞一盞亮起來。", at: NOW - 1000 }] };
    dreams.saveDreamStory(story);
    for (const step of ["", "我去拿梯子"]) {
        sent = null; urls.length = 0; dreams.saveDreamStory(story);
        await same(() => dreams.previewDreamStoryPrompt(id, story, step), () => dreams.generateDreamStoryTurn(story, step ? { kind: "user", text: step } : { kind: "continue" }), ["燈一盞一盞亮起來", step || "繼續這場夢"]);
    }
});

test("攻略本：開新的、出題、接著寫、最後一段寫結局", async () => {
    const { id } = await setup();
    for (const mode of ["novel", "world"] as const) { sent = null; urls.length = 0; await same(() => strategy.previewStrategyPrompt(id, mode), () => strategy.startStrategyGame({ characterId: id, mode, totalRounds: 8 }), ["這一局的相遇", "燈塔管理員"]); }
    sent = null; urls.length = 0;
    await same(() => strategy.previewStrategyPrompt(id, "quiz"), () => strategy.draftStrategyQuiz(id), ["出一題", "忘在燈塔"]);
    const round = { scene: "他把燈轉向河堤。", options: ["走過去", "等他"], affectionAfter: 0 };
    for (const [totalRounds, fromZero, choice, word] of [[8, true, "", "走過去"], [8, false, "跟他說燈塔好亮", "跟他說燈塔好亮"], [1, true, "等他", "這一局結束了"], [1, false, "等他", "這一局結束了"]] as const) {
        sent = null; urls.length = 0;
        kvSet(strategy.STRATEGY_KEY, JSON.stringify([{ id: "g", characterId: id, mode: "novel", totalRounds, affection: 0, rounds: [round], status: "playing", fromZero, createdAt: "", updatedAt: "" }]));
        await same(() => strategy.previewStrategyPrompt(id, "next", choice), () => strategy.answerStrategyScene(last(id), choice || "走過去"), ["他把燈轉向河堤", word]);
    }
});

test("黑市：她這一步只放進看的內容，不寫進場次", async () => {
    const { id } = await setup();
    const { ownedTheater } = shelf.copyBlackMarketTheaterToVault(shelf.getBlackMarketCatalog()[0]);
    const { session } = shelf.startBlackMarketSceneSession({ localTheaterId: ownedTheater!.localId, characterId: id, characterName: "周遠", userName: "小晴" });
    shelf.appendBlackMarketSceneMessage(session!.id, "user", "推開燈塔的門"); shelf.appendBlackMarketSceneMessage(session!.id, "assistant", "門後是一排舊燈。");
    await assert.rejects(market.previewBlackMarketScenePrompt(session!.id), /先寫你這一步/);
    await same(() => market.previewBlackMarketScenePrompt(session!.id, "點亮第一盞"), () => market.generateBlackMarketSceneReply(session!.id, "點亮第一盞"), ["scene_directive", "點亮第一盞", "門後是一排舊燈"], () => { Math.random = () => 0.4; }); // 真的那次存她這句時會先用掉幾個亂數，固定成同一個
});

test("獨家特調：說一句、不說話就是繼續；機括會改內容的不猜", async () => {
    await setup();
    cellar.saveMixMaterial({ id: "c", kind: "character", name: "周遠", charName: "周遠", baseInfo: "燈塔管理員", openings: ["{{user}}，坐"], createdAt: 1 } as Any);
    const open = (slots: Any = {}) => mix.startMixSession({ id: "r", name: "杯", createdAt: 1, updatedAt: 1, slots: { character: [{ materialId: "c" }], ...slots } } as Any).id;
    const one = open();
    await same(() => mix.previewMixPrompt(one, "今天風很大"), () => mix.generateMixReply(one, "今天風很大"), ["今天風很大", "燈塔管理員"]);
    sent = null; urls.length = 0; const two = open();
    await same(() => mix.previewMixPrompt(two), () => mix.continueMix(two), ["請接著上文繼續推進劇情"]);
    cellar.saveMixMaterial({ id: "k", kind: "mechanism", name: "骰子", script: "function onBeforeSend(ctx){}", createdAt: 1 } as Any);
    const three = open({ mechanism: [{ materialId: "k" }] });
    assert.throws(() => mix.previewMixPrompt(three, "擲"), /機括會在送出前改內容/);
});

test("開了向量和重排序：看的時候一次都不打，也不順便補記憶的連結", async () => {
    const { id } = await setup();
    settings.saveApiConfigs([...settings.loadApiConfigs(), { id: "v", name: "向量", provider: "Custom", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "text-embedding-3-small" }] as Any);
    settings.saveBindingConfig({ ...settings.loadBindingConfig(), embeddingApiConfigId: "v" });
    const quiet = async () => {
        urls.length = 0; await flushed(); const before = saved(), links = JSON.stringify(loadLinks(id)), memories = JSON.stringify(await loadMemoryEntries(id));
        const all = [await letters.previewLetterPrompt(id, {}), await strategy.previewStrategyPrompt(id, "quiz"), await peek.previewDreamPrompt(id), await threads.previewThreadsReplyPrompt({ id: "t", text: "燈塔" }, id, [])];
        await new Promise(done => setTimeout(done, 1700)); // 補連結排在一秒半後
        assert.deepEqual(urls, []); assert.deepEqual(changed(before), []); assert.equal(JSON.stringify(loadLinks(id)), links); assert.equal(JSON.stringify(await loadMemoryEntries(id)), memories);
        return JSON.stringify(all[0].messages);
    };
    assert.ok((await quiet()).includes("忘在燈塔"));
    settings.saveBindingConfig({ ...settings.loadBindingConfig(), rerankApiConfigId: "v" });
    assert.ok(!(await quiet()).includes("忘在燈塔"), "重排序排出來的猜不到，不放");
    await letters.writeFutureLetter(id).catch(() => undefined); assert.ok(urls.some(url => /embeddings/.test(url)), "真的送出照舊會用向量");
});

test("連開三次檢視：聊過幾次、放幾天、自己想起的那件一個字都不變；真的送出才變", async () => {
    const { id, sid } = await setup(), mine = chat.loadChatSessions(), people = loadCharacters(), other = newChar({ name: "林澄" }), group = "g_preview";
    saveCharacters([...people, ...loadCharacters().filter(item => item.id === other.id)]);
    chat.saveChatSessions([...mine, { id: group, contactId: "group_x", isGroup: true, groupName: "河堤", participantIds: [id, other.id], unreadCount: 0, isPinned: false, updatedAt: "" } as Any]);
    for (const [role, content] of [["assistant", "想到妳把圍巾忘在燈塔"], ["user", "晚餐吃什麼"]] as const) for (const session of [sid, group]) chat.pushChatMessage({ sessionId: session, role, content, ...(role === "assistant" && session === group ? { senderCharacterId: id, senderName: "周遠" } : {}), createdAt: new Date(NOW - 1000).toISOString() } as Any);
    // 上一次給過他這幾條，另外剛好輪到自己想起一件
    const items = [0, 1, 2].map(i => ({ id: `m${id}${i}`, words: ["圍巾", "燈塔"], rest: true }));
    kvSet(MEMORY_TALK_KEY, JSON.stringify({ [id]: { pending: [{ session: sid, at: NOW - 5000, items }, { session: group, at: NOW - 5000, items }], spark: { next: NOW - DAY } } }));
    const session = chat.loadChatSessions().find(item => item.id === sid)!, room = chat.loadChatSessions().find(item => item.id === group)!;
    const state = () => [kvGet(MEMORY_TALK_KEY), JSON.stringify(loadRecallStats(id))];
    await flushed(); const before = state(), all = saved();
    for (let i = 0; i < 3; i += 1) {
        await previewPromptRequestSnapshot(session, chat.loadChatMessages(sid)); await previewGroupPromptRequestSnapshot(room, chat.loadChatMessages(group));
        await threads.previewThreadsReplyPrompt({ id: "t1", text: "燈塔今天沒亮", timestamp: new Date(NOW).toISOString() }, id, []);
    }
    assert.deepEqual(state(), before); assert.deepEqual(changed(all).filter(key => /memory/.test(key)), []); assert.deepEqual(urls, []);
    await buildChatPromptMessages(session, chat.loadChatMessages(sid));
    assert.notEqual(kvGet(MEMORY_TALK_KEY), before[0]);
});
