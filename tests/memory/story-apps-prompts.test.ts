// 劇情、漫卷、冒險、共創、閱讀、獨家特調：看真正送出去的內容。
// 舊出廠副本沒改過的行換新、改過的行原樣送；沒有資料的段落整段不送；一次操作只送一次。
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { capture, CHAR, CHAR_NAME, USER_NAME, setupStoryMeet, setWorldView, storyEntries } from "./helpers/story-meet-setup";
import { textOf, type Captured } from "./helpers/her-setup";
import "./helpers/fake-idb";
import { adaptPresetFactoryText } from "../../lib/preset-factory-compat";
import { upgradeDMPrompt } from "../../lib/map-prompt-compat";
import { TONE_RULE } from "../../lib/tone-rule-text";
import { upgradeMixFactoryText, createBuiltinBase, createBuiltinGlass } from "../../lib/mixology/builtin";
import { assembleMixPrompt } from "../../lib/mixology/assembler";

const sink: Captured[] = [];
const at = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const sent = async (id: string) => {
    const entry = (await storyEntries()).find(e => `${e.app}/${e.name}` === id)!;
    const { text, calls } = await capture(sink, entry);
    assert.equal(calls, 1, `${id} 只送一次`);
    assert.doesNotMatch(text, /\{\{(?!user\}\})/, `${id} 沒有沒換掉的變數`);
    return text;
};
const run = async (fn: () => Promise<unknown>) => {
    sink.length = 0;
    await fn().catch(() => undefined);
    assert.equal(sink.length, 1);
    return sink[0].messages.map(textOf).join("\n");
};

before(async () => { await setupStoryMeet(sink); await setWorldView("default"); });

test("漫卷：沒有節拍就不送節拍段落；有節拍、自己改過的照送", async () => {
    const vn = await import("../../lib/vn-storage");
    const { createBuiltinPreset } = await import("../../lib/builtin-preset");
    const { loadPresets, savePresets } = await import("../../lib/settings-storage");
    const text = await sent("漫卷/續寫與選項");
    assert.doesNotMatch(text, /當前節拍/);
    assert.match(text, /【可用立繪】目前沒有立繪，sprite 一律不要寫/);
    assert.ok(text.includes(`sprite="${CHAR_NAME}/落寞"`));

    const session = vn.createOrGetVnSession(CHAR);
    const chapter = session.chapters[session.activeChapterIndex] ?? vn.startNewChapter(session.id, "第一章")!;
    chapter.beats = [{ title: "點燈", description: "把燈點亮" }] as never;
    assert.match(await sent("漫卷/續寫與選項"), /【當前節拍】點燈：把燈點亮/);
    chapter.beats = [];

    const old = loadPresets();
    const preset = createBuiltinPreset();
    savePresets([{ ...preset, prompts: preset.prompts.map(p => p.identifier === "vn_story_beats" ? { ...p, content: `${p.content}\n我自己加的節拍規則` } : p) }]);
    assert.match(await sent("漫卷/續寫與選項"), /我自己加的節拍規則/);
    savePresets(old);
});

test("漫卷總結：台灣繁體、不帶標籤；存過的舊出廠原文也換新，自己寫的不動", async () => {
    const { loadMemoryConfig, saveMemoryConfig } = await import("../../lib/memory-storage");
    const { DEFAULT_VN_SUMMARY_PROMPT } = await import("../../lib/vn-engine");
    const set = (vnSummaryPrompt: string) => saveMemoryConfig({ ...loadMemoryConfig(), vnSummaryPrompt });
    for (const saved of ["", DEFAULT_VN_SUMMARY_PROMPT.replace("台灣繁體中文", "中文")]) {
        set(saved);
        const text = await sent("漫卷/章節總結");
        assert.match(text, /台灣繁體中文/);
        assert.doesNotMatch(text, /<\/?scene/);
        assert.match(text, /站在門口/);
    }
    set("只寫三句話。");
    assert.match(await sent("漫卷/章節總結"), /^【user】\n只寫三句話。\n/);
    set("");
});

test("冒險主持人：同伴帶一小段設定、不帶見不見得到面；範例用隊員的名字；NPC 不必先知道名字", async () => {
    for (const id of ["冒險/事件開場", "冒險/每輪裁定與下一步選項"]) {
        const text = await sent(id);
        assert.match(text, /- 阿澈：阿澈，雲港守燈人，二十六歲。/, id);
        assert.doesNotMatch(text, /另一個世界|謝長安|小雪|"min"|里/, id);
        assert.ok(text.includes(`"${CHAR_NAME}:HP-10"`), id);
        assert.match(text, /所有文字一律用台灣繁體中文/, id);
        assert.match(text, /第一次見面的NPC不會知道隊員的名字/, id);
        const example = text.split("\n").find(line => line.startsWith('{"narration"'))!;
        assert.doesNotThrow(() => JSON.parse(example), `${id} 範例是正確的 JSON`);
    }
});

