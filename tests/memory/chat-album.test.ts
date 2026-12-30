// 照片和影片：哪些算、照月份排、刪檔案先查別處、訊息和記憶留著、模型知道看不到、備份還原
import { newChar, put } from "./helpers/memory-kit";
import "./helpers/fake-idb";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import * as notes from "../../lib/chat-line-notes";
import * as serializers from "../../lib/data-management/serializers";
import * as versionStore from "../../lib/reply-versions-store";
import { formatSeconds, countWords, groupByMonth, listAlbum } from "../../lib/chat-album";
import { createThumbShelf } from "../../lib/album-thumbs";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { annotateGroupHistory } from "../../lib/group-chat-engine";
import { loadChatMessages, loadChatSessions, pushChatMessage, updateChatMessage } from "../../lib/chat-storage";
import { importSource } from "../../lib/data-management/idb";
import { loadMemoryEntries } from "../../lib/memory-storage";

/* eslint-disable @typescript-eslint/no-explicit-any */
const NOW = "2026-12-31T04:00:00Z";
const ref = (id: string) => `media-store://mc_1_${id}`;
const photo = (id: string, over: Record<string, any> = {}): any => ({ id, sessionId: "s", role: "user", content: "", mediaType: "image", mediaUrl: ref(id), mediaData: { label: "河堤" }, createdAt: "2026-12-03T04:00:00Z", status: "sent", ...over });

/** 整支手機的替身：聊天、別的 App 存的東西、媒體庫 */
function phone(opt: { messages: any[]; kv?: Record<string, string>; other?: any[]; early?: boolean; locked?: boolean; stuck?: string; regenerating?: string; sessions?: any[] }) {
    let messages = opt.messages; const kv = new Map(Object.entries(opt.kv ?? {})), files = new Set<string>(), events: string[] = [];
    for (const list of [messages, opt.other ?? []]) JSON.stringify(list).match(/media-store:\/\/mc_\d+_[a-z0-9]+/g)?.forEach(item => files.add(item));
    const cursor = (rows: any[]) => ({ openCursor() { let at = 0; const request: any = {}; const step = () => setImmediate(() => { const row = rows[at]; request.result = row ? { primaryKey: row.id, value: row, continue: () => { at += 1; step(); } } : null; request.onsuccess(); }); step(); return request; } });
    const chat = {
        loadChatMessages: (sid: string) => messages.filter(item => item.sessionId === sid), loadChatSessions: () => [{ id: "s" }, { id: "s2" }],
        getCurrentChatMessage: async (id: string) => messages.find(item => item.id === id) ?? null,
        updateChatMessage: (id: string, patch: any) => { messages = messages.map(item => item.id === id ? { ...item, ...patch } : item); return messages.find(item => item.id === id); },
    };
    const table = (rows: () => any[]) => ({ each: async (fn: (row: any) => void) => rows().forEach(fn) });
    const kvDb = { registerKvMigration() {}, kvEntries: () => [...kv].map(([key, value]) => ({ key, value })), isKvHydrated: () => !opt.early, hydrateKvDb: async () => undefined, kvGet: (key: string) => kv.get(key) ?? null, kvSet: (key: string, value: string) => void kv.set(key, value) };
    const media = { MEDIA_STORE_PROTOCOL: "media-store://", isMediaStoreRef: (url: string) => url.startsWith("media-store://"), loadMediaBlob: async (url: string) => files.has(url) ? { category: "image", mimeType: "image/png", blob: new Blob(["12345678"]) } : null, deleteMediaRef: async (url: string) => { if (opt.stuck === url) throw new Error("quota"); files.delete(url); } };
    const chatDb = { chatDb: { messages: table(() => messages), sessions: table(() => opt.sessions ?? []), contacts: table(() => []) }, dbWriteMessage: async () => undefined, unsavedMessageCount: () => 0 };
    const other = { objectStoreNames: ["rows"], transaction: () => { const tx: any = { objectStore: () => cursor(opt.other ?? []) }; setTimeout(function end() { if (tx.oncomplete) tx.oncomplete(); else setTimeout(end, 1); }, 5); return tx; }, close() {} };
    const maintenance = mountFile("lib/media-maintenance.ts", "cleanChatMedia", {
        "./chat-storage": chat, "./chat-db": chatDb, "./data-management/serializers": serializers, "./kv-db": kvDb, "./media-cache-storage": media,
        "./data-management/modules": { DATA_MODULES: [{ sources: [{ type: "indexeddb", dbName: "AiPhoneChatDB" }, { type: "indexeddb", dbName: "AiPhoneMomentsDB" }] }] },
        "./idb-open": { openExistingIndexedDb: async (name: string) => { assert.equal(name, "AiPhoneMomentsDB"); return opt.locked ? { db: null, missing: false } : { db: other, missing: false }; } },
    }, { localStorage: { length: 0 } }).out;
    const store = { ...versionStore, readReplyVersions: () => { const raw = kv.get(versionStore.REPLY_VERSIONS_PREFIX + "s"); return raw ? versionStore.parseReplyVersions(raw) : null; }, writeReplyVersions: (sid: string, value: any) => void kv.set(versionStore.REPLY_VERSIONS_PREFIX + sid, JSON.stringify(value)) };
    const album = mountFile("lib/chat-album.ts", "deleteAlbumMedia", {
        "./chat-storage": chat, "./chat-db": chatDb, "./chat-line-notes": notes, "./data-management/serializers": serializers, "./kv-db": kvDb, "./media-cache-storage": media, "./media-maintenance": maintenance, "./reply-versions-store": store,
        "./generated-image-retry": { isChatImageRegenerating: (id: string) => id === opt.regenerating },
    }, { window: { dispatchEvent: (event: Event) => events.push(event.type) } }).out as any;
    return { files, kv, events, album, get: (id: string) => messages.find(item => item.id === id), remove: (...ids: string[]) => album.deleteAlbumMedia("s", new Set(ids)) };
}

