// 設定 › 角色顯示：順序和隱藏只管畫面，存檔、記憶、背景工作都不跟著變
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { CHARACTER_VIEW_KEY, VIEW_APPS, allHiddenIn, applyHiddenToAll, forgetCharacterView, hasCustomOrder, hiddenIdsIn, orderByCharacter, orderCharacters, resetCharacterOrder, saveCharacterOrder, setHiddenIn, showAllEverywhere, subscribeCharacterView, visibleCharacters, visibleIdIn } from "../../lib/character-view";
import { clearDeletedCharacterRules } from "../../lib/character-delete-links";
import { pickDefaultCharacterId } from "../../lib/recent-character";
import { listAutoApiFeatures } from "../../lib/auto-api";
import { loadDiaryEntryTimerSettings, saveDiaryEntryTimerSettings } from "../../lib/diary-entry-storage";
import { planDiaryTimer } from "../../lib/diary-entry-timer-plan";
import { saveChatSessions } from "../../lib/chat-storage";
import { createCoCreateSession, loadCoCreateLibrary } from "../../lib/cocreate-storage";
import { ALL_HIDDEN_MESSAGE, settingsPageForMessage } from "../../lib/provider-error-text";
import { ICONS } from "../../lib/desktop-config";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";

const char = (id: string, name: string) => ({ ...createCharacter({ name, persona: "", avatar: null, tags: [] } as never), id });
const names = (list: { name: string }[]) => list.map(item => item.name).join("");
function start() {
    kvRemove(CHARACTER_VIEW_KEY);
    saveCharacters([char("a", "周遠"), char("b", "林澄"), char("c", "阿澈"), char("d", "許和")]);
    saveChatSessions([]);
}

test("沒設定過：每個 App 拿到的就是原本那一份", () => {
    start();
    assert.equal(orderCharacters(loadCharacters()), loadCharacters());
    for (const app of VIEW_APPS) assert.equal(visibleCharacters(app.id, loadCharacters()), loadCharacters());
    assert.equal(hasCustomOrder(), false);
    assert.equal(visibleIdIn("calendar", "b", loadCharacters()), "b");
    assert.equal(kvGet(CHARACTER_VIEW_KEY), null, "只看不寫");
});

test("順序：每個 App 都照自訂的，角色存檔的排列一個字都沒動", () => {
    start();
    const stored = kvGet("ai_phone_characters_v1");
    let told = 0;
    const stop = subscribeCharacterView(() => { told++; });
    saveCharacterOrder(["c", "a", "d", "b"]);
    stop();
    assert.equal(told, 1);
    for (const app of VIEW_APPS) assert.equal(names(visibleCharacters(app.id, loadCharacters())), "阿澈周遠許和林澄");
    assert.equal(names(loadCharacters()), "周遠林澄阿澈許和");
    assert.equal(kvGet("ai_phone_characters_v1"), stored);
    assert.deepEqual(orderByCharacter([{ who: "b" }, { who: "c" }], item => item.who), [{ who: "c" }, { who: "b" }]);
    resetCharacterOrder();
    assert.equal(orderCharacters(loadCharacters()), loadCharacters());
});

test("新角色排最後、每個 App 都看得到；資料裡放在最前面的也一樣", () => {
    start();
    saveCharacterOrder(["c", "a", "d", "b"]);
    setHiddenIn("strategy", "a", true);
    applyHiddenToAll("strategy");
    saveCharacters([char("n", "小滿"), ...loadCharacters()]);
    for (const app of VIEW_APPS) assert.equal(names(visibleCharacters(app.id, loadCharacters())), "阿澈許和林澄小滿");
});

test("隱藏只算那個 App；取消就回來；一次套用、一鍵恢復", () => {
    start();
    setHiddenIn("strategy", "b", true);
    setHiddenIn("strategy", "c", true);
    assert.equal(names(visibleCharacters("strategy", loadCharacters())), "周遠許和");
    assert.equal(names(visibleCharacters("calendar", loadCharacters())), "周遠林澄阿澈許和");
    setHiddenIn("strategy", "c", false);
    assert.equal(names(visibleCharacters("strategy", loadCharacters())), "周遠阿澈許和");
    applyHiddenToAll("strategy");
    for (const app of VIEW_APPS) assert.deepEqual(hiddenIdsIn(app.id), ["b"]);
    saveCharacterOrder(["d", "a", "b", "c"]);
    showAllEverywhere();
    for (const app of VIEW_APPS) assert.equal(names(visibleCharacters(app.id, loadCharacters())), "許和周遠林澄阿澈", "恢復看得到的，順序留著");
    resetCharacterOrder();
    assert.equal(kvGet(CHARACTER_VIEW_KEY), null);
});

