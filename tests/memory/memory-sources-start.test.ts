// 「哪些內容會記住」：全新安裝時編出來的故事先關著；存過的、有資料的舊使用者不變；還沒讀完不判斷；一起看書有自己的開關。
import { newChar } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Dexie from "dexie";
import JSZip from "jszip";
import { recentPrivateChat } from "../../lib/app-character-context";
import { saveCharacters } from "../../lib/character-storage";
import { hydrateChatStorage, loadChatMessages, pushChatMessage, saveChatContacts, saveChatSessions } from "../../lib/chat-storage";
import { clearModules, importBackupBlob } from "../../lib/data-management/backup";
import { unreadStores } from "../../lib/hydration-gate";
import { hydrateKvDb, isKvHydrated, kvGet, kvRemove, kvSet } from "../../lib/kv-db";
import { OPENED_BEFORE_KEY, restoreMemorySourcesStart, settleMemorySourcesStart } from "../../lib/memory-sources-start";
import { isFreshMemoryStart, loadMemoryConfig, MEMORY_SOURCES_START_KEY, saveMemoryConfig, setFreshMemoryStart } from "../../lib/memory-storage";
import { DEFAULT_MEMORY_CONFIG, FICTION_SOURCES, isShortTermSourceAllowed } from "../../lib/memory-types";
import { hydrateMomentsStorage } from "../../lib/moments-storage";
import { recordReadingTogether } from "../../lib/reading-together";
import { hydrateSettingsDb } from "../../lib/settings-db";
import { saveApiConfigs } from "../../lib/settings-storage";
import { filterTimelineByAllowedSources, loadNativeTimeline, prepareGroupShortTermContext, prepareShortTermContext, type NativeTimelineEntry } from "../../lib/short-term-assembler";
import { hydrateStoryStorage } from "../../lib/story-storage";
import { hydrateVnStorage } from "../../lib/vn-storage";

// 測試環境沒有資料庫：每張表都當成讀得到、是空的
const probe = new Dexie("start_probe"); probe.version(1).stores({ entries: "key" });
let table = Object.getPrototypeOf(probe.table("entries"));
while (!Object.prototype.hasOwnProperty.call(table, "toArray")) table = Object.getPrototypeOf(table);
Object.assign(table, { toArray: async () => [], count: async () => 0, get: async () => undefined, bulkGet: async () => [], bulkPut: async () => undefined, bulkDelete: async () => undefined, clear: async () => undefined, orderBy: () => ({ reverse: () => ({ toArray: async () => [] }), toArray: async () => [] }) });

const CONFIG = "ai_phone_memory_config_v1";
const on = (source: string) => isShortTermSourceAllowed(loadMemoryConfig().shortTermAllowedSources, source);
const fiction = () => FICTION_SOURCES.map(on);
const ALL_ON = FICTION_SOURCES.map(() => true), ALL_OFF = FICTION_SOURCES.map(() => false);
const blank = () => {
    saveCharacters([]); saveChatSessions([]); saveChatContacts([]); saveApiConfigs([]);
    for (const key of [CONFIG, MEMORY_SOURCES_START_KEY, OPENED_BEFORE_KEY]) kvRemove(key);
};
beforeEach(blank);

// 這一條要最先跑：後面的都已經讀完了
test("還沒讀完：不判斷、不寫、照舊全開；讀完才判斷", async () => {
    assert.equal(isKvHydrated(), false);
    settleMemorySourcesStart();
    assert.deepEqual([isFreshMemoryStart(), fiction()], [false, ALL_ON]);
    await hydrateKvDb();
    assert.ok(unreadStores().length > 0, "聊天那些還沒讀");
    settleMemorySourcesStart();
    assert.deepEqual([isFreshMemoryStart(), fiction()], [false, ALL_ON]);
    await Promise.all([hydrateChatStorage(), hydrateSettingsDb(), hydrateStoryStorage(), hydrateMomentsStorage(), hydrateVnStorage()]);
    assert.deepEqual(unreadStores(), []);
    blank();
    settleMemorySourcesStart();
    assert.deepEqual([isFreshMemoryStart(), fiction()], [true, ALL_OFF]);
});