test("只算真的有檔案的照片和影片；影片格式讀得寬", () => {
    const { album } = phone({ messages: [] }), of = (message: any) => album.albumItemOf(message);
    assert.equal(of(photo("a")).kind, "photo");
    assert.equal(of(photo("a", { mediaUrl: undefined })), null, "文字描述的假照片");
    assert.equal(of(photo("a", { mediaUrl: undefined, mediaData: { mediaCleanedAt: NOW } })), null);
    assert.equal(of(photo("a", { isRetracted: true })), null);
    assert.equal(of(photo("a", { mediaType: "sticker", mediaData: { stickerUrl: "x" } })), null);
    assert.equal(of(photo("a", { mediaType: "audio" })), null);
    for (const over of [{ mediaType: "video" }, { mediaData: { fileType: "video", fileDuration: 12 } }, { mediaUrl: "data:video/mp4;base64,AA", mediaData: {} }, { mediaData: { fileType: "file", fileName: "散步.MOV" } }, { mediaUrl: undefined, mediaData: { fileType: "video", videoCover: ref("cover") } }])
        assert.equal(of(photo("a", { mediaType: "media_file", ...over }))?.kind, "video", JSON.stringify(over));
    assert.equal(of(photo("a", { mediaType: "media_file", mediaData: { fileType: "audio", fileName: "a.mp4" } })), null);
    assert.equal(of(photo("a", { mediaType: "media_file", mediaData: { fileType: "file", fileName: "筆記.pdf" } })), null);
});

test("最新的在最上面、照月份分；時長和張數的寫法", () => {
    const { sid } = newChar();
    for (const createdAt of ["2026-10-02T04:00:00Z", "2026-12-30T04:00:00Z", "2026-12-05T04:00:00Z"]) pushChatMessage({ sessionId: sid, role: "user", content: "", mediaType: "image", mediaUrl: "data:image/png;base64,AA", createdAt });
    const months = groupByMonth(listAlbum(sid));
    assert.deepEqual(months.map(month => [month.title, month.items.map(item => item.at.slice(8, 10))]), [["2026年12月", ["30", "05"]], ["2026年10月", ["02"]]]);
    assert.deepEqual([formatSeconds(7.6), formatSeconds(65), formatSeconds(3725)], ["0:08", "1:05", "1:02:05"]);
    assert.equal(countWords([{ kind: "photo" }, { kind: "video" }, { kind: "photo" }]), "2 張照片、1 部影片");
    assert.equal(countWords([{ kind: "video" }]), "1 部影片");
});

test("刪了：檔案不見，訊息、描述、順序都在，留下已刪除的記號", async () => {
    const p = phone({ messages: [photo("a"), photo("b"), photo("t", { mediaType: undefined, mediaUrl: undefined, content: "今天風好大" })] });
    const result = await p.remove("a");
    assert.deepEqual({ ...result }, { deleted: 1, freedBytes: 8, kept: 0, failed: 0 });
    assert.deepEqual([...p.files], [ref("b")]);
    const left = p.get("a");
    assert.equal(left.mediaUrl, undefined); assert.equal(left.mediaData.label, "河堤");
    assert.ok(left.mediaData.mediaDeletedAt && left.mediaData.mediaCleanedAt);
    assert.equal(p.get("b").mediaUrl, ref("b")); assert.equal(p.get("t").content, "今天風好大");
    assert.deepEqual(p.events, ["chat-messages-updated"]);
});