test("正在看的被隱藏：換到下一位；最後一位往回接；全部隱藏回空的", () => {
    start();
    saveCharacterOrder(["c", "a", "d", "b"]);
    setHiddenIn("dreams", "a", true);
    assert.equal(visibleIdIn("dreams", "a", loadCharacters()), "d");
    setHiddenIn("dreams", "b", true);
    assert.equal(visibleIdIn("dreams", "b", loadCharacters()), "c");
    assert.equal(allHiddenIn("dreams", ["a", "b"]), true);
    assert.equal(allHiddenIn("dreams", ["a", "c"]), false, "一起的人還有看得到的");
    assert.equal(allHiddenIn("dreams", []), false, "沒有角色跟全部隱藏是兩回事");
    for (const id of ["c", "d"]) setHiddenIn("dreams", id, true);
    assert.deepEqual(visibleCharacters("dreams", loadCharacters()), []);
    assert.equal(visibleIdIn("dreams", "a", loadCharacters()), "");
    assert.equal(allHiddenIn("dreams", loadCharacters().map(item => item.id)), true);
    assert.equal(settingsPageForMessage(ALL_HIDDEN_MESSAGE), "characterView", "接一顆按鈕回到那一頁");
});

test("預設角色：最近聊過的照舊，隱藏的不會被選到", () => {
    start();
    const session = (contactId: string, updatedAt: string) => ({ id: `s_${contactId}`, contactId, isGroup: false, unreadCount: 0, isPinned: false, updatedAt }) as never;
    saveChatSessions([session("b", "2026-06-01T00:00:00Z"), session("c", "2026-06-02T00:00:00Z")]);
    const pick = () => pickDefaultCharacterId(visibleCharacters("ledger", loadCharacters()));
    assert.equal(pick(), "c");
    saveCharacterOrder(["d", "c", "b", "a"]);
    assert.equal(pick(), "c", "自訂順序不改「最近聊過的」");
    setHiddenIn("ledger", "c", true);
    assert.equal(pick(), "b");
    setHiddenIn("ledger", "b", true);
    assert.equal(pick(), "d", "都沒聊過就是自訂的第一位");
    for (const id of ["a", "d"]) setHiddenIn("ledger", id, true);
    assert.equal(pick(), "");
});

test("刪角色：順序和每個 App 的隱藏都跟著清掉", () => {
    start();
    saveCharacterOrder(["c", "a", "d", "b"]);
    setHiddenIn("vocab", "a", true);
    applyHiddenToAll("vocab");
    clearDeletedCharacterRules("a");
    assert.doesNotMatch(kvGet(CHARACTER_VIEW_KEY) ?? "", /"a"/);
    assert.equal(names(orderCharacters(loadCharacters())), "阿澈許和林澄周遠");
    // 以前漏掉的，下次存的時候也會拿掉
    kvSet(CHARACTER_VIEW_KEY, JSON.stringify({ order: ["gone", "b"], hidden: { vocab: ["gone"] } }));
    setHiddenIn("vocab", "b", true);
    assert.deepEqual(hiddenIdsIn("vocab"), ["b"]);
    const before = kvGet(CHARACTER_VIEW_KEY);
    forgetCharacterView("沒這個人");
    assert.equal(kvGet(CHARACTER_VIEW_KEY), before);
});

test("備份和還原：跟其他設定同一個模組；還原後馬上照備份的；壞掉的當成沒設定", () => {
    start();
    const owners = DATA_MODULES.filter(module => module.sources.some(source => source.type === "kv" && source.keys?.includes(CHARACTER_VIEW_KEY)));
    assert.deepEqual(owners.map(module => module.id), ["settings"]);
    saveCharacterOrder(["d", "c", "b", "a"]);
    setHiddenIn("calendar", "c", true);
    const backup = kvGet(CHARACTER_VIEW_KEY)!;
    kvRemove(CHARACTER_VIEW_KEY);
    assert.equal(names(visibleCharacters("calendar", loadCharacters())), "周遠林澄阿澈許和");
    kvSet(CHARACTER_VIEW_KEY, backup);
    assert.equal(names(visibleCharacters("calendar", loadCharacters())), "許和林澄周遠");
    for (const bad of ["{", "null", "[]", '{"order":5,"hidden":[1]}', '{"order":[1,null],"hidden":{"calendar":"x"}}']) {
        kvSet(CHARACTER_VIEW_KEY, bad);
        assert.equal(visibleCharacters("calendar", loadCharacters()), loadCharacters());
    }
});

