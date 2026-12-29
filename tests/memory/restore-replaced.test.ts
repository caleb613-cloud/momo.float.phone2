// 還原較早的備份到同一台：重新生成換掉的舊版不加回來，新舊不並排；其他一律照舊加回來
import { newChar } from "./helpers/memory-kit";
import "./helpers/fake-idb";
import { idbFaults } from "./helpers/fake-idb";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { beginRegenerate, finishRegenerate, replyVersionView, switchReplyVersion } from "../../lib/reply-versions";
import { REPLY_VERSIONS_PREFIX, clearReplyVersions, readReplyVersions } from "../../lib/reply-versions-store";
import { MAX_REPLACED, REPLY_REPLACED_PREFIX, mergeReplaced, moveReplaced, noteReplaced, readReplaced } from "../../lib/replaced-replies";
import { deleteChatMessage, deleteChatSession, loadChatMessages, pushChatMessage, replaceResponseBatchWithParts, saveChatSessions, loadChatSessions, type ChatMessage } from "../../lib/chat-storage";
import { importSource } from "../../lib/data-management/idb";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { hydrateKvDb, kvGet, kvKeysWithPrefix, kvRemove, kvSet } from "../../lib/kv-db";

/* eslint-disable @typescript-eslint/no-explicit-any */
const tick = () => new Promise(resolve => setTimeout(resolve, 3));
const open = (version?: number) => new Promise<any>((resolve, reject) => {
    const request = indexedDB.open("AiPhoneChatDB", version) as any;
    request.onupgradeneeded = () => { const db = request.result; if (!db.objectStoreNames.contains("messages")) db.createObjectStore("messages", { keyPath: "id" }).createIndex("sessionId", "sessionId"); };
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
});
const wait = (request: any) => new Promise<any>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const store = async () => (await open(1)).transaction("messages", "readwrite").objectStore("messages");
const stored = async () => (await wait((await store()).getAll()) as ChatMessage[]).sort((a, b) => a.createdAt < b.createdAt ? -1 : 1).map(item => item.content);
/** 手機資料庫 = 現在的聊天紀錄 */
async function save(...rooms: string[]) { await wait((await store()).clear()); for (const room of rooms) for (const item of loadChatMessages(room)) await wait((await store()).put(item)); }
const backupOf = (...rooms: string[]): any => ({ type: "indexeddb", dbName: "AiPhoneChatDB", stores: [{ name: "messages", keyPath: "id", autoIncrement: false, indexes: [], records: rooms.flatMap(room => loadChatMessages(room)).map(value => ({ key: value.id, value: structuredClone(value) })) }] });
const kvBackup = (...prefixes: string[]): any => ({ type: "kv", records: prefixes.flatMap(prefix => kvKeysWithPrefix(prefix)).map(key => ({ key, value: kvGet(key)! })) });
let round = 0;
async function say(sid: string, content: string, over: Partial<ChatMessage> = {}) { const saved = pushChatMessage({ sessionId: sid, role: "user", content, ...over } as never); await tick(); return saved; }
const reply = (sid: string, ...lines: string[]) => { const responseBatchId = `b${++round}`; return Promise.all(lines.map(line => say(sid, line, { role: "assistant", responseBatchId }))); };
async function again(sid: string, id: string, ...lines: string[]) { beginRegenerate(sid, id); await tick(); if (lines.length) await reply(sid, ...lines); return finishRegenerate(sid); }
const lastId = (sid: string) => loadChatMessages(sid).at(-1)!.id;
const put = (backup: any, overwrite: boolean, cloud = false) => importSource(backup, overwrite, undefined, undefined, false, cloud);
const MODES = [["合併", false, false], ["覆蓋", true, false], ["雲端", true, true]] as const;

beforeEach(async () => {
    await hydrateKvDb();
    delete idbFaults.op;
    for (const prefix of [REPLY_VERSIONS_PREFIX, REPLY_REPLACED_PREFIX]) for (const key of kvKeysWithPrefix(prefix)) kvRemove(key);
    await wait((await store()).clear());
});
async function room() { const { id, sid } = newChar(); await say(sid, "你在嗎"); await reply(sid, "舊甲", "舊乙"); return { id, sid, backup: backupOf(sid) }; }

