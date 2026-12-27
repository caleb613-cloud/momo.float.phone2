// 提示詞 18 項：送出去的內容、請求次數、假回覆照樣讀得出來；存著舊出廠的換新，自己改過的行不動。
import "./helpers/env";
import "./helpers/fake-idb";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { capture, CHAR, CHAR_NAME, setupStoryMeet, storyEntries, USER_NAME } from "./helpers/story-meet-setup";
import { textOf, type Captured } from "./helpers/her-setup";
import { STORY_HABIT_LINE } from "../../lib/story-meet";
import { upgradeDMPrompt } from "../../lib/map-prompt-compat";
import { DEFAULT_DM_RESOLVE_PROMPT, DEFAULT_DM_SCENE_PROMPT } from "../../lib/map-rpg-engine";
import { adaptPresetFactoryText } from "../../lib/preset-factory-compat";
import { adaptCheckPhoneFactoryText, collectCheckPhoneFactoryLines } from "../../lib/checkphone-factory-compat";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { STORY_DEFAULT_STATUS_HTML_SCHEME, STORY_DEFAULT_STATUS_SCHEME, upgradeStoryTailPrompt } from "../../lib/story-storage";
import { DEFAULT_SHOPPING_REFRESH_PROMPT, upgradeShoppingRefreshPrompt } from "../../lib/shopping-engine";
import { normalizeXiaohongshuNote } from "../../lib/xiaohongshu-storage";
import { XIAOHONGSHU_NPC_TONE_LINE } from "../../lib/xiaohongshu-types";

const sink: Captured[] = [];
let reply = "";
before(async () => {
    await setupStoryMeet(sink);
    (globalThis as { fetch: unknown }).fetch = async (_url: string, init?: { body?: string }) => {
        const body = JSON.parse(init?.body ?? "{}");
        sink.push({ messages: body.messages });
        if (body.stream) return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
        return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: reply } }] }), { status: 200, headers: { "content-type": "application/json" } });
    };
});
const dump = (name: string, text: string) => { if (process.env.DUMP) fs.appendFileSync(process.env.DUMP, `\n##### ${name}\n${text}\n`); };
const count = (hay: string, needle: string) => hay.split(needle).length - 1;
/** 跑一個入口：只打一次，回傳送出的內容和讀出來的結果 */
async function run<T>(name: string, fake: string, fn: () => Promise<T>): Promise<{ text: string; out: T }> {
    sink.length = 0; reply = fake;
    const out = await fn();
    assert.equal(sink.length, 1, `${name} 只打一次`);
    const text = sink[0].messages.map(m => `【${m.role}】\n${textOf(m)}`).join("\n\n");
    dump(name, text);
    return { text, out };
}
const entry = async (name: string) => (await storyEntries()).find(e => e.name === name)!;

test("小動作規則：漫卷、共創、冒險、小劇場、劇情各一次；線上聊天和桌遊沒有", async () => {
    const want: Record<string, number> = { 開頭: 1, 續寫與選項: 1, 寫作: 1, 討論: 1, 事件開場: 1, "角色回應（事件裡、自由交流）": 1, 每輪裁定與下一步選項: 1, 章節歸檔: 0 };
    reply = "";
    for (const e of await storyEntries()) {
        if (!(e.name in want)) continue;
        const { text } = await capture(sink, e);
        assert.equal(count(text, STORY_HABIT_LINE), want[e.name], e.name);
        assert.equal(count(text, "禁止拿角色的小動作當選項"), e.app === "漫卷" ? 1 : 0, e.name);
    }
    const { previewStoryPromptPayload } = await import("../../lib/story-engine");
    const story = await previewStoryPromptPayload(CHAR, [{ id: "s", sessionId: "x", role: "user", rawContent: "我坐下來", content: "我坐下來", createdAt: new Date().toISOString() }] as never);
    assert.equal(count(story.messages.map(textOf).join("\n"), STORY_HABIT_LINE), 1);
    for (const file of ["chat-engine", "group-chat-engine", "chat-offline-bridge", "game-engine"]) {
        assert.ok(!fs.readFileSync(`lib/${file}.ts`, "utf8").includes("STORY_HABIT"), file);
    }
});