test("全新：故事關、其他照舊；之後有了角色、下次再開、存別的設定都不翻掉", () => {
    settleMemorySourcesStart();
    kvSet(OPENED_BEFORE_KEY, "1");
    assert.deepEqual(fiction(), ALL_OFF);
    for (const source of ["chat", "reading", "group_chat", "moments", "checkphone", "diary", "xiaohongshu", "game", "custom_app", "threads", "dwelling", "hotnews"]) assert.equal(on(source), true, source);
    assert.equal(on("music"), false);
    assert.equal(kvGet(CONFIG), null, "不先存設定，備份還原才不會被擋住");
    saveCharacters([{ id: "c1", name: "周遠", persona: "", avatar: null, tags: [] } as never]);
    settleMemorySourcesStart(); settleMemorySourcesStart();
    assert.deepEqual(fiction(), ALL_OFF);
    saveMemoryConfig({ ...loadMemoryConfig(), summarizationEventInterval: 50 });
    assert.deepEqual(fiction(), ALL_OFF);
    saveMemoryConfig({ ...loadMemoryConfig(), shortTermAllowedSources: { ...loadMemoryConfig().shortTermAllowedSources, story: true } });
    settleMemorySourcesStart();
    assert.deepEqual([on("story"), on("vn")], [true, false], "自己打開的留著");
    assert.equal(DEFAULT_MEMORY_CONFIG.shortTermAllowedSources?.story, true, "共用的預設沒被改到");
});

test("存過設定：照原樣，沒寫到的項目也維持開", () => {
    for (const saved of [{ configVersion: 2 }, { configVersion: 2, shortTermAllowedSources: { chat: true, story: false } }, {}]) {
        blank(); kvSet(CONFIG, JSON.stringify(saved));
        settleMemorySourcesStart();
        assert.equal(isFreshMemoryStart(), false);
        assert.deepEqual(fiction(), FICTION_SOURCES.map(source => !(source === "story" && "shortTermAllowedSources" in saved)));
    }
});

