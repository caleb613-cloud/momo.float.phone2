// 購物、小紅書、脆、時光信、黑市：真正送出去的內容。舊出廠提示詞換新、自訂照舊、沒資料時不留空標籤。
import "./helpers/env";
import "./helpers/fake-idb";
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { CHAR, CHAR_NAME, setupStoryMeet, setWorldView, USER_NAME } from "./helpers/story-meet-setup";
import { textOf, type Captured } from "./helpers/her-setup";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { adaptPresetFactoryText, toLegacyXiaohongshuWording, XIAOHONGSHU_FACTORY_UPGRADES, XIAOHONGSHU_OLD_LINES } from "../../lib/preset-factory-compat";
import { normalizeXiaohongshuNote, normalizeXiaohongshuSettings, olderNpcLine } from "../../lib/xiaohongshu-storage";
import { DEFAULT_XIAOHONGSHU_SETTINGS } from "../../lib/xiaohongshu-types";
import { kvSet } from "../../lib/kv-db";

const sink: Captured[] = [];
before(async () => { await setupStoryMeet(sink); });
beforeEach(async () => { await setWorldView("default"); });
const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
async function sent(run: () => Promise<unknown>): Promise<string> {
    sink.length = 0;
    await run().catch(() => undefined);
    assert.equal(sink.length, 1, "只打一次");
    return sink[0].messages.map(m => `【${m.role}】\n${textOf(m)}`).join("\n\n");
}
const setTimeAware = async (timeAware: boolean) => {
    const { loadChatAppSettings, saveChatAppSettings } = await import("../../lib/chat-storage");
    saveChatAppSettings({ ...loadChatAppSettings(), timeAware });
};
const NPC_KEYS = ["npcIdentityGuardPrompt", "npcFeedPrompt", "npcUserPostReactionPrompt", "npcCommentReplyPrompt", "npcMoreCommentsPrompt", "npcDmReplyPrompt"] as const;

test("小紅書用字：新出廠沒有英文句和轉壞的字；每一條舊出廠行都換得到新出廠行", () => {
    const entries = createBuiltinPreset().prompts.filter(p => (p.content ?? "").includes("<xiaohongshu_"));
    const now = [...entries.map(p => p.content), ...NPC_KEYS.map(k => DEFAULT_XIAOHONGSHU_SETTINGS[k])];
    for (const text of now) assert.ok(!/釋出|教程|營銷|黑話|裝逼|並回復|對話物件|Xiaohongshu (strangers|comments)|The post author/.test(text));
    const lines = new Set(now.flatMap(text => text.split("\n")).map(olderNpcLine));
    for (const old of XIAOHONGSHU_OLD_LINES) {
        assert.ok(!now.some(text => text.split("\n").includes(old)), old);
        assert.ok(lines.has(olderNpcLine(XIAOHONGSHU_FACTORY_UPGRADES.get(old)!)), old);
    }
    assert.ok(DEFAULT_XIAOHONGSHU_SETTINGS.npcFeedPrompt.includes("推坑、踩雷"), "網友改台灣口吻");
});

test("小紅書：存著前兩版出廠提示詞的人讀出來是新的，自己改過的行不動", () => {
    const downgradeFrom = (lines: readonly string[]) => (text: string) => {
        const back = new Map(lines.map(old => [olderNpcLine(XIAOHONGSHU_FACTORY_UPGRADES.get(old)!), old]));
        return text.split("\n").map(line => back.get(olderNpcLine(line)) ?? line).join("\n");
    };
    const latest = downgradeFrom(XIAOHONGSHU_OLD_LINES);
    const first = downgradeFrom([...XIAOHONGSHU_OLD_LINES].reverse());
    for (const old of [latest, first, (text: string) => toLegacyXiaohongshuWording(first(text))]) {
        const read = normalizeXiaohongshuSettings(Object.fromEntries(NPC_KEYS.map(k => [k, old(DEFAULT_XIAOHONGSHU_SETTINGS[k])])));
        for (const k of NPC_KEYS) assert.equal(read[k], DEFAULT_XIAOHONGSHU_SETTINGS[k], k);
        for (const p of createBuiltinPreset().prompts.filter(p => (p.content ?? "").includes("<xiaohongshu_"))) assert.equal(adaptPresetFactoryText(old(p.content)), p.content, p.identifier);
    }
    const mine = "[正文]釋出文案，要寫滿五句\n別客服腔、別營銷號腔，我自己加的";
    assert.equal(normalizeXiaohongshuSettings({ npcDmReplyPrompt: mine }).npcDmReplyPrompt, mine);
});