test("背景工作不受影響：全部隱藏，定時日記照寫、自動用 API 的名單和開關一樣", () => {
    start();
    saveDiaryEntryTimerSettings({ ...loadDiaryEntryTimerSettings(), enabled: true, intervalHours: 1, characterIds: [], lastRunAtByCharacter: Object.fromEntries(["a", "b", "c", "d"].map(id => [id, "2026-01-01T00:00:00Z"])) });
    const now = Date.parse("2026-06-01T00:00:00Z");
    const look = () => JSON.stringify([planDiaryTimer(loadDiaryEntryTimerSettings(), loadCharacters().map(item => item.id), now), listAutoApiFeatures()]);
    const before = look();
    saveCharacterOrder(["d", "c", "b", "a"]);
    for (const id of ["a", "b", "c", "d"]) setHiddenIn("diary", id, true);
    applyHiddenToAll("diary");
    assert.equal(look(), before);
    // 會自己跑、或組提示詞的程式都在 lib：除了清資料和這支自己，誰都不准讀
    const files: string[] = [];
    const walk = (dir: string) => { for (const entry of readdirSync(dir, { withFileTypes: true })) entry.isDirectory() ? walk(join(dir, entry.name)) : files.push(join(dir, entry.name)); };
    const lib = resolve(__dirname, "../../lib");
    walk(lib);
    const readers = files.filter(file => /character-view["']/.test(readFileSync(file, "utf8"))).map(file => file.slice(lib.length + 1));
    assert.deepEqual(readers, ["character-delete-links.ts"]);
});

test("補舊的共創紀錄用原本的排列：自訂順序、隱藏都不會把別人補進去", () => {
    start();
    createCoCreateSession("舊作品", "");
    saveCharacterOrder(["d", "c", "b", "a"]);
    setHiddenIn("cocreate", "a", true);
    const source = readFileSync(resolve(__dirname, "../../components/cocreate/cocreate-app.tsx"), "utf8");
    assert.match(source, /const loadedCharacters = loadCharacters\(\);\s*const fallbackPartnerId = loadedCharacters\[0\]\?\.id/);
    assert.equal(loadCoCreateLibrary(loadCharacters()[0].id).sessions[0].partnerCharacterId, "a");
});

test("App 名字跟桌面的一樣", () => {
    for (const app of VIEW_APPS) if (app.id in ICONS) assert.equal(app.label, ICONS[app.id as keyof typeof ICONS].label);
});

// 讀了角色、但畫面上不是「列出來選人」的：查名字頭像、寫回資料、交給背景
const NOT_A_LIST: Record<string, string> = {
    "character/handwriting-sheet.tsx": "算有幾位在用這個筆跡",
    "chat/auto-schedule-section.tsx": "單一角色的設定",
    "chat/char-routine-section.tsx": "單一角色的設定",
    "chat/chat-room.tsx": "聊天室裡那一位、群成員",
    "chat/message-bubble.tsx": "查名字",
    "chat/moment-post-card.tsx": "查名字和頭像",
    "chat/moments-feed.tsx": "照時間排的動態",
    "chat/phone-chat-app.tsx": "查名字",
    "desktop-shell.tsx": "來電和通知的名字",
    "diary/diary-hand.tsx": "查筆跡",
    "letters/letter-envelope.tsx": "查名字",
    "map/map-view.tsx": "已經同行的人",
    "memory/deleted-character-memories.tsx": "刪掉的角色",
    "memory/memory-timeline.tsx": "查名字",
    "offline-push-revamp-announcement.tsx": "有沒有角色",
    "real-world/self-profile-cards.tsx": "單一角色",
    "settings/worldbook-manager.tsx": "給小卷的說明",
    "ui/character-signature.tsx": "查簽名",
    "vn/vn-chapters.tsx": "單一角色",
    "vn/vn-player.tsx": "單一角色",
};

test("會列出角色的畫面都接上了；新增的要接，或寫明為什麼不用", () => {
    const root = resolve(__dirname, "../../components");
    const files: string[] = [];
    const walk = (dir: string) => { for (const entry of readdirSync(dir, { withFileTypes: true })) entry.isDirectory() ? walk(join(dir, entry.name)) : files.push(join(dir, entry.name)); };
    walk(root);
    const missing = files.filter(file => /\.tsx?$/.test(file)).filter(file => {
        const source = readFileSync(file, "utf8");
        return /\bload(Characters|ChatContacts)\(/.test(source) && !/character-view["']/.test(source);
    }).map(file => file.slice(root.length + 1).replace(/\\/g, "/")).filter(name => !(name in NOT_A_LIST));
    assert.deepEqual(missing, []);
});