test("漫卷：帶選項的回覆照樣讀得出來", async () => {
    const vn = await import("../../lib/vn-engine");
    const raw = '<content>\n<scene bg="燈塔">\n霧散了一點。\n阿澈|"往這邊。"\n</scene>\n<options>"跟上去"|"先去碼頭"</options>\n</content>';
    const { out } = await run("漫卷續寫", raw, () => vn.generateVnCompletion(CHAR, [{ id: "v1", sessionId: "vs", role: "user", rawContent: "開始吧", chapterIndex: 0, createdAt: new Date().toISOString() }] as never));
    assert.ok(JSON.stringify(out).includes("先去碼頭"));
});

test("冒險裁定：從結果寫、伏筆放慢但每輪有新的事；回覆照樣讀得出來", async () => {
    const fake = JSON.stringify({ narration: "燈芯亮了一下。", npc_lines: [], choices: [{ label: "走進霧裡" }, { label: "回碼頭" }], journal: "找到燈芯", advance: false, gained: [], lost: [], move_to: "", world_events: [] });
    const { text, out } = await run("冒險裁定", fake, (await entry("每輪裁定與下一步選項")).run);
    assert.ok(text.includes("禁止重述他們說過的話和做過的動作"));
    assert.ok(text.includes("每次裁定都要有新的事發生，禁止原地打轉"));
    assert.ok(text.includes("在最後一個主線階段前，禁止說出或暗示是誰"));
    assert.doesNotMatch(text, /揭示部分真相|多埋伏筆|觸發反轉升級/);
    assert.ok(JSON.stringify(out).includes("走進霧裡") && JSON.stringify(out).includes("燈芯亮了一下"));
    const open = await run("冒險開場", fake, (await entry("事件開場")).run);
    assert.ok(open.text.includes("每個場景都要有新的事發生，禁止原地打轉") && open.text.includes("整個前期只給一個線索"));
});

test("冒險角色回應：玩笑只用這個世界有的東西", async () => {
    const { text, out } = await run("冒險回應", '{"speech":"走慢一點。","action":"提燈走在前面","emotion":"neutral","affinity":0}', (await entry("角色回應（事件裡、自由交流）")).run);
    assert.ok(text.includes("禁止提那個世界沒有的事物"));
    assert.equal((out as { speech: string }).speech, "走慢一點。");
});

test("共創歸檔：摘要不超過正文、不猜；短評不送字數", async () => {
    const { text, out } = await run("共創歸檔", "<chapter_summary>\n阿澈點燈，小禾在旁邊搓手。\n</chapter_summary>\n<archive_note>\n好冷的一晚。\n</archive_note>", (await entry("章節歸檔")).run);
    assert.ok(text.includes("不超過正文的長度，最多 400 字。只寫正文寫到的，禁止推測"));
    assert.ok(!text.includes("【字數】") && !text.includes("200-400"));
    assert.deepEqual([(out as { summary: string }).summary, (out as { archiveNote: string }).archiveNote], ["阿澈點燈，小禾在旁邊搓手。", "好冷的一晚。"]);
});

test("黑市小劇場：新揭露的事要接得上前文，放在輸出契約前", async () => {
    const bs = await import("../../lib/black-market-storage");
    const { generateBlackMarketSceneReply } = await import("../../lib/black-market-scene-engine");
    bs.copyBlackMarketTheaterToVault(bs.getBlackMarketCatalog()[0]);
    const theater = bs.loadBlackMarketState().ownedTheaters[0];
    const { session } = bs.startBlackMarketSceneSession({ localTheaterId: theater.localId, characterId: CHAR, characterName: CHAR_NAME, userName: USER_NAME });
    const { text, out } = await run("小劇場", "阿澈把燈放下。", () => generateBlackMarketSceneReply(session!.id, "我走到你旁邊"));
    assert.equal(count(text, "禁止憑空加前面沒有的事當答案"), 1);
    if (text.includes("【輸出契約】")) assert.ok(text.indexOf("【劇情依據】") < text.indexOf("【輸出契約】"));
    assert.equal(out.reply, "阿澈把燈放下。");
});