test("沒存過但有資料、或以前打開過：維持開，什麼都不寫", () => {
    const has: Array<() => void> = [
        () => saveCharacters([{ id: "c1", name: "林澄", persona: "", avatar: null, tags: [] } as never]),
        () => saveChatSessions([{ id: "s1", contactId: "c1", isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" } as never]),
        () => saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m" } as never]),
        () => kvSet(OPENED_BEFORE_KEY, "1"),
    ];
    for (const fill of has) {
        blank(); fill(); settleMemorySourcesStart();
        assert.deepEqual([isFreshMemoryStart(), kvGet(MEMORY_SOURCES_START_KEY), kvGet(CONFIG), fiction()], [false, null, null, ALL_ON]);
    }
});

test("開機順序：讀完、沒有讀失敗才判斷，而且在補「打開過」的記號之前", () => {
    const code = readFileSync("components/desktop-shell.tsx", "utf8");
    const at = [code.indexOf("reportHydrationFailure()) return"), code.indexOf("settleMemorySourcesStart();"), code.indexOf("ensureGlobalBindingDefaults();"), code.indexOf(`kvSet("${OPENED_BEFORE_KEY}"`)];
    assert.ok(at.every(index => index > 0)); assert.deepEqual([...at].sort((a, b) => a - b), at);
});

const backupOf = async (records: Array<{ key: string; value: string }>) => {
    const zip = new JSZip(), name = "modules/memory/001.json";
    zip.file("manifest.json", JSON.stringify({ format: "ai-phone-backup", version: 2, createdAt: "2026-01-01T00:00:00Z", origin: "", totalBytes: 1, totalRecords: records.length, diaryTogether: true, modules: [{ id: "memory", label: "記憶", records: records.length, bytes: 1, files: [{ name, records: records.length }] }] }));
    zip.file(name, JSON.stringify({ moduleId: "memory", sources: [{ type: "kv", records }] }));
    return await zip.generateAsync({ type: "uint8array" }) as unknown as Blob;
};
const FRESH = { key: MEMORY_SOURCES_START_KEY, value: "fresh" };

test("新手機還原備份：舊備份沒存過設定就全開、有存就照它；全新手機的備份維持關；不會把舊手機變成全新", async () => {
    for (const overwrite of [true, false]) {
        blank(); settleMemorySourcesStart(); assert.deepEqual(fiction(), ALL_OFF);
        await importBackupBlob(await backupOf([{ key: "ai_phone_mem_evt_count_c1", value: "3" }]), ["memory"], { overwrite });
        assert.deepEqual(fiction(), ALL_ON);
        blank(); settleMemorySourcesStart();
        await importBackupBlob(await backupOf([{ key: CONFIG, value: JSON.stringify({ ...DEFAULT_MEMORY_CONFIG, summarizationEventInterval: 20, shortTermAllowedSources: { vn: false } }) }]), ["memory"], { overwrite });
        assert.deepEqual([on("story"), on("vn"), loadMemoryConfig().summarizationEventInterval], [true, false, 20]);
        blank(); settleMemorySourcesStart();
        await importBackupBlob(await backupOf([FRESH]), ["memory"], { overwrite });
        assert.deepEqual(fiction(), ALL_OFF);
        blank();
        await importBackupBlob(await backupOf([FRESH]), ["memory"], { overwrite });
        assert.deepEqual([isFreshMemoryStart(), fiction()], [false, ALL_ON]);
    }
    setFreshMemoryStart(true);
    const other = { type: "kv", records: [] } as Parameters<typeof restoreMemorySourcesStart>[1];
    assert.equal(restoreMemorySourcesStart("chat", other), other);
    assert.equal(isFreshMemoryStart(), true, "只還原別的分類不影響");
    assert.match(readFileSync("lib/cloud-backup/engine.ts", "utf8"), /importSource\(restoreMemorySourcesStart\(mod\.id, payload\.sources\[sourceIndex\]\)/);
});

test("清掉記憶資料：全新開始的手機還是關著，舊使用者還是開著", async () => {
    settleMemorySourcesStart(); saveMemoryConfig({ ...loadMemoryConfig(), summarizationEventInterval: 20 });
    await clearModules(["memory"]);
    assert.deepEqual([kvGet(CONFIG) === null ? fiction() : ALL_OFF, isFreshMemoryStart()], [ALL_OFF, true]);
    setFreshMemoryStart(false); kvRemove(CONFIG);
    await clearModules(["memory"]);
    assert.deepEqual(fiction(), ALL_ON);
});

test("時間軸和開關是同一個判斷，每一種來源結果一致", () => {
    const entry = (sourceApp: string, over: Partial<NativeTimelineEntry> = {}) => ({ id: sourceApp, sourceApp, timestamp: "2026-01-01T00:00:00Z", content: "x", ...over }) as NativeTimelineEntry;
    const cases: Array<[string, NativeTimelineEntry]> = [["chat", entry("chat", { sourceDetail: "direct" })], ["group_chat", entry("chat", { sourceDetail: "group" })], ["group_chat", entry("chat", { sourceDetail: "chat_offline", groupSessionId: "g" })],
        ["reading", entry("chat", { sourceDetail: "direct", reading: true })], ["adventure", entry("map")], ...["story", "vn", "interview_magazine", "cocreate", "music", "game"].map(key => [key, entry(key)] as [string, NativeTimelineEntry])];
    for (const [key, item] of cases) for (const value of [true, false, undefined]) {
        const rules = { [key]: value };
        assert.equal(filterTimelineByAllowedSources([item], rules).length === 1, isShortTermSourceAllowed(rules, key), `${key} ${value}`);
    }
});

const say = (sid: string, content: string, reading = false) => pushChatMessage({ sessionId: sid, role: "user", content, createdAt: new Date().toISOString(), ...(reading ? { origin: "reading_discuss", mediaType: "reading_discuss" } : {}) } as never);
const rules = (over: Record<string, boolean>) => saveMemoryConfig({ ...loadMemoryConfig(), shortTermAllowedSources: { ...DEFAULT_MEMORY_CONFIG.shortTermAllowedSources, ...over } });
function reader() {
    const char = newChar();
    say(char.sid, "平常聊的那句"); say(char.sid, "陪讀說的那句", true);
    recordReadingTogether({ id: `r-${char.id}`, characterId: char.id, bookId: "b1", title: "潮聲", day: "2026-12-30", chapterIndex: 0, chapter: "第一章", startedAt: new Date().toISOString(), at: new Date().toISOString(), notes: [] } as never);
    const seen = (text: string) => [text.includes("平常聊的那句"), text.includes("陪讀說的那句"), text.includes("潮聲")];
    const history = () => loadChatMessages(char.sid);
    return {
        id: char.id,
        /** 私聊、別的 App、整理記憶、時光信那些：平常的話、陪讀的話、書名 */
        look: () => ({
            chat: seen(JSON.stringify(prepareShortTermContext(char.id, "chat", { history: history(), includeReading: true }))),
            diary: seen(JSON.stringify(prepareShortTermContext(char.id, "diary", { history: [] }))).slice(0, 2),
            memory: seen(JSON.stringify(filterTimelineByAllowedSources(loadNativeTimeline(char.id)))).slice(0, 2),
            letters: seen(JSON.stringify(recentPrivateChat(char.id, { char: "阿澈", user: "小晴" }, 20))).slice(0, 2),
        }),
        room: () => seen(JSON.stringify(prepareShortTermContext(char.id, "chat", { history: history(), readingRoom: true })))[1],
    };
}

test("一起看書沒存過：跟著私聊，跟以前一模一樣", () => {
    const who = reader();
    rules({});
    assert.deepEqual(who.look(), { chat: [true, true, true], diary: [true, true], memory: [true, true], letters: [true, true] });
    rules({ chat: false });
    assert.equal(on("reading"), false);
    // 私聊關掉時，私聊自己的對話紀錄（含陪讀的話）本來就照送，只是共讀紀錄不帶
    const off = who.look();
    assert.deepEqual([off.diary, off.memory, off.letters], [[false, false], [false, false], [false, false]]);
    assert.deepEqual(off.chat.slice(0, 2), [true, true]);
});

test("只關一起看書：平常的私聊照帶，書的都不帶；陪讀那邊自己的對話不受影響", () => {
    const who = reader();
    rules({ reading: false });
    assert.deepEqual(who.look(), { chat: [true, false, false], diary: [true, false], memory: [true, false], letters: [true, false] });
    assert.equal(who.room(), true);
});

test("關私聊、留一起看書：別的 App 和整理只讀得到書的", () => {
    const who = reader();
    rules({ chat: false, reading: true });
    const { diary, memory, letters } = who.look();
    assert.deepEqual([diary, memory, letters], [[false, true], [false, true], [false, true]]);
});

test("群聊的成員區塊也照一起看書的開關", () => {
    const who = reader();
    const text = () => JSON.stringify(prepareGroupShortTermContext([who.id], [], {}));
    rules({}); assert.ok(text().includes("陪讀說的那句"));
    rules({ reading: false }); assert.ok(!text().includes("陪讀說的那句") && text().includes("平常聊的那句"));
});

test("頁面：名字跟桌面一樣，沒開關的寫清楚跟著誰", () => {
    const code = readFileSync("components/memory/memory-bank-page.tsx", "utf8");
    const options = code.slice(code.indexOf("const MEMORY_SOURCE_OPTIONS"), code.indexOf("type MemoryEditorState"));
    for (const [key, label] of [["chat", "私聊"], ["reading", "一起看書"], ["group_chat", "群聊"], ["story", "劇情"], ["vn", "漫卷"], ["adventure", "冒險"], ["interview_magazine", "在場"], ["custom_app", "另外安裝的 App"], ["hotnews", "熱點"], ["music", "音樂"]])
        assert.ok(options.includes(`{ key: "${key}", label: "${label}" }`), label);
    for (const text of ["跟著「私聊」", "跟著「劇情」", "他不會記得", "黑市的小劇場", "夢境劇場、攻略本"]) assert.ok(options.includes(text), text);
    assert.doesNotMatch(options, /上下文|自訂應用/);
});
