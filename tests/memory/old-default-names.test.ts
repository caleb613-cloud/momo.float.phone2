// 舊資料存下來的簡體預設名字：讀取時換成現在的寫法；她自己取的不動；預設世界可以改名、不能刪
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import * as worlds from "../../lib/character-world-storage";
import { kvGet, kvSet } from "../../lib/kv-db";
import { executeMascotToolCall } from "../../lib/mascot-tools";
import { loadCoCreateLibrary } from "../../lib/cocreate-storage";
import { currentDefaultName } from "../../lib/old-default-names";
import { loadUserIdentities, loadVoiceConfigs, saveUserIdentities, saveVoiceConfigs } from "../../lib/settings-storage";
import { loadStoryGroups, loadStorySchemeRepository } from "../../lib/story-storage";
import { normalizeThemeProfile } from "../../lib/theme-types";
import { loadWalletState } from "../../lib/wallet-storage";

const HOME = worlds.DEFAULT_CHARACTER_WORLD_ID, WORLDS = "ai_phone_character_worlds_v1";
type Group = worlds.CharacterWorldGroup;
const group = (over: Partial<Group>): Group => ({ id: HOME, name: "默认世界", description: "", memberIds: [], relations: [], createdAt: "2026-11-01", updatedAt: "2026-11-01", ...over });
function two(over: Partial<Group> = {}, more: Group[] = []) {
    const { id: a } = newChar(); const b = `${a}b`;
    saveCharacters([a, b].map((id, i) => ({ ...createCharacter({ name: ["林澄", "小禾"][i], persona: "店員", avatar: null }), id })));
    const relations = [{ id: "r", fromCharacterId: a, toCharacterId: b, label: "同學" }];
    kvSet(WORLDS, JSON.stringify([group({ memberIds: [a, b], relations, ...over }), ...more]));
    return { a, b };
}

test("舊的預設世界顯示繁體，成員和關係不動，光是讀取不改寫存檔", () => {
    const { a, b } = two(); const saved = kvGet(WORLDS);
    const [home] = worlds.loadCharacterWorldGroups();
    assert.equal(home.name, "預設世界");
    assert.deepEqual(home.memberIds, [a, b]); assert.equal(home.relations.length, 1);
    assert.equal(kvGet(WORLDS), saved);
});

test("只認預設世界那一個、名字一模一樣的；自己取的簡體名字照留", () => {
    two({ name: "默认世界二" }, [group({ id: "w", name: "默认世界" })]);
    assert.deepEqual(worlds.loadCharacterWorldGroups().map(g => g.name), ["默认世界二", "默认世界"]);
    for (const own of ["海边", "主线剧情二", "文风方案", "toString", ""]) assert.equal(currentDefaultName(own), own);
    assert.equal(currentDefaultName("文风方案 5"), "文風方案 5");
});

test("沒取過名字的預設世界不送世界觀那行，描述和關係照送；改名後就送", () => {
    const { a } = two({ description: "靠海的小鎮" });
    const text = worlds.formatCharacterRelationsForPrompt(a);
    assert.doesNotMatch(text, /當前世界觀|預設世界|默认世界/);
    assert.match(text, /世界觀描述：靠海的小鎮/); assert.match(text, /林澄是小禾的同學/);
    worlds.renameCharacterWorldGroup(HOME, "霧港");
    assert.match(worlds.formatCharacterRelationsForPrompt(a), /當前世界觀：霧港。/);
    assert.equal(worlds.loadCharacterWorldGroups()[0].relations.length, 1);
    worlds.deleteCharacterWorldGroup(HOME);
    assert.equal(worlds.loadCharacterWorldGroups()[0].name, "霧港", "照舊不能刪");
    assert.equal(loadCharacters().length, 2);
});

test("別處的舊預設名字：身份、語音、劇情、主題、錢包", () => {
    saveUserIdentities([{ id: "u", name: "匿名用户" }, { id: "v", name: "小晴" }] as never);
    assert.deepEqual(loadUserIdentities().map(i => i.name), ["匿名使用者", "小晴"]);
    saveVoiceConfigs([{ id: "v", name: "新语音配置" }] as never);
    assert.equal(loadVoiceConfigs()[0].name, "新語音配置");
    kvSet("ai_phone_story_scheme_repo_v1", JSON.stringify({ proseStyleSchemes: [{ id: "style-natural", name: "自然文风", prompt: "她改过的" }], statusSchemes: [{ id: "s", name: "关系温度卡" }] }));
    const repo = loadStorySchemeRepository();
    const natural = repo.proseStyleSchemes.find(item => item.id === "style-natural")!;
    assert.equal(natural.name, "自然文風"); assert.equal(natural.prompt, "她改过的", "內容不轉");
    assert.equal(repo.statusSchemes[0].name, "關係溫度卡");
    kvSet("ai_phone_story_groups_v1", JSON.stringify([{ id: "g", name: "多人剧情", characterIds: ["a", "b"] }]));
    assert.equal(loadStoryGroups()[0]?.name, "多人劇情");
    assert.equal(normalizeThemeProfile({ name: "默认主题" }).name, "預設主題");
    kvSet("ai_phone_wallet_state_v1", JSON.stringify({ balance: 88, cards: [{ id: "c", title: "储蓄卡", accentLabel: "储蓄", balance: 5 }, { id: "d", title: "旅行基金", balance: 6 }], transactions: [{ id: "t", cardId: "c", title: "初始余额", amount: 5, category: "余额", detail: "买花", createdAt: "2026-11-01" }] }));
    const wallet = loadWalletState();
    assert.deepEqual(wallet.cards.map(c => [c.title, c.balance]), [["儲蓄卡", 5], ["旅行基金", 6]]); assert.equal(wallet.balance, 88);
    assert.deepEqual([wallet.transactions[0].title, wallet.transactions[0].category, wallet.transactions[0].detail], ["初始餘額", "餘額", "买花"]);
    kvSet("ai_phone_cocreate_library_v1", JSON.stringify({ sessions: [{ id: "s", title: "未命名共创 02", chapters: [{ id: "c1", title: "未命名章节" }], messages: [] }] }));
    const { sessions } = loadCoCreateLibrary();
    assert.deepEqual([sessions[0].title, sessions[0].chapters[0].title], ["未命名共創 02", "未命名章節"]);
});

test("小卷：預設世界可以改名，不能刪", async () => {
    two();
    const go = (name: string, args: object) => executeMascotToolCall({ name, args } as never, { pageContext: { kind: "none" } } as never);
    assert.equal((await go("重新命名世界卷宗", { name: "預設世界", newName: "霧港" })).success, true);
    assert.equal(worlds.loadCharacterWorldGroups()[0].name, "霧港");
    assert.equal((await go("刪除世界卷宗", { name: "霧港" })).success, false);
});