for (const [mode, overwrite, cloud] of MODES) test(`${mode}：同一台重試後還原較早的備份，只有新的那版；她自己刪掉的照舊回來`, async () => {
    const { sid, backup } = await room();
    await say(sid, "我刪的"); backup.stores[0].records.push(...backupOf(sid).stores[0].records.slice(-1));
    deleteChatMessage(lastId(sid));
    assert.equal(await again(sid, loadChatMessages(sid)[1].id, "新"), "new");
    await save(sid);
    const before = structuredClone(readReplaced(sid));
    const result = await put(backup, overwrite, cloud);
    assert.deepEqual((await stored()).sort(), ["你在嗎", "新", "我刪的"].sort());
    assert.deepEqual(result.errors, []);
    assert.equal(result.added + result.skipped + result.overwritten, 4, "每一筆都有算到");
    assert.deepEqual(readReplaced(sid), before);
    // 再還原一次也一樣
    await put(backup, overwrite, cloud);
    assert.equal((await stored()).length, 3);
});

test("空裝置：每一則都加回來，跟以前一樣；帶著紀錄一起還原也一樣", async () => {
    const { sid } = await room(); await again(sid, lastId(sid), "新");
    const backup = backupOf(sid), kv = kvBackup(REPLY_VERSIONS_PREFIX, REPLY_REPLACED_PREFIX), all = loadChatMessages(sid).map(item => item.content);
    for (const order of [[backup, kv], [kv, backup]]) {
        for (const record of kv.records) kvRemove(record.key);
        await wait((await store()).clear());
        for (const part of order) assert.deepEqual((await put(part, false)).skipped, 0);
        assert.deepEqual(await stored(), all);
        for (const record of kv.records) assert.equal(kvGet(record.key), record.value);
    }
    // 手機清空了、紀錄還在：新版不在手機上，備份有什麼就加什麼
    await wait((await store()).clear());
    const old = await room(); await again(old.sid, loadChatMessages(old.sid)[1].id, "新的");
    await put(old.backup, true);
    assert.deepEqual(await stored(), ["你在嗎", "舊甲", "舊乙"]);
});

test("後來又重試別輪：前面那輪換掉的也認得；連續重試兩次也認得", async () => {
    const { sid, backup } = await room();
    await again(sid, loadChatMessages(sid)[1].id, "新一"); await again(sid, lastId(sid), "新二");
    await say(sid, "接著聊"); await reply(sid, "第二輪舊"); const later = backupOf(sid);
    await again(sid, lastId(sid), "第二輪新");
    await save(sid);
    for (const part of [backup, later]) await put(part, false);
    assert.deepEqual(await stored(), ["你在嗎", "新二", "接著聊", "第二輪新"]);
});

test("換回舊版後再還原：她在用的留著，換掉的那版不加回來；換來換去都對", async () => {
    const { sid } = await room();
    await again(sid, loadChatMessages(sid)[1].id, "新"); const backup = backupOf(sid);
    assert.equal(switchReplyVersion(sid, 0), true);
    await save(sid); await put(backup, true);
    assert.deepEqual(await stored(), ["你在嗎", "舊甲", "舊乙"]);
    // 她把換回來的那版刪光了：手機上沒有任何一版，備份那版照舊加回來
    for (const item of loadChatMessages(sid).slice(1)) deleteChatMessage(item.id);
    await save(sid); await put(backup, false);
    assert.deepEqual(await stored(), ["你在嗎", "新"]);
});

test("從第二則重試：前面留著的那則不算換掉；新的那則她刪了，舊的照舊加回來", async () => {
    const { sid, backup } = await room();
    await again(sid, lastId(sid), "新乙");
    await save(sid); await put(backup, false);
    assert.deepEqual(await stored(), ["你在嗎", "舊甲", "新乙"]);
    deleteChatMessage(lastId(sid)); await save(sid); await put(backup, false);
    assert.deepEqual(await stored(), ["你在嗎", "舊甲", "舊乙"]);
});

