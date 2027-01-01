// 清空間：別則還在用的檔案不刪、刪不掉就留著下次再清、等的時候刪掉或換過的訊息不寫回去、讀不完整就不判斷誰沒人用
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import * as serializers from "../../lib/data-management/serializers";

const NOW = Date.parse("2026-01-10T00:00:00Z"), OLD = "2025-12-01T00:00:00Z", NEW = "2026-01-09T00:00:00Z";
const ref = (id = "mc_1_a") => `media-store://${id}`;
const photo = (over: Record<string, unknown> = {}) => ({ id: "m1", sessionId: "s", role: "user", content: "圖", mediaType: "image", mediaUrl: ref(), createdAt: OLD, ...over }) as any;
function phone(opt: Record<string, any> = {}) {
    let messages: any[] = opt.messages ?? []; let xhs = { notes: opt.notes ?? [] };
    const removed: string[] = [], kv = new Map<string, string>(), fail = async () => { throw new Error("quota"); };
    class Clock extends Date { static now() { return NOW; } }
    const chat = {
        getCurrentChatMessage: async (id: string) => messages.find(item => item.id === id) ?? null,
        updateChatMessage: (id: string, patch: any) => { const at = messages.findIndex(item => item.id === id); if (at < 0) return null; messages[at] = { ...messages[at], ...patch }; return messages[at]; },
    };
    const db = { messages: { toArray: async () => [...messages], each: async (fn: (item: any) => void) => messages.forEach(fn) } };
    const written: any[] = [];
    const tracks = { loadAllTracks: opt.noTracks ? fail : async () => opt.tracks ?? [], getAudioBlob: async () => new Blob(["1234"]), deleteTrack: opt.stuck ? fail : async (id: string) => void removed.push(id) };
    const modules: Record<string, unknown> = {
        "./chat-storage": chat, "./chat-db": { chatDb: db, dbWriteMessage: async (item: any) => { if (opt.full) await fail(); written.push(item); } }, "./data-management/serializers": serializers,
        "./data-management/modules": { DATA_MODULES: [{ sources: [{ type: "indexeddb", dbName: "AiPhoneChatDB" }] }] },
        "./kv-db": { registerKvMigration() {}, kvEntries: () => [], isKvHydrated: () => !opt.early, hydrateKvDb: async () => undefined, kvGet: (key: string) => kv.get(key) ?? null, kvSet: (key: string, value: string) => kv.set(key, value) },
        "./media-cache-storage": { MEDIA_STORE_PROTOCOL: "media-store://", isMediaStoreRef: (url: string) => url.startsWith("media-store://"), listMediaCacheSummaries: async () => opt.media ?? [], loadMediaBlob: async () => ({ category: "image", mimeType: "image/png", blob: new Blob(["12345678"]) }), storeMediaBlob: async () => ref("mc_9_new"), deleteMediaRef: async (url: string) => { await opt.slow; if (opt.stuck) await fail(); removed.push(url); } },
        "./moments-storage": { hydrateMomentsStorage: async () => undefined, updateMomentPost: () => null }, "./moments-db": { momentsDb: { posts: { toArray: async () => opt.posts ?? [], each: async () => undefined, put: async () => undefined } } },
        "./music-storage": tracks, "./dwelling-storage": { listDwellingLayouts: async () => [] },
        "./reading-storage": { hydrateReadingStorage: opt.noBooks ? fail : async () => undefined, loadBooks: () => opt.books ?? [], listRawFileSummaries: async () => opt.raw ?? [], deleteRawFile: async (id: string) => void removed.push(id) },
        "./xiaohongshu-storage": { loadXiaohongshuState: () => xhs, saveXiaohongshuState: (next: any) => { xhs = next; } },
        "./theme-storage": { collectThemeAssetIds: () => [], readThemeProfile: () => ({}) }, "./idb-open": { openIndexedDbAtLeast: async () => null, openExistingIndexedDb: async () => ({ db: null, missing: !opt.locked }) },
    };
    const globals = { indexedDB: {}, window: Object.assign(new EventTarget(), {}), Date: Clock };
    const keep = mountFile("lib/media-maintenance.ts", "runMediaMaintenance", modules, globals).out as any;
    const space = mountFile("lib/storage-space.ts", "scanStorageSpace", { ...modules, "./media-maintenance": { ...keep, listThemeAssetSummaries: async () => [{ id: "chat_bg_a", bytes: 5 }, { id: "chat_bg_b", bytes: 7 }] } }, globals).out as any;
    return { removed, written, messages: () => messages, set: (next: any[]) => { messages = next; }, notes: () => xhs.notes, auto: () => keep.runMediaMaintenance({ force: true }), clear: (id: string, keepDays = 7) => space.clearStorageCategory(id, { keepDays }), scan: () => space.scanStorageSpace() };
}

test("同一張圖舊的過期、新的還在用：氣泡清掉，檔案留著；沒人用才刪", async () => {
    const shared = phone({ messages: [photo(), photo({ id: "m2", createdAt: NEW })] }), done = await shared.clear("chat_images");
    assert.deepEqual([done.cleared, shared.removed, shared.messages()[0].mediaUrl, shared.messages()[1].mediaUrl], [1, [], undefined, ref()]);
    const auto = phone({ messages: [photo(), photo({ id: "m2", createdAt: NEW })] }); await auto.auto(); assert.deepEqual(auto.removed, []);
    const alone = phone({ messages: [photo()] }); assert.deepEqual({ ...await alone.clear("chat_images") }, { cleared: 1, freedBytes: 8, failed: 0 }); assert.deepEqual(alone.removed, [ref()]);
});

