// 小助手工具：同名不亂挑、壞參數不寫入、群聊不套私聊設定、回報照實
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { createCharacterWorldGroup, loadCharacterWorldGroups, saveCharacterWorldGroups } from "../../lib/character-world-storage";
import { createOrGetSession, createGroupSession, saveChatSessions, loadChatSessions } from "../../lib/chat-storage";
import { clearStatusRegionConfig, GLOBAL_CHAT_STATUS_REGION_ID, hasOwnStatusRegionConfig, saveStatusRegionConfig } from "../../lib/chat-status-region";
import { createPreset, createRegexGroup, createWorldBook, loadRegexes, loadWorldBooks, saveApiConfigs, saveBindingConfig, loadBindingConfig, saveRegexes, saveWorldBooks } from "../../lib/settings-storage";
import { createOrGetStorySession, loadStorySessions } from "../../lib/story-storage";
import { loadDIYTemplates, loadWidgets, saveDIYTemplates, saveWidgets } from "../../lib/widget-storage";
import { buildMascotPackageSchemaPrompt, executeMascotToolCall } from "../../lib/mascot-tools";
import * as engine from "../../lib/mascot-engine";
import * as clip from "../../lib/clip-text";
import * as prompts from "../../lib/mascot-prompts";
import { readFileSync } from "node:fs";
import ts from "typescript";

const page = (fields: Record<string, string> = {}, name = "desktop", mode = "viewing") => ({ page: name, mode, label: "頁面", fields });
const go = (name: string, args: Record<string, unknown> = {}, context = page()) =>
    executeMascotToolCall({ name, args } as never, { pageContext: context } as never);
const fails = async (name: string, args: Record<string, unknown>) => assert.equal((await go(name, args)).success, false, `${name} ${JSON.stringify(args)}`);
const card = (id: string, name: string) => ({ id, name, avatar: null, persona: `人設${id}`, personality: "開朗", exampleDialogue: "晚點見", timeZone: "Asia/Tokyo", createdAt: "2026-01-01", updatedAt: "2026-01-01" }) as never;
const characters = () => saveCharacters([card("one", "晴"), card("two", "晴")]);

test("同名角色：照正在編輯的那張，沒有就請指定 id；空名和撞名不收", async () => {
    characters();
    const editing = page({ _characterId: "two" }, "character", "editing");
    assert.match(String((await go("讀取角色", { name: "晴" }, editing)).data), /人設two[\s\S]*/);
    await fails("讀取角色", { name: "晴" });
    assert.match(String((await go("讀取角色", { name: "one" })).data), /晚點見[\s\S]*/);
    assert.match(String((await go("讀取角色", { name: "one" })).data), /Asia\/Tokyo/);
    await go("更新角色欄位", { name: "晴", field: "persona", value: "改了" }, editing);
    assert.deepEqual(loadCharacters().map((c) => c.persona), ["人設one", "改了"]);
    saveCharacters([card("one", "晴"), card("two", "雨")]);
    await fails("更新角色欄位", { name: "雨", field: "name", value: "晴" });
    await fails("更新角色欄位", { name: "雨", field: "name", value: "　" });
    await fails("建立角色", { name: " ", persona: "人", personality: "靜" });
});

const entry = (uid: string, comment: string, extra: Record<string, unknown> = {}) => ({ uid, comment, content: `內容${uid}`, key: "回家", constant: false, position: 0, disable: false, insertion_order: 100, use_regex: false, ...extra }) as never;
const book = (...entries: never[]) => { const value = createWorldBook("雨季"); value.entries = entries; saveWorldBooks([value]); return value; };
const change = (field: string, value: unknown) => go("更新詞條", { worldbook: "雨季", entryUid: "t", field, value });