test("沒重試成功、更新前就重試的：沒成功的照舊；更新前的認得最近那輪，更早的照舊加回來", async () => {
    const { sid, backup } = await room();
    assert.equal(await again(sid, lastId(sid)), "restored");
    assert.deepEqual(readReplaced(sid), []);
    await again(sid, loadChatMessages(sid)[1].id, "新"); kvRemove(REPLY_REPLACED_PREFIX + sid);
    await save(sid); await put(backup, false);
    assert.deepEqual(await stored(), ["你在嗎", "新"], "靠留著的版本認得");
    kvRemove(REPLY_VERSIONS_PREFIX + sid); await put(backup, false);
    assert.deepEqual((await stored()).sort(), ["你在嗎", "新", "舊乙", "舊甲"].sort(), "兩份都沒有：照舊");
});

test("重試後改過回覆內容，訊息編號換了，還是認得", async () => {
    const { sid, backup } = await room();
    await again(sid, loadChatMessages(sid)[1].id, "新");
    replaceResponseBatchWithParts(sid, loadChatMessages(sid).at(-1)!.responseBatchId!, "改過", [{ content: "改過" }]);
    await save(sid); await put(backup, true);
    assert.deepEqual(await stored(), ["你在嗎", "改過"]);
});

test("備份當時新舊兩版就都在聊天裡：照備份的加回來", async () => {
    const { sid, backup } = await room();
    await again(sid, loadChatMessages(sid)[1].id, "新"); await save(sid);
    backup.stores[0].records.push(...backupOf(sid).stores[0].records.slice(-1));
    await put(backup, false);
    assert.equal((await stored()).length, 4);
});

test("覆蓋時留著的版本：手機那版還在就用手機的，換版本切得回去；不在了或備份是後來的用備份的", async () => {
    const { sid, backup } = await room(), key = REPLY_VERSIONS_PREFIX + sid;
    await again(sid, loadChatMessages(sid)[1].id, "二"); const two = kvBackup(REPLY_VERSIONS_PREFIX);
    await again(sid, lastId(sid), "三"); const three = kvGet(key)!; await save(sid);
    for (const order of [[backup, two], [two, backup]]) for (const part of order) await put(part, true);
    assert.equal(kvGet(key), three); assert.deepEqual(await stored(), ["你在嗎", "三"]);
    assert.deepEqual(replyVersionView(sid), { index: 2, count: 3 });
    assert.equal(switchReplyVersion(sid, 0), true); assert.deepEqual(loadChatMessages(sid).map(item => item.content), ["你在嗎", "舊甲", "舊乙"]);
    // 備份比手機新：手機這版在備份裡已經被換掉
    kvSet(key, two.records[0].value); await wait((await store()).clear());
    for (const item of readReplyVersions(sid)!.versions[1].messages) await wait((await store()).put(item));
    const newer = { type: "kv", records: [{ key, value: three }] } as any;
    await put(newer, true); assert.equal(kvGet(key), three);
    // 手機這版已經不在聊天裡
    await wait((await store()).clear()); await put(two, true); assert.equal(kvGet(key), two.records[0].value);
});

test("換掉的紀錄：手機的留著，備份的只補不知道的；聊天室刪掉、清空、合併時跟著走", async () => {
    const { sid } = await room(), at = (id: string) => ({ id });
    noteReplaced(sid, [at("新")], [[at("舊")]]);
    const key = REPLY_REPLACED_PREFIX + sid, mine = kvGet(key)!;
    const theirs = JSON.stringify([{ gone: ["新"], by: ["舊"] }, { gone: ["更早"], by: ["x"] }, { gone: "壞" }, null]);
    for (const overwrite of [false, true]) { await put({ type: "kv", records: [{ key, value: theirs }] }, overwrite); assert.deepEqual(readReplaced(sid), [{ gone: ["更早"], by: ["x"] }, { gone: ["舊"], by: ["新"] }]); }
    assert.equal(mergeReplaced(mine, "{壞"), mine);
    moveReplaced(sid, "別間"); assert.deepEqual([readReplaced(sid).length, readReplaced("別間").length], [0, 2]);
    clearReplyVersions("別間"); assert.equal(kvGet(REPLY_REPLACED_PREFIX + "別間"), null);
    noteReplaced(sid, [at("新")], [[at("舊")]]);
    try { deleteChatSession(sid); } catch { /* 測試環境沒有真的聊天資料庫，聊天室本身刪不掉 */ } assert.equal(kvGet(key), null);
    assert.ok(JSON.stringify(DATA_MODULES.find(item => item.id === "chat")).includes(REPLY_REPLACED_PREFIX));
});

