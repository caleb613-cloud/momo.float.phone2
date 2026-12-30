// 漫卷：換手機還原時兩邊的章各自成章；思考沒收尾時正文照樣出來、想法不露。
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { generateVnCompletion } from "../../lib/vn-engine";
import { importSource } from "../../lib/data-management/idb";
import { closeVnMarkup, maskVnHidden, parseVnResponse } from "../../lib/vn-parser";
import { splitVnEdit, joinVnEdit } from "../../lib/vn-edit";
import { resetFakeIndexedDB } from "./helpers/fake-idb";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const at = (n: number) => new Date(Date.UTC(2026, 0, n)).toISOString();
const ch = (id: string, index: number, more: object = {}) => ({ id, index, title: `第${"一二三四"[index]}章`, startMessageId: "", archived: false, ...more });
const msg = (id: string, chapterIndex: number, day: number, sessionId = "vn_sess_甲") => ({ id, sessionId, role: "user", rawContent: id, chapterIndex, createdAt: at(day) });
const sess = (chapters: Any[], day: number, id = "vn_sess_甲", more: object = {}) => ({ id, characterId: "甲", updatedAt: at(day), chapters, activeChapterIndex: chapters.at(-1)?.index ?? -1, ...more });
const pack = (sessions: Any[], messages: Any[]): Any => ({
    type: "indexeddb", dbName: "AiPhoneVnDB", stores: [
        { name: "messages", keyPath: "id", autoIncrement: false, records: messages.map(value => ({ key: value.id, value: structuredClone(value) })) },
        { name: "sessions", keyPath: "id", autoIncrement: false, records: sessions.map(value => ({ key: value.id, value: structuredClone(value) })) },
    ],
});
async function rows(name: string): Promise<Any[]> {
    const db: Any = await new Promise(done => { const r = indexedDB.open("AiPhoneVnDB"); r.onsuccess = () => done(r.result); });
    return new Promise(done => { const r = db.transaction(name, "readonly").objectStore(name).getAll(); r.onsuccess = () => done(r.result); });
}
/** 每一章：章名＋它的訊息 */
async function book(id = "vn_sess_甲") {
    const all = await rows("messages"), session = (await rows("sessions")).find(item => item.id === id);
    return session.chapters.map((c: Any) => [c.id, c.title, all.filter(m => m.sessionId === id && m.chapterIndex === c.index).map(m => m.id).sort().join("")]);
}
const put = async (data: Any, overwrite = false) => { const r = await importSource(data, overwrite); assert.deepEqual(r.errors, []); return r; };
const OLD = pack([sess([ch("舊", 0)], 2)], [msg("a", 0, 1), msg("b", 0, 2)]);
const NEW = pack([sess([ch("新", 0)], 9)], [msg("x", 0, 8), msg("y", 0, 9)]);

for (const overwrite of [false, true]) test(`兩支手機同一個角色都有第一章：各自成章，還原兩次也不多（${overwrite ? "覆蓋" : "只補沒有的"}）`, async () => {
    resetFakeIndexedDB();
    await put(NEW);
    await put(OLD, overwrite);
    const want = [["新", "第一章", "xy"], ["舊", "第二章", "ab"]];
    assert.deepEqual(await book(), want);
    const before = JSON.stringify([await rows("sessions"), await rows("messages")]);
    await put(OLD, overwrite);
    assert.deepEqual(await book(), want);
    assert.equal(JSON.stringify([await rows("sessions"), await rows("messages")]), before);
    assert.equal((await rows("sessions")).length, 1);
});

for (const overwrite of [false, true]) test(`共同的章還是同一章，之後各自寫的各自成章；另一支再還原回來也對得上（${overwrite ? "覆蓋" : "只補沒有的"}）`, async () => {
    resetFakeIndexedDB();
    const a = pack([sess([ch("共", 0), ch("甲二", 1), ch("甲三", 2)], 5)], [msg("a", 0, 1), msg("b", 1, 4), msg("c", 2, 5)]);
    const b = pack([sess([ch("共", 0), ch("乙二", 1)], 9)], [msg("a", 0, 1), msg("x", 1, 9)]);
    await put(b); await put(a, overwrite); await put(a, overwrite);
    assert.deepEqual((await book()).map((c: Any) => [c[0], c[2]]), [["共", "a"], ["乙二", "x"], ["甲二", "b"], ["甲三", "c"]]);
    const back = pack(await rows("sessions"), await rows("messages"));
    resetFakeIndexedDB();
    await put(a); await put(back, overwrite); await put(back, overwrite);
    assert.deepEqual((await book()).map((c: Any) => [c[0], c[2]]).sort(), [["共", "a"], ["乙二", "x"], ["甲二", "b"], ["甲三", "c"]].sort());
});