test("冒險：沒有同伴時不留空的例子與佔位；結局只帶需要的，附上做過的選擇", async () => {
    const rpg = await import("../../lib/map-rpg-engine");
    const { loadApiConfigs } = await import("../../lib/settings-storage");
    const ctx = { worldLore: "群島", currentLocation: "碼頭", eventType: "探索", eventBrief: "一盞燈", companionNames: [], playerName: USER_NAME, recentJournal: ["抵達碼頭"], keyChoices: ["走進燈塔"], gameTime: "第1天" } as never;
    const open = await run(() => rpg.expandEvent(ctx, [], loadApiConfigs()[0]));
    assert.match(open, new RegExp(`隊伍成員：${USER_NAME}\n`));
    assert.match(open, /格式"HP-15"（玩家）。/);
    const end = await run(() => rpg.generateEnding(ctx, loadApiConfigs()[0]));
    assert.match(end, /玩家做過的選擇：走進燈塔/);
    assert.match(end, /日誌：抵達碼頭/);
    assert.doesNotMatch(end, /stat_check|敘事節奏：|擲骰/);
});

test("冒險建立世界：帶上選的同伴；沒選就整段不送", async () => {
    const rpg = await import("../../lib/map-rpg-engine");
    const { loadApiConfigs } = await import("../../lib/settings-storage");
    const go = (names: string[]) => run(() => rpg.generateWorldSkeleton("群島", names, loadApiConfigs()[0], {}));
    assert.match(await go([CHAR_NAME]), /同行角色（玩家的隊友，不要寫成NPC）：\n1\. 阿澈/);
    assert.doesNotMatch(await go([""]), /同行角色/);
});

test("冒險：存過的舊主持人提示詞，沒改的行換新，改過的行原樣送出", async () => {
    const { DEFAULT_DM_RESOLVE_PROMPT } = await import("../../lib/map-rpg-engine");
    const { loadDMPrompts, saveDMPrompts } = await import("../../lib/map-storage");
    const move = '"move_to":"節點名 或 {"{{user}}":"節點名","角色名":"節點名"}"';
    const oldExample = DEFAULT_DM_RESOLVE_PROMPT.split("\n").at(-1)!.replace('"move_to":""', () => move);
    assert.ok(oldExample.includes(move));
    assert.equal(upgradeDMPrompt(oldExample), DEFAULT_DM_RESOLVE_PROMPT.split("\n").at(-1));
    const fixed = "你是RPG世界的DM。主線任務已全部完成，現在要為這個故事寫結局。";
    assert.equal(upgradeDMPrompt(fixed), `${fixed}所有文字一律用台灣繁體中文。`);
    assert.equal(upgradeDMPrompt(`${fixed}結局要悲傷。`), `${fixed}結局要悲傷。`);
    saveDMPrompts({ scene: "", worldGen: "", ending: "", resolve: ["我自己寫的第一行。stat_check里的字我不改", oldExample].join("\n") });
    const text = await sent("冒險/每輪裁定與下一步選項");
    assert.ok(text.includes("我自己寫的第一行。stat_check里的字我不改"));
    assert.ok(!text.includes("角色名\":\"節點名"));
    saveDMPrompts({ scene: "", worldGen: "", ending: "", resolve: "" });
    assert.equal(loadDMPrompts().resolve, "");
});

test("冒險角色、劇情、閱讀：舊預設副本整行沒改的換新，改過的留著", async () => {
    const old = ["<adventure_instruction>", '- 涉及{{user}}時一律用"你"稱呼（對話和動描都是），不要用第三人稱叫名字', "- 禁止用嚴肅、沉重、一本正經的語氣，我改過", "</adventure_instruction>"].join("\n");
    const next = adaptPresetFactoryText(old).split("\n");
    assert.match(next[1], /action 會交給主持人裁定/);
    assert.equal(next[2], "- 禁止用嚴肅、沉重、一本正經的語氣，我改過");
    assert.match(adaptPresetFactoryText("<reading_instruction>\n請以{{char}}的口吻對其中你覺得有趣的段落髮表評論。"), /段落發表評論/);
    assert.match(await sent("冒險/角色回應（事件裡、自由交流）"), /說話方式仍以你的性格為準/);

    const { createBuiltinPreset } = await import("../../lib/builtin-preset");
    for (const id of ["story_output_format", "vn_output_format", "adventure_react", "reading_annotation"]) {
        const content = createBuiltinPreset().prompts.find(p => p.identifier === id)!.content;
        assert.equal(adaptPresetFactoryText(content), content, `${id} 新出廠不會再被換`);
    }
});