test("清單滿了：丟最舊的，那則照舊加回來；最近的還認得", async () => {
    const { sid, backup } = await room();
    await again(sid, loadChatMessages(sid)[1].id, "新"); kvRemove(REPLY_VERSIONS_PREFIX + sid); await save(sid);
    for (let i = 1; i < MAX_REPLACED; i++) noteReplaced(sid, [{ id: `n${i}` }], [[{ id: `o${i}` }]]);
    await put(backup, false); assert.deepEqual(await stored(), ["你在嗎", "新"]);
    noteReplaced(sid, [{ id: "n" }], [[{ id: "o" }]]);
    assert.equal(readReplaced(sid).length, MAX_REPLACED);
    await put(backup, false); assert.equal((await stored()).length, 4);
});

test("還原中途失敗：查不到就照舊加；寫不進去的那筆說明，其他照常，再來一次補齊、不並排", async () => {
    const { sid, backup } = await room(); await again(sid, loadChatMessages(sid)[1].id, "新");
    const other = newChar().sid; await say(other, "另一間"); await say(other, "另一間二");
    backup.stores[0].records.push(...backupOf(other).stores[0].records); await save(sid);
    idbFaults.op = (kind, row) => { if (kind === "put" && row?.content === "另一間") throw new DOMException("滿了", "QuotaExceededError"); };
    assert.equal((await put(backup, true)).errors.length, 1);
    assert.deepEqual(await stored(), ["你在嗎", "新", "另一間二"]);
    delete idbFaults.op; assert.deepEqual((await put(backup, true)).errors, []);
    assert.deepEqual(await stored(), ["你在嗎", "新", "另一間", "另一間二"]);
    let first = true; idbFaults.op = kind => { if (kind === "read" && first) { first = false; throw new Error("讀不到"); } };
    await put(backup, false); delete idbFaults.op;
    assert.deepEqual((await stored()).sort(), ["你在嗎", "新", "舊甲", "舊乙", "另一間", "另一間二"].sort());
});

test("群聊：一輪好幾個人回，整輪換掉的都不加回來", async () => {
    const { sid } = newChar();
    saveChatSessions(loadChatSessions().map(item => item.id === sid ? { ...item, isGroup: true, participantIds: ["a", "b"] } : item));
    await say(sid, "大家好");
    const turn = async (n: string) => { for (const who of ["a", "b"]) await say(sid, `${n}${who}`, { role: "assistant", senderCharacterId: who, responseBatchId: `${sid}${n}${who}`, responseRoundId: `${sid}${n}` }); };
    await turn("舊"); const backup = backupOf(sid);
    beginRegenerate(sid, loadChatMessages(sid)[1].id); await tick(); await turn("新"); finishRegenerate(sid);
    await save(sid); await put(backup, true);
    assert.deepEqual(await stored(), ["大家好", "新a", "新b"]);
});

test("線下重試：合併、雲端恢復不把換掉的那段加回來；新的那段刪了就加回來；一般覆蓋照舊整份用備份的", async () => {
    const sid = newChar().sid, key = `ai_phone_chat_offline_turns:${sid}`, turn = (id: string) => ({ id, sessionId: sid, userContent: "問", assistantContent: id, summary: "", summaryTag: "summary", createdAt: "2026-01-01T00:00:00.000Z" });
    const ids = () => JSON.parse(kvGet(key)!).map((item: any) => item.id), backup = { type: "kv", records: [{ key, value: JSON.stringify([turn("一"), turn("舊"), turn("我刪的")]) }] } as any;
    noteReplaced(sid, [turn("新")], [[turn("舊")]]);
    for (const cloud of [false, true]) { kvSet(key, JSON.stringify([turn("一"), turn("新")])); await put(backup, cloud, cloud); assert.deepEqual(ids().sort(), ["一", "新", "我刪的"].sort()); }
    kvSet(key, JSON.stringify([turn("一")])); await put(backup, false); assert.deepEqual(ids(), ["一", "舊", "我刪的"]);
    kvSet(key, JSON.stringify([turn("一"), turn("新")])); await put(backup, true); assert.deepEqual(ids(), ["一", "舊", "我刪的"]);
});