test("同一支手機自己的備份：不多出章；備份之後才寫的章和話都還在", async () => {
    for (const overwrite of [false, true]) {
        resetFakeIndexedDB();
        const backup = pack([sess([ch("一", 0)], 2)], [msg("a", 0, 1)]);
        await put(pack([sess([ch("一", 0), ch("二", 1)], 5)], [msg("a", 0, 1), msg("a2", 0, 3), msg("b", 1, 5)]));
        await put(backup, overwrite);
        assert.deepEqual(await book(), [["一", "第一章", "aa2"], ["二", "第二章", "b"]]);
        assert.equal((await rows("sessions"))[0].activeChapterIndex, 1);
    }
});

test("舊版存檔編號每支不同：也合進看得到的那一份；空的新手機照備份的樣子", async () => {
    const old = pack([sess([ch("舊", 0)], 2, "vn_sess_隨機")], [msg("a", 0, 1, "vn_sess_隨機")]);
    resetFakeIndexedDB();
    await put(NEW); await put(old); await put(old);
    assert.deepEqual(await book(), [["新", "第一章", "xy"], ["舊", "第二章", "a"]]);
    assert.equal((await rows("sessions")).length, 1);
    resetFakeIndexedDB();
    await put(old);
    assert.deepEqual(await book("vn_sess_隨機"), [["舊", "第一章", "a"]]);
    resetFakeIndexedDB();
    await put(pack([sess([], 9)], [])); await put(OLD);
    assert.deepEqual(await book(), [["舊", "第一章", "ab"]]);
});

test("這版之前已經混成一章的：只補沒有的時候，存著的不搬家、不多出空章", async () => {
    resetFakeIndexedDB();
    const mixed = pack([sess([ch("新", 0)], 9)], [msg("x", 0, 8), msg("a", 0, 1), msg("b", 0, 2)]);
    await put(mixed); await put(OLD);
    assert.deepEqual(await book(), [["新", "第一章", "abx"]]);
});

test("放到一半斷掉，再還原一次補得齊", async () => {
    resetFakeIndexedDB();
    await put(NEW); await put(pack(OLD.stores[1].records.map((r: Any) => r.value), [msg("a", 0, 1)])); await put(OLD);
    assert.deepEqual(await book(), [["新", "第一章", "xy"], ["舊", "第二章", "ab"]]);
});

const STORY = `<scene bg="教室">雨停了</scene>\n<scene>阿明|"走吧"</scene>\n<options>"好"|"不要"</options>`;
const shown = (raw: string) => parseVnResponse(closeVnMarkup(raw)).frames.map(f => f.text);
test("思考沒收尾、沒寫 <content>：正文出來，想法不露", () => {
    for (const open of ["<think>", "<thinking>"]) {
        for (const plan of ["先想一下", "要用 <scene> 標籤寫\n第二段再說", `格式：<scene bg="場景">旁白</scene> 這樣。`, "草稿：\n<scene>草稿一</scene>\n不好，重寫："]) {
            for (const gap of ["\n", ""]) {
                const raw = `${open}${plan}${gap}${STORY}`;
                assert.deepEqual(shown(raw), ["雨停了", "走吧"], raw);
                assert.deepEqual(parseVnResponse(closeVnMarkup(raw)).options, { choices: ["好", "不要"] });
            }
        }
    }
    assert.deepEqual(shown(`<think>想\n<scene bg="教室">雨停了，他`), ["雨停了，他"]);
    assert.deepEqual(shown(`<think>要寫進 <content> 標籤\n好\n<content>\n${STORY}\n</content>`), ["雨停了", "走吧"]);
    assert.deepEqual(shown(`<think>\n${STORY}`), ["雨停了", "走吧"]);
    assert.deepEqual(shown(`<think><scene>內部草稿</scene>`), []);
    assert.deepEqual(shown(`<think>想<content><scene>雨停了</scene></content>`), ["雨停了"]);
});

test("回顧編輯：位置對得上，只看得到正文", () => {
    const raw = `<think>祕密 <scene> 標籤\n${STORY}`;
    assert.equal(maskVnHidden(raw).length, raw.length);
    assert.ok(!maskVnHidden(raw).includes("祕密"));
    assert.deepEqual(splitVnEdit(raw).map(part => part.text), ["雨停了", "走吧"]);
    assert.equal(joinVnEdit(raw, ["天晴了", "走吧"]), raw.replace("雨停了", "天晴了"));
});

test("分不出正文：不露想法、不存、說明原因，也不自己再呼叫一次", async () => {
    const { id } = newChar();
    let calls = 0;
    for (const raw of ["<think>先想一下，他應該要道歉", "<think>要用 <scene> 標籤寫一段", "<thinking>想\n<options>\"好\"|\"不要\"</options>"]) {
        assert.deepEqual(shown(raw), [], raw);
        calls = 0; setModel(() => { calls++; return raw; });
        await assert.rejects(generateVnCompletion(id, []), (error: Error) => /分不出哪裡是正文/.test(error.message) && !error.message.includes("道歉"));
        assert.equal(calls, 1);
    }
    setModel(() => `<think>先想一下\n${STORY}`);
    const result = await generateVnCompletion(id, []);
    assert.ok(!result.rawText.includes("先想一下"));
    assert.equal(result.frames.length, 2);
});