test("小紅書：逛的時候看得到自己在這篇留過的話；留言開頭不一樣；沒有可照抄的例句", async () => {
    const xhs = await import("../../lib/xiaohongshu-engine");
    const at = new Date().toISOString();
    const comment = (id: string, authorType: string, authorId: string, text: string) => ({ id, noteId: "n1", authorType, authorId, authorName: id, text, createdAt: at });
    // 自己那則排在第九則之後，評論清單看不到
    const comments = [...Array.from({ length: 9 }, (_, i) => comment(`路人${i}`, "npc", `p${i}`, `好可愛${i}`)), comment("守燈人", "character", CHAR, "這隻該收房租了"), comment("別人", "character", "other", "別人講的")];
    const note = normalizeXiaohongshuNote({ id: "n1", type: "post", source: "user", authorId: "user", authorName: "花店小帳", title: "橘貓", body: "睡著了", tags: [], comments, createdAt: at, updatedAt: at })!;
    const { text, out } = await run("逛小紅書", "#評論1\n[筆記ID]n1\n[點讚]是\n[收藏]否\n[內容]牠今天換位子睡了", () => xhs.generateXiaohongshuCharacterActivity(CHAR, [note]));
    assert.equal(count(text, "[你在這篇留過的話]「這隻該收房租了」（禁止再用同一個玩笑或同一個說法）"), 1);
    assert.ok(out && JSON.stringify(out).includes("換位子睡"));
    assert.ok(!xhs.formatXiaohongshuFeedContext([note]).includes("你在這篇留過的話"), "網友入口不帶");
    assert.ok(!xhs.formatXiaohongshuFeedContext([note], "nobody").includes("你在這篇留過的話"), "沒留過就不寫");
    assert.ok(XIAOHONGSHU_NPC_TONE_LINE.includes("每則留言的開頭、句型和口氣都要不一樣") && !XIAOHONGSHU_NPC_TONE_LINE.includes("笑死"));
});

test("獨家特調：數值沒有原因就不變，不限制一次加減多少；配方自己的規則優先", async () => {
    const { assembleMixPrompt } = await import("../../lib/mixology/assembler");
    const ticket = (name: string) => ({ id: name, kind: "ticket", name, contract: "好感度: 數字", renderHtml: "<p></p>" });
    const card = { id: "k", name: CHAR_NAME, openings: [], examples: [] };
    for (const tickets of [[ticket("心情卡")], [ticket("心情卡"), ticket("地點卡")], []]) {
        const { system } = assembleMixPrompt({ character: card, materials: { ticket: tickets } } as never);
        assert.equal(count(system, "沒有明確原因就不變；變多少照這一輪的劇情"), tickets.length ? 1 : 0);
        assert.doesNotMatch(system, /最多加減/);
    }
});

test("陪讀 1 到 3 句、深聊可多寫；工坊壓縮把沒證實的寫成尚未確認", async () => {
    const discuss = createBuiltinPreset().prompts.find(p => p.identifier === "reading_discuss")!.content;
    assert.ok(discuss.includes("1 到 3 句；{{user}}想深聊時可以多寫") && !discuss.includes("不要寫長文分析"));
    const { compactQaContext } = await import("../../lib/qa-agent-engine");
    const { text, out } = await run("工坊壓縮", "目標：修好圖片。結果：尚未確認。", () => compactQaContext([{ role: "user", content: "好了" }] as never));
    assert.ok(text.includes("沒有證實的事一律寫「尚未確認」，禁止推測"));
    assert.equal(out, "目標：修好圖片。結果：尚未確認。");
});

test("購物首頁：台灣網購說法；存著舊出廠的換新，自己寫的不動", async () => {
    const shop = await import("../../lib/shopping-engine");
    const fake = "#推薦1\n[分類]3C 好物\n[名稱]桌上型風扇\n[店鋪]小日子\n[價格]NT$590\n[說明]安靜\n[詳情]三段風速\n[圖示]🌀";
    const { text, out } = await run("購物首頁", fake, () => shop.generateShoppingCatalog(""));
    assert.ok(text.includes("商品名和說明用台灣網購的說法，禁止大陸用語"));
    assert.ok(JSON.stringify(out).includes("桌上型風扇"));
    const old = DEFAULT_SHOPPING_REFRESH_PROMPT.replace("- 全部用台灣繁體中文輸出，商品名和說明用台灣網購的說法，禁止大陸用語和簡體中文。", "- 全部用繁體中文輸出，不要輸出簡體中文。");
    assert.notEqual(old, DEFAULT_SHOPPING_REFRESH_PROMPT);
    assert.equal(upgradeShoppingRefreshPrompt(old), DEFAULT_SHOPPING_REFRESH_PROMPT);
    assert.equal(upgradeShoppingRefreshPrompt("只賣書\n- 全部用繁體中文輸出，不要輸出簡體中文，也不要英文。"), "只賣書\n- 全部用繁體中文輸出，不要輸出簡體中文，也不要英文。");
});