test("劇情：狀態列與小劇場的位置說法一致；存過的舊方案換新，自己寫的不動", async () => {
    const st = await import("../../lib/story-engine");
    const { upgradeStoryTailPrompt, STORY_DEFAULT_STATUS_SCHEME } = await import("../../lib/story-storage");
    const old = STORY_DEFAULT_STATUS_SCHEME.prompt.replace("在 </content> 之後、<summary> 之前輸出", "在正文末尾輸出");
    assert.notEqual(old, STORY_DEFAULT_STATUS_SCHEME.prompt);
    assert.equal(upgradeStoryTailPrompt(old), STORY_DEFAULT_STATUS_SCHEME.prompt);
    assert.equal(upgradeStoryTailPrompt(`${old}再加一行天氣。`), `${old}再加一行天氣。`);
    assert.equal(upgradeStoryTailPrompt(""), "");
    const history = [{ id: "s1", sessionId: "ss", role: "user", rawContent: "我走到他旁邊。", renderedContent: "我走到他旁邊。", createdAt: at(3) }] as never;
    const text = await run(() => st.generateStoryCompletion(CHAR, history, { settings: {} as never }));
    assert.doesNotMatch(text, /在正文末尾輸出|轉賬|微信|字首/);
    assert.match(text, /在 <\/content> 之後、<summary> 之前輸出 <story_status>/);
});

