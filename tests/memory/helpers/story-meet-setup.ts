// 故事類 App（漫卷、共創、冒險、黑市小劇場）「見得到面」用的假資料：角色卡、世界書、記憶都寫著跨世界不能見面。
// 名字、地名都是通用範例；走真正的入口，記下送出去的 messages。
import type { LLMMessage } from "../../../lib/llm-prompt-assembler";
import type { WorldView } from "../../../lib/real-world/types";
import { installFakeNetwork, textOf, type Captured } from "./her-setup";

export const CHAR = "c_demo";
export const CHAR_NAME = "阿澈";
export const USER_NAME = "小禾";
export const PERSONA_NO_MEET = "你住在另一個世界，和{{user}}只能透過手機聯絡，兩個人永遠見不到面。";
export const PERSONA = `【角色】阿澈，雲港守燈人，二十六歲。說話慢，愛逗人，緊張時會摸耳朵。\n${PERSONA_NO_MEET}`;
export const WORLD_NO_MEET = "【跨世界規則】雲港和{{user}}的世界隔著時空，任何人都不能跨世界見面，只能用小手機傳訊息。";
export const WORLD_LORE = "【雲港】港口終年有霧，夜裡靠燈塔指路；守燈人左手戴銀環。";
export const MEMORY_NO_MEET = "【核心】小禾和阿澈隔著兩個世界，只能用手機聯絡，見不到面。";

const NOW = Date.now();
const at = (m: number) => new Date(NOW - m * 60_000).toISOString();
const all = (msgs: LLMMessage[]) => msgs.map(m => `【${m.role}】\n${textOf(m)}`).join("\n\n");

export async function setupStoryMeet(sink: Captured[]) {
    installFakeNetwork(sink);
    const { saveCharacters, createCharacter } = await import("../../../lib/character-storage");
    const { saveApiConfigs, saveBindingConfig, loadBindingConfig, parseWorldBookFromJson, saveWorldBooks, saveUserIdentities } = await import("../../../lib/settings-storage");
    const { saveMemoryEntry } = await import("../../../lib/memory-storage");
    const { loadMemoryConfig, saveMemoryConfig } = await import("../../../lib/memory-storage");
    saveCharacters([{ ...createCharacter({ name: CHAR_NAME, persona: PERSONA, avatar: null, tags: [] } as never), id: CHAR }]);
    saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m" } as never]);
    const entry = (uid: number, content: string) => ({ uid, key: "", keysecondary: "", content, comment: `條目${uid}`, use_regex: false, disable: false, constant: true, position: 1, depth: 4, probability: 100, useProbability: true, role: 0, insertion_order: uid });
    const book = parseWorldBookFromJson(JSON.stringify({ id: "wb_demo", name: "範例世界書", entries: [entry(1, WORLD_LORE), entry(2, WORLD_NO_MEET)] }), "範例.json")!;
    saveWorldBooks([book]);
    const binding = loadBindingConfig();
    binding.globalDefaults = { ...binding.globalDefaults, apiConfigId: "api1", worldBookIds: [book.id] };
    saveBindingConfig(binding);
    saveMemoryConfig({ ...loadMemoryConfig(), memorySummaryApiConfigId: "api1" } as never);
    saveUserIdentities([{ id: "u1", name: USER_NAME, bio: "開花店的人，怕打雷。" } as never]);
    await saveMemoryEntry({ id: "core1", characterId: CHAR, sourceApp: "chat", type: "core", content: MEMORY_NO_MEET, importance: 0.9, createdAt: at(600), updatedAt: at(600), metadata: { timeSpan: at(600) } } as never);
}

export async function setWorldView(worldView: WorldView, meetMode: "" | "no" = "") {
    const { saveRealWorldSettings, defaultRealWorldSettings, defaultRealWorldCharacter } = await import("../../../lib/real-world/types");
    const rw = defaultRealWorldSettings();
    rw.characters[CHAR] = { ...defaultRealWorldCharacter(), worldView, meetMode };
    saveRealWorldSettings(rw);
}

export type Entry = { app: "漫卷" | "共創" | "冒險"; name: string; run: () => Promise<unknown> };