test("世界書：同名、重複編號不猜；壞的布林、位置、空內容不寫入；讀得到啟用條件", async () => {
    const first = book(entry("t", "約定"), entry("t", "另一個"));
    await fails("刪除詞條", { worldbook: "雨季", entryUid: "t" });
    assert.equal(loadWorldBooks()[0].entries.length, 2);
    saveWorldBooks([first, { ...first, id: "b2" }]);
    await fails("更新詞條", { worldbook: "雨季", entryUid: "t", field: "content", value: "新" });
    book(entry("t", "約定"));
    assert.equal((await change("constant", " TRUE ")).success, true);
    for (const value of ["-1", "1.8", "1,000", "", "１"]) assert.equal((await change("position", value)).success, false, value);
    await fails("更新詞條", { worldbook: "雨季", entryUid: "t", field: "constant", value: "是" });
    assert.equal(loadWorldBooks()[0].entries[0].constant, true);
    await fails("建立詞條", { worldbook: "雨季", comment: "空", content: "  ", key: "a" });
    await fails("建立詞條", { worldbook: "雨季", comment: "無詞", content: "x", key: " " });
    assert.equal((await go("建立詞條", { worldbook: " 雨季 ", comment: "新", content: "x", key: "a", constant: "false" })).success, true);
    assert.equal(loadWorldBooks().length, 1);
    assert.equal(loadWorldBooks()[0].entries.at(-1)?.constant, false);
    book(entry("t", "約定", { disable: true, probability: 0, useProbability: true, scanDepth: 1, keySecondary: "潮汐", scenes: ["private"] }));
    const read = String((await go("讀取詞條", { worldbook: "雨季", entryComment: "約定" })).data);
    for (const part of [/停用/, /機率：0/, /掃描深度：1/, /潮汐/, /private/]) assert.match(read, part);
});

test("卷宗和關係：空名、含糊名、不存在的關係都不動", async () => {
    saveCharacters([card("one", "晴"), card("two", "晴天")]);
    saveCharacterWorldGroups([]);
    createCharacterWorldGroup("海港"); createCharacterWorldGroup("海島");
    const before = JSON.stringify(loadCharacterWorldGroups());
    await fails("移動角色到世界", { characterName: "", worldName: "海港" });
    await fails("更新世界描述", { name: "", description: "下雨" });
    await fails("刪除世界卷宗", { name: "海" });
    await fails("建立世界卷宗", { name: "海港" });
    await fails("刪除關係", { worldName: "海港", relationId: "沒有" });
    assert.equal(JSON.stringify(loadCharacterWorldGroups()), before);
});

test("聊天室：名字完全相同的優先；群聊不套私聊的全域狀態列；寫一次只通知一次", async () => {
    saveCharacters([card("one", "晴"), card("two", "雨")]);
    const group = createGroupSession("晴天群", ["one", "two"]);
    const single = createOrGetSession("one");
    saveChatSessions([group, { ...single, alias: "朋友" }]);
    clearStatusRegionConfig(group.id);
    const config = { contract: "[狀態列]私聊約定[/狀態列]", renderHtml: "<div></div>", previewRaw: "心情=好" };
    saveStatusRegionConfig(GLOBAL_CHAT_STATUS_REGION_ID, { ...config, mode: "custom" });
    assert.doesNotMatch(String((await go("讀取線上狀態列", { sessionName: "晴天群" })).data), /私聊約定/);
    let updates = 0;
    window.addEventListener("chat-status-region-updated", () => { updates++; });
    assert.equal((await go("寫線上狀態列", { sessionName: "晴", ...config })).success, true);
    assert.equal(updates, 1);
    assert.equal(hasOwnStatusRegionConfig(group.id), false);
    await go("覆寫CSS", { location: "chat_session", sessionName: "晴", css: " a{} " });
    assert.equal(loadChatSessions().find((s) => s.id === group.id)?.customCSS, undefined);
    await fails("寫線上狀態列", { sessionName: "晴天群", ...config, contract: "[/狀態列]資料[狀態列]" });
    await fails("寫線上狀態列", { sessionName: "晴天群", ...config, previewRaw: " " });
});