test("AI 畫的圖和影片封面一起刪，重畫到一半留下的狀態不再轉", async () => {
    const p = phone({ messages: [photo("a", { mediaType: "media_file", mediaUrl: "data:image/png;base64,AAAA", mediaData: { fileType: "image", imageGenerationMediaRef: ref("gen"), imageGenerationStatus: "pending" } }), photo("v", { mediaType: "media_file", mediaData: { fileType: "video", videoCover: ref("cover") } })] });
    assert.equal((await p.remove("a", "v")).deleted, 2); assert.equal(p.files.size, 0);
    assert.equal(p.get("a").mediaData.imageGenerationStatus, "generated"); assert.equal(p.get("v").mediaData.videoCover, undefined);
});

for (const [where, opt] of [
    ["朋友圈", { other: [{ id: "post", photoUrl: ref("a") }] }],
    ["日記、頭像、收藏這類設定", { kv: { float_any_v1: JSON.stringify([{ deep: { avatar: ref("a") } }]) } }],
    ["聊天背景", { sessions: [{ id: "s", backgroundImage: ref("a") }] }],
    ["同一個聊天轉傳過", { extra: photo("copy", { mediaUrl: ref("a") }) }],
    ["別的聊天", { extra: photo("copy", { sessionId: "s2", mediaUrl: ref("a") }) }],
    ["另一版回覆的圖", { kv: { [versionStore.REPLY_VERSIONS_PREFIX + "s"]: JSON.stringify({ anchorId: "", current: 0, versions: [{ from: "", messages: [] }, { from: "", messages: [photo("v2", { mediaUrl: ref("a") })] }] }) } }],
] as Array<[string, any]>) test(`${where}還在用同一個檔案：檔案留著，只有這則變成已刪除`, async () => {
    const p = phone({ messages: [photo("a"), ...(opt.extra ? [opt.extra] : [])], ...opt });
    const result = await p.remove("a");
    assert.deepEqual([result.deleted, result.kept, result.freedBytes], [1, 1, 0]);
    assert.ok(p.files.has(ref("a"))); assert.equal(p.get("a").mediaUrl, undefined);
    if (opt.extra) assert.equal(p.get("copy").mediaUrl, ref("a"));
});

test("兩則共用一個檔案：都選了就刪掉、只算一次大小", async () => {
    const p = phone({ messages: [photo("a"), photo("b", { mediaUrl: ref("a") })] });
    assert.equal(await p.album.albumBytes("s", new Set(["a", "b"])), 8);
    assert.deepEqual({ ...await p.remove("a", "b") }, { deleted: 2, freedBytes: 8, kept: 0, failed: 0 }); assert.equal(p.files.size, 0);
});

test("同一則訊息留在版本紀錄裡的副本一起處理，切換版本不會又跑回來", async () => {
    const other = photo("v2", { mediaUrl: ref("b") });
    const p = phone({ messages: [photo("a")], kv: { [versionStore.REPLY_VERSIONS_PREFIX + "s"]: JSON.stringify({ anchorId: "", current: 1, versions: [{ from: "", messages: [other] }, { from: "", messages: [photo("a")] }] }) } });
    p.files.add(ref("b"));
    assert.equal((await p.remove("a")).kept, 0); assert.deepEqual([...p.files], [ref("b")]);
    const saved = JSON.parse(p.kv.get(versionStore.REPLY_VERSIONS_PREFIX + "s")!);
    assert.equal(saved.versions[1].messages[0].mediaUrl, undefined); assert.ok(saved.versions[1].messages[0].mediaData.mediaDeletedAt);
    assert.equal(saved.versions[0].messages[0].mediaUrl, ref("b"));
});

test("資料還沒讀完、有一處打不開：什麼都不刪", async () => {
    for (const trouble of [{ early: true }, { locked: true }]) {
        const p = phone({ messages: [photo("a")], ...trouble });
        await assert.rejects(p.remove("a")); assert.ok(p.files.has(ref("a"))); assert.equal(p.get("a").mediaUrl, ref("a"));
    }
});

test("刪不掉的那則照舊看得到；正在重新生成的不動", async () => {
    const p = phone({ messages: [photo("a"), photo("b"), photo("c")], stuck: ref("a"), regenerating: "c" });
    const result = await p.remove("a", "b", "c");
    assert.deepEqual([result.deleted, result.failed], [1, 2]);
    assert.equal(p.get("a").mediaUrl, ref("a")); assert.equal(p.get("b").mediaUrl, undefined); assert.equal(p.get("c").mediaUrl, ref("c"));
});