test("閱讀：舊批註不寫成輸出格式；陪讀聊天剛說的話只送一次，之前的私聊也還在", async () => {
    const rd = await import("../../lib/reading-engine");
    const cs = await import("../../lib/chat-storage");
    const book = { id: "b1", title: "海邊的日子", format: "txt", totalChapters: 1, createdAt: at(100) } as never;
    const chapter = { id: "c0", bookId: "b1", index: 0, title: "第一章", paragraphs: ["港口的燈還沒有熄。", "信是昨天到的。"] } as never;
    const notes = [{ id: "a1", bookId: "b1", chapterIndex: 0, paragraphIndex: 0, characterId: CHAR, characterName: CHAR_NAME, content: "這盞燈很像。", createdAt: at(9) }] as never;
    const session = { id: "rs", contactId: CHAR, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" } as never;
    cs.saveChatSessions([session]);
    cs.pushChatMessage({ sessionId: "rs", role: "user", content: "我今天買了向日葵", status: "sent" } as never);

    const annotate = await run(() => rd.generateAnnotations(book, chapter, notes, CHAR));
    assert.match(annotate, /第 1 段，阿澈寫過：這盞燈很像。\n（以上是已經寫過的，不要重複同樣的內容）/);
    assert.match(annotate, /發表評論/);
    assert.match(annotate, /我今天買了向日葵/, "批註照樣帶最近的私聊");
    assert.doesNotMatch(await run(() => rd.generateAnnotations(book, chapter, [], CHAR)), /已經寫過的/);

    cs.pushChatMessage({ sessionId: "rs", role: "user", content: "這盞燈像不像你那邊的", status: "sent", origin: "reading_discuss", mediaData: { readingBookTitle: "海邊的日子" } } as never);
    const chat = await run(() => rd.generateReadingChat(session, book, { chapterTitle: "第一章", chapterContent: "[1] 港口的燈還沒有熄。", annotations: [] } as never, CHAR));
    assert.equal(chat.split("這盞燈像不像你那邊的").length - 1, 1);
    assert.equal(chat.split("我今天買了向日葵").length - 1, 1);
});

test("閱讀：反應跟著書走、不爆雷、不損她；批註和討論都有，只有一次；改過的預設不蓋掉", async () => {
    const rd = await import("../../lib/reading-engine");
    const mood = await import("../../lib/reading-mood");
    const { createBuiltinPreset } = await import("../../lib/builtin-preset");
    const book = { id: "b1", title: "海邊的日子", format: "txt", totalChapters: 1, createdAt: at(100) } as never;
    const chapter = { id: "c0", bookId: "b1", index: 0, title: "第一章", paragraphs: ["港口的燈還沒有熄。", "信是昨天到的。"] } as never;
    const session = { id: "rs2", contactId: CHAR, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" } as never;
    const annotate = await run(() => rd.generateAnnotations(book, chapter, [], CHAR));
    const chat = await run(() => rd.generateReadingChat(session, book, { chapterTitle: "第一章", chapterContent: "[1] 港口的燈還沒有熄。", annotations: [] } as never, CHAR));
    for (const [name, text] of [["批註", annotate], ["討論", chat]] as const) {
        assert.equal(text.split(TONE_RULE).length - 1, 1, `${name}：口氣規則一次`);
        for (const rule of ["心情跟著書走", "禁止爆雷", "禁止拿書裡的事貶低", "禁止編造", "本來就知道這本書的，也禁止講出或暗示"]) assert.equal(text.split(rule).length - 1, 1, `${name}：${rule}`);
        assert.match(text, /禁止用星號（\*）或括號包裹動作描寫、神態描寫或旁白/);
    }
    assert.match(annotate, /只能根據那一段和它前面的內容/);
    assert.match(annotate, /用 \[批註:段落序號\]評論內容\[\/批註\] 格式輸出/);
    assert.match(chat, /只能講到.+目前讀到的段落/);
    assert.doesNotMatch(annotate + chat, /可以吐槽、感嘆/);
    for (const [id, old, fresh] of [["reading_annotation", mood.LEGACY_ANNOTATION_REACT_RULE, mood.ANNOTATION_REACT_RULE], ["reading_discuss", mood.LEGACY_DISCUSS_FOCUS_LINE, mood.DISCUSS_FOCUS_LINE]] as const) {
        const now = createBuiltinPreset().prompts.find(p => p.identifier === id)!.content;
        const before = now.replace(fresh, old);
        assert.notEqual(before, now);
        assert.equal(adaptPresetFactoryText(before), now, `${id} 沒改過的舊副本換新`);
        assert.equal(adaptPresetFactoryText(now), now, `${id} 不會重複換`);
        const mine = before.replace(old, `${old}我自己加的`);
        assert.equal(adaptPresetFactoryText(mine), mine, `${id} 改過的留著`);
    }
});

test("共創：沒有章節時說先建章，照做真的建得出來；沒填的副題不送；歸檔與總結要繁體", async () => {
    const write = await sent("共創/寫作");
    assert.match(write, /先用「編輯」動作新建第一章/);
    assert.doesNotMatch(write, /- 副題：|主動維護它；/);
    assert.doesNotMatch(await sent("共創/討論"), /新建第一章/);
    const { parseCoCreateToolFlow, executeCoCreateToolCalls } = await import("../../lib/cocreate-tools");
    const { createDefaultCoCreateSession } = await import("../../lib/cocreate-storage");
    const { toolCalls } = parseCoCreateToolFlow('[執行動作: 編輯({"path":"章節/01","new":"霧先起。"})]');
    const made = executeCoCreateToolCalls(createDefaultCoCreateSession(CHAR, "範例"), toolCalls, 1);
    assert.equal(made.session.chapters[0]?.content, "霧先起。");
    for (const id of ["共創/章節歸檔", "共創/對話總結成記憶"]) assert.match(await sent(id), /台灣繁體中文/, id);
});

test("獨家特調：人稱照開場白、不再一個說第一視角一個說第三人稱；沒裝任何材料也要求繁體", () => {
    const card = { kind: "character", id: "c", name: "守燈人", charName: CHAR_NAME, openings: ["我把燈舉高。"], createdAt: 0, updatedAt: 0 } as never;
    assert.match(assembleMixPrompt({ character: card, materials: {} }).system, /所有文字一律用台灣繁體中文/);
    const oldBase = "你將完全成為「{{char}}」，以第一視角活在故事裡，與「{{user}}」進行沉浸式角色扮演。";
    const copy = { ...createBuiltinBase(), id: "mine", content: `${oldBase}\n- 我自己加的規則` };
    const text = assembleMixPrompt({ character: card, materials: { base: [copy], glass: [createBuiltinGlass()] }, userName: USER_NAME }).system;
    assert.doesNotMatch(text, /第一視角|第三人稱敘述/);
    assert.match(text, /人稱照開場白/);
    assert.match(text, /我自己加的規則/);
    assert.equal(upgradeMixFactoryText(`${oldBase}我改過`), `${oldBase}我改過`);
});