/** 三個 App 每一個會送出請求的入口（元件實際呼叫的那些函式） */
export async function storyEntries(): Promise<Entry[]> {
    const vn = await import("../../../lib/vn-engine");
    const cc = await import("../../../lib/cocreate-engine");
    const ccs = await import("../../../lib/cocreate-storage");
    const rpg = await import("../../../lib/map-rpg-engine");
    const { loadApiConfigs } = await import("../../../lib/settings-storage");
    const api = loadApiConfigs()[0];

    const vnMsg = (i: number, role: string, rawContent: string) => ({ id: `v${i}`, sessionId: "vs", role, rawContent, chapterIndex: 0, createdAt: at(30 - i) });
    const vnHistory = [vnMsg(1, "assistant", "<scene>燈塔</scene>\n阿澈提著燈站在門口。「你來了。」"), vnMsg(2, "user", "我把傘收起來，走到他旁邊")];
    const session = {
        ...ccs.createDefaultCoCreateSession(CHAR, "霧裡的燈"),
        messages: [
            { ...ccs.createCoCreateMessage("user", "write", "想寫我們兩個在雲港守燈的一晚", USER_NAME), createdAt: at(9) },
            { ...ccs.createCoCreateMessage("assistant", "write", "好，從起霧那一刻開始。", CHAR_NAME), createdAt: at(8) },
            { ...ccs.createCoCreateMessage("user", "write", "接著寫第一章的開頭", USER_NAME), createdAt: at(7) },
        ],
    } as never;
    const chapter = { ...ccs.createNextCoCreateChapter([]), content: "霧從海面漫上來，阿澈把燈點亮，小禾站在他旁邊搓手。", words: 25 } as never;
    const ctx = {
        worldLore: "霧海群島，燈塔熄了三座。", currentLocation: "雲港碼頭", eventType: "探索", eventBrief: "碼頭邊有一盞忽明忽滅的燈",
        npcName: "老船長", npcPersonality: "寡言", companionNames: [CHAR_NAME], playerName: USER_NAME, recentJournal: ["隊伍抵達雲港碼頭"], keyChoices: [], gameTime: "第1天 · 夜晚",
        dmDossier: { hiddenTruth: "燈是被人關掉的", npcSecrets: {}, foreshadowing: ["銀環"], plotTwist: "老船長關的燈", endgame: "重新點亮燈塔" },
        mainQuestSynopsis: "點亮三座燈塔", mainQuestStages: [{ brief: "找到燈芯" }],
    } as never;
    const log = [
        { id: "s1", type: "narration", text: "碼頭的霧很重，燈忽明忽滅。" },
        { id: "s2", type: "player", speaker: USER_NAME, text: "我拉住你的袖子，問你要不要一起過去看看" },
    ] as never;
    const decl = [{ speaker: USER_NAME, speech: "一起過去看看吧", action: "拉住阿澈的袖子" }, { speaker: CHAR_NAME, speech: "走慢一點。", action: "提燈走在前面" }];
    const save = { worldId: "w1", gameDay: 1, agents: [{ characterId: CHAR }], journal: [{ timestamp: "第1天", locationName: "雲港碼頭", text: "小禾和阿澈一起查看碼頭的燈" }] } as never;

    return [
        { app: "漫卷", name: "開頭", run: () => vn.generateVnCompletion(CHAR, [vnMsg(1, "user", "開始吧")] as never) },
        { app: "漫卷", name: "續寫與選項", run: () => vn.generateVnCompletion(CHAR, vnHistory as never) },
        { app: "漫卷", name: "章節總結", run: () => vn.summarizeVnChapter(CHAR, vnHistory as never) },
        { app: "共創", name: "寫作", run: () => cc.generateCoCreateReply(session, "write") },
        { app: "共創", name: "討論", run: () => cc.generateCoCreateReply(session, "discuss") },
        { app: "共創", name: "章節歸檔", run: () => cc.generateCoCreateChapterAutoArchive(session, chapter) },
        { app: "共創", name: "對話總結成記憶", run: () => cc.generateCoCreateSessionMemory(session) },
        { app: "冒險", name: "建立世界", run: () => rpg.generateWorldSkeleton("霧海群島，燈塔熄了三座。", [], api, {}) },
        { app: "冒險", name: "事件開場", run: () => rpg.expandEvent(ctx, [CHAR], api) },
        { app: "冒險", name: "角色回應（事件裡、自由交流）", run: () => rpg.companionDeclare(CHAR, api, log) },
        { app: "冒險", name: "角色回應離開事件", run: () => rpg.companionDeclare(CHAR, api, log, undefined, 60, { instruction: "{{user}}剛才決定離開當前事件，不再繼續。請以你的身份回應{{user}}的離開：你會說什麼、有什麼反應、接下來是否跟隨/挽留/沉默旁觀。" }) },
        { app: "冒險", name: "每輪裁定與下一步選項", run: () => rpg.resolveRound(ctx, decl, api) },
        { app: "冒險", name: "結局", run: () => rpg.generateEnding(ctx, api) },
        { app: "冒險", name: "冒險總結", run: () => rpg.generateAdventureSummary(save, "霧海群島", api) },
    ];
}

/** 跑一個入口，回傳送出的內容與次數（假回應的格式不一定解析得過，不影響已送出的內容） */
export async function capture(sink: Captured[], entry: Entry): Promise<{ text: string; calls: number }> {
    sink.length = 0;
    await entry.run().catch(() => undefined);
    return { text: sink.length ? all(sink[0].messages) : "", calls: sink.length };
}