test("劇情：同名主線分線照目前這個；反向標籤、只傳關閉不算成功", async () => {
    characters();
    const main = createOrGetStorySession("one");
    const branch = createOrGetStorySession("one", { branchId: "branch" });
    await go("覆寫CSS", { location: "story", sessionName: "晴", css: "x{}" }, page({ storySessionId: main.id }));
    assert.equal(loadStorySessions().find((s) => s.id === main.id)?.customCSS, "x{}");
    assert.notEqual(loadStorySessions().find((s) => s.id === branch.id)?.customCSS, "x{}");
    const target = { kind: "status", sessionName: main.id };
    await fails("建立劇情方案", { ...target, name: "反", prompt: "</story_status>晚<story_status>", preview: "晚", renderHtml: "<b></b>" });
    await fails("更新劇情方案", { ...target, activate: false });
});

const prompt = (identifier: string, content: string) => ({ name: identifier, identifier, role: "system", content, enabled: true, tags: ["chat", "text"] });
const preset = (name: string) => ({ ...createPreset(name), prompts: ["a", "b"].map((id) => prompt(id, `${name}規則`)), prompt_order: [{ identifier: "b", enabled: true }, { identifier: "a", enabled: false }] });

// 預設存在 IndexedDB，測試環境沒有：只把預設的讀寫換成記憶體替身，工具本身是原檔
function withPresets(initial: unknown[]) {
    let presets = initial as Array<{ id: string; name: string; prompts: Array<{ identifier: string }>; prompt_order?: Array<{ identifier: string; enabled: boolean }> }>;
    const stub = {
        ensureSettingsStorageHydrated: async () => {}, createPreset,
        loadPresets: () => structuredClone(presets),
        savePresetsAsync: async (next: typeof presets) => { presets = structuredClone(next); },
    };
    const code = ts.transpileModule(readFileSync("lib/mascot-tools.ts", "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const out = {} as { executeMascotToolCall: typeof executeMascotToolCall };
    const deps: Record<string, unknown> = { "./settings-storage": stub, "./clip-text": clip, "./mascot-prompts": prompts };
    Function("exports", "require", code)(out, (id: string) => deps[id] ?? {});
    const go = (name: string, args: Record<string, unknown> = {}) => out.executeMascotToolCall({ name, args } as never, { pageContext: page() } as never);
    return { go, loadPresets: () => presets, fails: async (name: string, args: Record<string, unknown>) => assert.equal((await go(name, args)).success, false, `${name} ${JSON.stringify(args)}`) };
}

test("預設：名字完全相同優先、順序和開關保留、壞參數不寫入", async () => {
    const { go, loadPresets, fails } = withPresets([preset("雨夜"), preset("雨")]);
    const rain = () => loadPresets().find((p) => p.name === "雨")!;
    assert.match(String((await go("讀取預設", { name: "雨" })).data), /name: 雨\n/);
    assert.match(String((await go("列出預設")).data), /雨 — 通用型/);
    const presetId = rain().id;
    for (const insertAfterIndex of [-1, 0.8, 2]) await fails("新增預設條目", { presetId, name: "三", insertAfterIndex });
    await fails("新增預設條目", { presetId, name: "◇ 記憶", content: "不可遺漏" });
    await fails("更新預設條目", { presetId, promptIndex: 0, field: "identifier", value: "b" });
    await fails("更新預設條目", { presetId, promptIndex: 0, field: "role", value: "xyz" });
    await fails("更新預設條目", { presetId, promptIndex: 0.5, field: "content", value: "換" });
    await fails("更新預設資訊", { presetId, name: "雨夜" });
    assert.equal((await go("新增預設條目", { presetId, name: "三", content: "新" })).success, true);
    assert.deepEqual(rain().prompt_order?.map((e) => e.identifier), ["b", "a", "三"]);
    assert.equal((await go("更新預設條目", { presetId, promptIndex: 0, field: "identifier", value: "new" })).success, true);
    assert.deepEqual(rain().prompt_order?.[1], { identifier: "new", enabled: false });
    await fails("建立劇情預設", { name: "重複標記", prompts: [{ name: "◇ 核心記憶" }, { name: "◇ 核心記憶" }] });
    await go("建立劇情預設", { name: "同名段落", prompts: [{ name: "段落", content: "甲" }, { name: "段落", content: "乙" }] });
    assert.equal(new Set(loadPresets().find((p) => p.name === "同名段落")!.prompts.map((p) => p.identifier)).size, 2);
});

test("正則：範圍四選一、語法和深度不對就整組不建", async () => {
    saveRegexes([]);
    const rule = { scriptName: "換", findRegex: "雨", replaceString: "夜", tags: ["chat", "text"] };
    for (const extra of [{ tags: undefined }, { tags: ["group_chat", "story"] }, { findRegex: "(" }, { minDepth: 2, maxDepth: 0 }]) {
        await fails("建立正則組", { name: "雨", rules: [{ ...rule, ...extra }] });
    }
    assert.equal(loadRegexes().length, 0);
    assert.equal((await go("建立正則組", { name: "雨", rules: [{ ...rule, maxDepth: 0 }] })).success, true);
    await fails("更新正則規則", { groupName: "雨", ruleId: loadRegexes()[0].rules[0].id, updates: { findRegex: "/(/g" } });
    saveRegexes([createRegexGroup("雨夜"), createRegexGroup("雨")]);
    assert.match(String((await go("讀取正則組", { name: "雨" })).data), /name: 雨\n/);
});

test("桌面和導航：頁碼只收 1～9；圖片模板不收 HTML；沒有的頁面不說跳到了", async () => {
    saveWidgets([]);
    saveDIYTemplates([{ id: "diy-t", name: "圖示", size: "1x1", htmlString: "<b></b>", mode: "code" }] as never);
    for (const value of [0, -1, 1.8, 10]) await fails("擺放元件", { type: "diy-t", page: value });
    assert.equal(loadWidgets().length, 0);
    const made = await go("建立DIY元件", { name: "新", size: "1x1", htmlString: "<b></b>", page: 0 });
    assert.equal(made.success, true);
    assert.match(String(made.data), /沒擺上桌面/);
    await fails("檢視桌面佈局", { page: 1.5 });
    saveDIYTemplates([{ ...loadDIYTemplates()[0], mode: "image" }]);
    await fails("更新DIY元件", { templateId: "diy-t", htmlString: "<i></i>" });
    await fails("導航", { page: "missing_door" });
    assert.equal((await go("導航", { page: "chat" })).success, true);
});

test("工具說明不指向不存在的動作", () => {
    assert.doesNotMatch(buildMascotPackageSchemaPrompt("css_pack"), /追加CSS\(/);
    assert.doesNotMatch(buildMascotPackageSchemaPrompt("preset_pack"), /建立預設\(/);
});

test("送出的內容：世界書頁帶綁定角色；角色編輯頁講明讀不到未儲存的修改", async () => {
    const sent: string[] = [];
    globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
        sent.push(init.body);
        return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "好" } }] })}\n\n`);
    }) as never;
    for (const native of [true, false]) {
        saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m", enableNativeTools: native } as never]);
        const binding = loadBindingConfig();
        saveBindingConfig({ ...binding, mascotApiConfigId: "api1", globalDefaults: { ...binding.globalDefaults, apiConfigId: "api1" } });
        sent.length = 0;
        await engine.mascotChatWithTools(page({ boundCharacters: "江雨城" }, "worldbook", "editing"), [{ role: "user", text: "寫" }] as never, []);
        await engine.mascotChatWithTools(page({ persona: "還沒存" }, "character", "editing"), [{ role: "user", text: "看" }] as never, []);
        assert.match(sent[0], /江雨城/);
        assert.match(sent[1], /還沒儲存的修改你讀不到/);
        assert.doesNotMatch(sent[1], /還沒存/);
    }
});