const note = (o: Record<string, unknown> = {}) => normalizeXiaohongshuNote({ id: "n1", type: "post", source: "user", authorId: "user", authorName: "花店小帳", title: "橘貓", body: "賴在花旁邊睡著了", tags: [], comments: [], createdAt: at(60), updatedAt: at(60), ...o })!;
const dm = (id: string, direction: string, text: string, o = {}) => ({ id, type: "dm", actorName: "晚睡的橘子", direction, text, unread: false, createdAt: at(5), ...o });

test("小紅書網友：五個入口都帶現在時間；關掉時間感知就整句不送", async () => {
    const xhs = await import("../../lib/xiaohongshu-engine");
    const set = DEFAULT_XIAOHONGSHU_SETTINGS;
    const comment = { id: "c1", noteId: "n1", authorType: "user", authorId: "user", authorName: "花店小帳", text: "歡迎來玩", createdAt: at(1) } as never;
    const entries: Array<() => Promise<unknown>> = [
        () => xhs.generateXiaohongshuNpcFeed(set),
        () => xhs.generateXiaohongshuNpcReactionForUserPost(note(), set),
        () => xhs.generateXiaohongshuNpcReplyToUserComment(note(), comment, set),
        () => xhs.generateXiaohongshuNpcMoreComments(note(), set),
        () => xhs.generateXiaohongshuNpcDmReply({ threadName: "晚睡的橘子", userName: "花店小帳", latestUserText: "有", settings: set, messages: [dm("d1", "outgoing", "有")] as never }),
    ];
    for (const run of entries) assert.match(await sent(run), /現在時間：\d{4}年\d+月\d+日（星期.）\d\d:\d\d，(凌晨|早上|中午|下午|晚上)。/);
    await setTimeAware(false);
    try { for (const run of entries) assert.ok(!(await sent(run)).includes("現在時間")); } finally { await setTimeAware(true); }
});