test("模型：不帶圖，寫明現在看不到；沒刪的一字不變，記憶不動", async () => {
    const { id, sid } = newChar(), session = loadChatSessions().find(item => item.id === sid)!;
    const image = pushChatMessage({ sessionId: sid, role: "user", content: "", mediaType: "image", mediaUrl: "https://pic.fake/1.png", mediaData: { label: "河堤" } });
    const clip = pushChatMessage({ sessionId: sid, role: "user", content: "", mediaType: "media_file", mediaUrl: "https://pic.fake/1.mp4", mediaData: { fileType: "video", fileName: "散步.mp4" } });
    pushChatMessage({ sessionId: sid, role: "user", content: "你看得到嗎" });
    const read = async () => JSON.stringify((await buildChatPromptMessages(session, loadChatMessages(sid), { preview: true })).llmMessages.map(item => item.content));
    const before = await read(), memories = JSON.stringify(await loadMemoryEntries(id));
    assert.ok(!before.includes("已經刪掉"));
    for (const message of [image, clip]) updateChatMessage(message.id, { mediaUrl: undefined, mediaData: { ...message.mediaData, mediaCleanedAt: NOW, mediaDeletedAt: NOW } });
    const after = await read();
    assert.ok(after.includes("[照片:不使用參考圖:河堤]\\n[系統標註：這張照片已經刪掉，現在看不到了]"), after.slice(-800));
    assert.ok(after.includes("[系統標註：這部影片已經刪掉，現在看不到了]")); assert.ok(!after.includes("pic.fake"));
    assert.equal(JSON.stringify(await loadMemoryEntries(id)), memories);
    // 群聊
    const [line] = annotateGroupHistory([loadChatMessages(sid)[0]], [id], "小晴");
    assert.equal(line.content, "[小晴]: [照片:不使用參考圖:河堤]\n[系統標註：這張照片已經刪掉，現在看不到了]");
    // 自動清理的、只是沒帶進這次的：不加
    const usual = { role: "user", status: "sent", mediaType: "image", mediaData: { mediaCleanedAt: NOW } } as any;
    assert.equal(notes.withDeliveryNote(usual, "x"), "x");
    assert.equal(notes.withDeliveryNote({ role: "assistant", status: "rejected" }, "x"), "x\n[系統標註：這條訊息已發出，但被對方拒收了]");
});

test("備份還原：刪之前的備份，合併不會回來、覆蓋會回來；刪之後的備份不會回來", async () => {
    const db = () => new Promise<any>((resolve, reject) => { const request = indexedDB.open("AiPhoneChatDB", 1) as any; request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains("messages")) request.result.createObjectStore("messages", { keyPath: "id" }); }; request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const run = async (change: (store: any) => any) => { const store = (await db()).transaction("messages", "readwrite").objectStore("messages"), request = change(store); return new Promise<any>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); };
    const old = photo("a", { mediaUrl: "data:image/png;base64,AAAA" }), gone = { ...old, mediaUrl: undefined, mediaData: { label: "河堤", mediaCleanedAt: NOW, mediaDeletedAt: NOW } };
    const backup = (value: any): any => ({ type: "indexeddb", dbName: "AiPhoneChatDB", stores: [{ name: "messages", keyPath: "id", autoIncrement: false, indexes: [], records: [{ key: "a", value }] }] });
    const after = async (value: any, overwrite: boolean, keepMedia = false) => { await run(store => store.put(gone)); await importSource(backup(value), overwrite, undefined, undefined, keepMedia); return run(store => store.get("a")); };
    assert.equal((await after(old, false)).mediaUrl, undefined, "合併：手機上已經有這則，照手機的");
    assert.equal((await after(old, true)).mediaUrl, old.mediaUrl, "覆蓋：整則換成備份那份");
    for (const overwrite of [false, true]) { const row = await after(gone, overwrite); assert.equal(row.mediaUrl, undefined); assert.equal(row.mediaData.mediaDeletedAt, NOW); }
});

test("小圖：同時最多做兩張，捲走的不做，做過的不重做", async () => {
    const started: string[] = [], finish: Array<() => void> = [], shelf = createThumbShelf(item => { started.push(item.id); return new Promise(resolve => finish.push(() => resolve({ url: `u${item.id}` }))); });
    const item = (id: string): any => ({ id }), got: string[] = [];
    const leave = ["1", "2", "3", "4"].map(id => shelf.ask(item(id), thumb => got.push(thumb!.url)));
    assert.deepEqual(started, ["1", "2"]);
    leave[2](); finish[0](); await new Promise(setImmediate);
    assert.deepEqual(started, ["1", "2", "4"]); assert.deepEqual(got, ["u1"]);
    shelf.ask(item("1"), thumb => got.push(thumb!.url)); assert.deepEqual([started.length, got.length], [3, 2]);
    shelf.close(); finish[1](); await new Promise(setImmediate); assert.equal(got.length, 2);
});