test("檔案刪不掉、訊息存不進去：不算清好，網址留著下次再清", async () => {
    for (const kind of ["chat_images", "chat_voice"]) {
        const stuck = phone({ messages: [photo({ mediaType: kind === "chat_voice" ? "audio" : "image" })], stuck: true });
        assert.deepEqual({ ...await stuck.clear(kind) }, { cleared: 0, freedBytes: 0, failed: 1 }); assert.equal(stuck.messages()[0].mediaUrl, ref());
    }
    const full = phone({ messages: [photo()], full: true }); assert.equal((await full.clear("chat_images")).cleared, 0);
    const auto = phone({ messages: [photo()], stuck: true, tracks: [{ id: "x", addedAt: OLD }] }), result = await auto.auto();
    assert.deepEqual([result.chatImagesCleaned, result.musicTracksCleaned, result.freedBytes], [0, 0, 0]);
});

test("等檔案刪的時候：訊息刪掉就不寫回，換了新錄音就不清新的", async () => {
    let go!: () => void; const slow = new Promise<void>(done => { go = done; }), tick = () => new Promise(done => setImmediate(done));
    const gone = phone({ messages: [photo()], slow }), first = gone.clear("chat_images"); await tick(); gone.set([]);
    const swapped = phone({ messages: [photo({ mediaType: "audio" })], slow }), second = swapped.clear("chat_voice"); await tick(); swapped.set([photo({ mediaType: "audio", mediaUrl: ref("mc_2_b") })]);
    go(); await first; await second;
    assert.deepEqual(gone.written, []); assert.equal(swapped.messages()[0].mediaUrl, ref("mc_2_b")); assert.deepEqual(swapped.written, []);
});

test("殘留檔案：還沒讀好、有資料庫打不開都不清；讀得完整才清", async () => {
    const media = [{ id: "mc_1_a", bytes: 8, createdAt: 0 }];
    for (const trouble of [{ early: true }, { locked: true }]) { const p = phone({ media, ...trouble }); await assert.rejects(p.clear("orphan_media")); assert.deepEqual(p.removed, []); }
    const usual = phone({ media }); assert.equal((await usual.clear("orphan_media")).cleared, 1);
});

test("書目讀不出來不刪任何原始檔；讀得到就只留 PDF", async () => {
    const raw = [{ bookId: "p", bytes: 1 }, { bookId: "t", bytes: 1 }], blind = phone({ raw, noBooks: true });
    await assert.rejects(blind.clear("reading_raw_files")); assert.deepEqual(blind.removed, []);
    const usual = phone({ raw, books: [{ id: "p", format: "pdf" }, { id: "t", format: "txt" }] }); await usual.clear("reading_raw_files"); assert.deepEqual(usual.removed, ["t"]);
});

test("音樂：讀不出來要說、時間看不懂的不當過期、剛好滿七天跟自動清理一樣算", async () => {
    await assert.rejects(phone({ noTracks: true }).clear("local_music"));
    const p = phone({ tracks: [{ id: "怪", addedAt: "日期未知" }, { id: "剛好", addedAt: "2026-01-03T00:00:00Z" }, { id: "新", addedAt: NEW }] }); await p.clear("local_music"); assert.deepEqual(p.removed, ["剛好"]);
});

test("多圖貼文：算全部的圖、清就全清；同一張圖在兩則訊息只算一次；朋友圈沒改到不算", async () => {
    const note = { id: "n", createdAt: OLD, imageAssetId: "chat_bg_a", imageAssetIds: ["chat_bg_a", "chat_bg_b"] };
    const p = phone({ notes: [note], media: [{ id: "mc_1_a", bytes: 8, createdAt: 0 }], messages: [photo(), photo({ id: "m2" })], posts: [{ id: "p", createdAt: OLD, photoUrl: "data:image/png;base64,AQID" }] });
    const stats = await p.scan(), of = (id: string) => stats.find((item: any) => item.id === id);
    assert.equal(of("xiaohongshu_images").bytes, 12); assert.deepEqual([of("chat_images").bytes, of("chat_images").count], [8, 2]);
    await p.clear("xiaohongshu_images"); assert.equal(p.notes()[0].imageAssetIds, undefined); assert.equal((await p.clear("moments_images")).cleared, 0);
});

test("她傳的影片：大小算進封面和畫面；只留封面的也清得掉畫面、封面留著", async () => {
    const video = (over: Record<string, unknown> = {}) => photo({ mediaType: "media_file", mediaUrl: ref("mc_1_v"), mediaData: { fileType: "video", videoCover: ref("mc_1_c"), videoFrames: [ref("mc_1_f")] }, ...over });
    const summaries = [{ id: "mc_1_v", bytes: 100 }, { id: "mc_1_c", bytes: 10 }, { id: "mc_1_f", bytes: 1 }];
    const file = async (messages: any[]) => ((await phone({ messages, media: summaries }).scan()) as any[]).find(stat => stat.id === "chat_media_files");
    assert.equal((await file([video()])).bytes, 111);
    const only = video({ mediaUrl: undefined, mediaData: { fileType: "video", videoCoverOnly: true, videoCover: ref("mc_1_c"), videoFrames: [ref("mc_1_f")] } });
    assert.equal((await file([only])).bytes, 11);
    const box = phone({ messages: [only] });
    assert.equal((await box.clear("chat_media_files")).cleared, 1);
    assert.deepEqual(box.removed, [ref("mc_1_f")]);
    assert.equal(box.messages()[0].mediaData.videoCover, ref("mc_1_c"));
});