test("小紅書私信：帶上對方看到的筆記、剛傳的那則只出現一次；沒有筆記就不寫那一段", async () => {
    const xhs = await import("../../lib/xiaohongshu-engine");
    const { loadXiaohongshuState, saveXiaohongshuState } = await import("../../lib/xiaohongshu-storage");
    saveXiaohongshuState({ ...loadXiaohongshuState(), notes: [note()] });
    const run = (noteId?: string) => sent(() => xhs.generateXiaohongshuNpcDmReply({
        threadName: "晚睡的橘子", userName: "花店小帳", latestUserText: "週末有開", settings: DEFAULT_XIAOHONGSHU_SETTINGS,
        messages: [dm("d1", "incoming", "請問週末有開嗎", { noteId }), dm("d2", "outgoing", "週末有開")] as never,
    }));
    const text = await run("n1");
    assert.match(text, /#對方看到的筆記\n\[作者\]花店小帳\n\[標題\]橘貓\n\[正文\]賴在花旁邊睡著了/);
    assert.equal(text.split("\n").filter(line => /週末有開$/.test(line)).length, 1);
    assert.match(text, /#歷史私信\n\[晚睡的橘子\] 請問週末有開嗎/);
    for (const id of [undefined, "已刪除"]) assert.ok(!(await run(id)).includes("#對方看到的筆記"));
});

test("小紅書角色：沒關注時不再又說自己判斷又說當陌生人；關注後照舊認得", async () => {
    const xhs = await import("../../lib/xiaohongshu-engine");
    const { loadXiaohongshuState, saveXiaohongshuState } = await import("../../lib/xiaohongshu-storage");
    const before = await sent(() => xhs.generateXiaohongshuCharacterReactionToUserPost(CHAR, note()));
    assert.ok(before.includes("你還沒關注「花店小帳」這個小紅書帳號") && before.includes("沒有線索時就當陌生網友回應"));
    assert.ok(!before.includes("不要直接斷定對方的現實身份"));
    const state = loadXiaohongshuState();
    saveXiaohongshuState({ ...state, socialGraph: { ...state.socialGraph, followers: [{ type: "character", id: CHAR, name: CHAR_NAME, followedAt: at(1) }] } } as never);
    assert.ok((await sent(() => xhs.generateXiaohongshuCharacterReactionToUserPost(CHAR, note()))).includes("可以明確識別該帳號與使用者本人的關係"));
});

test("購物：幣別照所在地，沒設定用新台幣；自己寫過幣別的提示詞不加", async () => {
    const shop = await import("../../lib/shopping-engine");
    const { loadRealWorldSettings, saveRealWorldSettings } = await import("../../lib/real-world/types");
    const tail = "[價格] 一律用";
    assert.ok((await sent(() => shop.generateShoppingCatalog(""))).includes(`${tail}新台幣，寫成「NT$1,280」`));
    assert.ok((await sent(() => shop.generateShoppingSearchResults("NT$500 以下的禮物", ""))).includes(`${tail}新台幣`));
    const rw = loadRealWorldSettings();
    kvSet("float_real_world_geocode_cache_v2", JSON.stringify({ "範例市": { latitude: 0, longitude: 0, name: "範例市", country: "日本", countryCode: "JP", timezone: "" } }));
    const { readGeoCache } = await import("../../lib/real-world/weather");
    saveRealWorldSettings({ ...rw, user: { ...rw.user, city: "範例市" } });
    if (readGeoCache("範例市")) {
        const text = await sent(() => shop.generateShoppingCatalog(""));
        assert.ok(text.includes(`${tail}日圓`) && !text.includes("範例市"));
    } else assert.fail("地點快取的鍵名變了");
    saveRealWorldSettings({ ...rw, user: { ...rw.user, city: "沒查過的地方" } });
    assert.ok((await sent(() => shop.generateShoppingCatalog(""))).includes(`${tail}新台幣`));
    assert.ok(!(await sent(() => shop.generateShoppingCatalog("只賣書，價格用美元"))).includes(tail));
    assert.ok((await sent(() => shop.generateShoppingCatalog("只賣書"))).startsWith("【user】\n只賣書\n\n[價格]"));
});

test("脆：帶貼文時間和現在時間；沒有發文時間或關掉時間感知就不寫", async () => {
    const { generateThreadsReply } = await import("../../lib/threads-reply-engine");
    const run = (timestamp?: string) => sent(() => generateThreadsReply({ id: "t1", text: "明天要五點起來", timestamp } as never, CHAR, []));
    const text = await run("2026-03-05T12:30:00+0000");
    assert.match(text, /小禾的貼文：\n明天要五點起來\n\n發文時間：2026年3月[56]日（星期.）\d\d:\d\d，..\n現在時間：\d{4}年/);
    assert.ok(text.includes("以發文那天為準"));
    for (const bad of [undefined, "壞掉"]) assert.ok(!(await run(bad)).includes("發文時間"));
    await setTimeAware(false);
    try { const off = await run("2026-03-05T12:30:00+0000"); assert.ok(!/現在時間|發文時間|以發文那天/.test(off)); } finally { await setTimeAware(true); }
});

test("時光信：帶最近三封自己寫的信，只有標題和開頭；別人的信、她寄的慢信不算；沒寫過就不提", async () => {
    const fl = await import("../../lib/future-letters");
    const save = (list: unknown[]) => kvSet(fl.FUTURE_LETTERS_KEY, JSON.stringify(list));
    const letter = (i: number, o = {}) => ({ id: `l${i}`, characterId: CHAR, writtenAt: at(i * 1440), deliverOn: "2027-01-01", title: `第${i}封`, body: `小禾：\n\n${"燈塔的事".repeat(60)}`, delivered: false, ...o });
    save([]);
    assert.ok(!(await sent(() => fl.writeFutureLetter(CHAR))).includes("你最近寫給"));
    save([letter(4), letter(1), letter(3), letter(2), letter(5, { characterId: "other", title: "別人" }), letter(0, { from: "user", title: "慢信" })]);
    const text = await sent(() => fl.writeFutureLetter(CHAR));
    const block = text.slice(text.indexOf("你最近寫給小禾的信"), text.indexOf("請開始寫信"));
    assert.deepEqual(block.match(/「[^」]+」/g), ["「第1封」", "「第2封」", "「第3封」"]);
    assert.ok(block.length < 500);
    save([]);
});

test("黑市：記憶先收尾再接對話；剩不多回合才催；寫記憶不送畫布；舊檔案的錯字換掉、自訂照舊", async () => {
    const bs = await import("../../lib/black-market-storage");
    const { generateBlackMarketSceneReply, summarizeAndRecordBlackMarketScene } = await import("../../lib/black-market-scene-engine");
    const template = bs.getBlackMarketCatalog().find(t => t.title === "讀心術")!;
    const open = (over = {}) => {
        const theater = { ...bs.loadBlackMarketState().ownedTheaters[0], localId: `own_${Math.random()}`, remoteTemplateId: template.id, templateSnapshot: { ...template, ...over } };
        bs.saveBlackMarketState({ ...bs.loadBlackMarketState(), ownedTheaters: [theater, ...bs.loadBlackMarketState().ownedTheaters] });
        return bs.startBlackMarketSceneSession({ localTheaterId: theater.localId, characterId: CHAR, characterName: CHAR_NAME, userName: USER_NAME }).session!.id;
    };
    const FEW = "剩餘回合較少";
    const id = open();
    const first = await sent(() => generateBlackMarketSceneReply(id, "你在想什麼？"));
    assert.ok(!first.includes(FEW) && first.includes("的拉扯推進一步。"));
    assert.equal(first.split("</shortTermMemory>").length, 2);
    assert.ok(first.indexOf("<shortTermMemory>") < first.indexOf("</shortTermMemory>") && first.indexOf("</shortTermMemory>") < first.indexOf("你在想什麼？"));
    for (let i = 2; i <= 3; i++) assert.ok(!(await sent(() => generateBlackMarketSceneReply(id, `第${i}句`))).includes(FEW), `第${i}輪`);
    for (let i = 4; i <= 6; i++) assert.ok((await sent(() => generateBlackMarketSceneReply(id, `第${i}句`))).includes(FEW), `第${i}輪`);
    assert.ok(!(await sent(() => generateBlackMarketSceneReply(id, "第7句"))).includes(FEW), "演超過的不再催");

    bs.appendBlackMarketSceneMessage(id, "assistant", "【正文】\n燈亮了。\n\n```html\n<style>.a{}</style><p>畫布</p>\n```\n\n他看著你。");
    bs.appendBlackMarketSceneMessage(id, "assistant", "```html\n<div>沒寫完");
    const summary = await sent(() => summarizeAndRecordBlackMarketScene(id));
    assert.ok(summary.includes("燈亮了。\n\n他看著你。") && !/```|<style|<div/.test(summary));
    assert.ok(summary.includes("沒說出口的念頭"));

    const typo = "請總結讀心術檔案中 {{user}} 讀到的關鍵未出口\u5538頭、{{char}} 的防守反應與關係變化，寫成 1 條短期記憶。";
    const old = open({ memorySummaryPrompt: typo });
    bs.appendBlackMarketSceneMessage(old, "user", "嗨");
    assert.ok((await sent(() => summarizeAndRecordBlackMarketScene(old))).includes("沒說出口的念頭"));
    const mine = open({ memorySummaryPrompt: `${typo}要押韻。`, aiInstruction: `${template.aiInstruction}（我改過）` });
    assert.ok((await sent(() => generateBlackMarketSceneReply(mine, "嗨"))).includes(FEW), "自己改過的行照原樣送");
    assert.ok((await sent(() => summarizeAndRecordBlackMarketScene(mine))).includes("要押韻。"));
});