test("舊出廠的主持人提示詞整份換新；改過的行原樣保留", () => {
    const oldScene = "- 每個場景至少做一件推進劇情的事：給一條主線線索/引導玩家去下一個主線地點/讓NPC暗示某個伏筆/揭示一個秘密";
    const oldResolve = "1. 根據每個人的宣言描述結果（成功/失敗/意外後果）";
    assert.ok(DEFAULT_DM_SCENE_PROMPT.includes(upgradeDMPrompt(oldScene)) && upgradeDMPrompt(oldScene) !== oldScene);
    assert.ok(DEFAULT_DM_RESOLVE_PROMPT.includes(upgradeDMPrompt(oldResolve)) && upgradeDMPrompt(oldResolve) !== oldResolve);
    assert.equal(upgradeDMPrompt(`${oldResolve}，越慘越好`), `${oldResolve}，越慘越好`);
    for (const now of [DEFAULT_DM_SCENE_PROMPT, DEFAULT_DM_RESOLVE_PROMPT]) assert.equal(upgradeDMPrompt(now), now);
});

test("舊出廠的預設條目、狀態列、查手機換新；改過的不動", () => {
    const joke = "- 可以插科打諢、吐槽劇情、調侃{{user}}、開玩笑";
    assert.ok(adaptPresetFactoryText(`<adventure_instruction>\n${joke}\n</adventure_instruction>`).includes("禁止提那個世界沒有的事物"));
    assert.ok(adaptPresetFactoryText(`<adventure_instruction>\n${joke}，要好笑\n</adventure_instruction>`).includes(`${joke}，要好笑\n`));
    assert.ok(adaptPresetFactoryText("<reading_instruction>\n回覆簡短自然，像朋友間的討論，不要寫長文分析。\n</reading_instruction>").includes("1 到 3 句"));

    const oldTails: Array<[string, string]> = [["簡潔記錄當前時間、地點、關係溫度和雙方狀態；內容會進入下一輪上下文。", STORY_DEFAULT_STATUS_SCHEME.prompt], ["依次記錄時間、地點、關係與雙方狀態；只輸出結構化純文本，不要自行輸出 HTML。內容會進入下一輪上下文。", STORY_DEFAULT_STATUS_HTML_SCHEME.prompt]];
    for (const [tail, now] of oldTails) {
        for (const head of ["在正文末尾輸出", "在 </content> 之後、<summary> 之前輸出"]) assert.equal(upgradeStoryTailPrompt(`${head} <story_status>，${tail}`), now);
        assert.equal(upgradeStoryTailPrompt(now), now);
        assert.ok(now.includes("關係只寫角色這一邊的感受；使用者只寫看得到的動作"));
        assert.equal(upgradeStoryTailPrompt(`在正文末尾輸出 <story_status>，${tail}再加天氣`), `在正文末尾輸出 <story_status>，${tail}再加天氣`);
    }

    const prompts = createBuiltinPreset().prompts.map(p => p.content);
    const factory = collectCheckPhoneFactoryLines(prompts);
    const olds: Array<[string, string]> = [
        ["phone", "- **通話對象限制**：謹慎🚫出現只屬於{{user}}社交圈（{{user}}朋友圈、{{user}}所在群聊）的角色，這些人可能與{{char}}並沒有交集；與{{char}}同世界、有明確關係的角色不受此限制；來源謹慎選用有曖昧關係的角色，可能會讓{{user}}吃醋。"],
        ["messages", "- **簡訊來源限制**：非必要不要出現{{user}}以及只屬於{{user}}社交圈（朋友圈、群聊）的角色，這部分角色對{{user}}是已知的，若這裡強行出現，會與{{user}}的記憶不符；與{{char}}同世界、有明確關係的角色不受此限制；來源謹慎選用有曖昧關係的角色，可能會讓{{user}}吃醋。"],
    ];
    for (const [id, line] of olds) {
        const wrap = (l: string) => `<checkphone_${id}_instruction>\n${l}\n</checkphone_${id}_instruction>`;
        const next = adaptCheckPhoneFactoryText(wrap(line), factory);
        assert.ok(next.includes("禁止出現曖昧對象。") && !next.includes("吃醋"), id);
        assert.ok(prompts.some(p => p.includes(next.split("\n")[1])), `${id} 跟現在的出廠一樣`);
        assert.equal(adaptCheckPhoneFactoryText(wrap(`${line}家人除外`), factory), wrap(`${line}家人除外`));
    }
});

test("工坊知識與常見問題不再提 test 分支", () => {
    for (const file of ["lib/qa-faq.ts", "lib/qa-knowledge.ts"]) assert.doesNotMatch(fs.readFileSync(file, "utf8"), /test ?分支|test（相容/);
});
