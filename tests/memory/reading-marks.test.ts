// 她自己的劃線和批註：字挪過照原文找回來、角色看得到是她寫的、不多打 API、共讀紀錄寫明是對書的看法。
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadCharacters } from "../../lib/character-storage";
import { createOrGetSession, loadChatMessages, pushChatMessage } from "../../lib/chat-storage";
import { kvGet, kvRemove } from "../../lib/kv-db";
import { generateAnnotationBatch, generateReadingChat } from "../../lib/reading-engine";
import { clauseAt, cutByMarks, filterNotes, listNotes, locateMark, marksForPrompt, mergeHighlight, placeMarks, readFromPlace } from "../../lib/reading-marks";
import { forgetReadingMark, loadReadingTogether, MAX_NOTES, READING_SUMMARY_RULE, READING_TOGETHER_KEY, ReadingSession, recordReadingTogether, refreshReadingMark, readingTogetherText } from "../../lib/reading-together";
import type { ReadingMark } from "../../lib/reading-types";

/** 送出去的整包，不只第一則 */
const bodies: string[] = [];
const inner = globalThis.fetch;
globalThis.fetch = (async (url: string, init: { body: string }) => { bodies.push(init.body); return inner(url, init); }) as unknown as typeof fetch;

const P = "第一夜，風從河面吹過來，路燈亮了。風又吹過來。";
const mark = (id: string, quote: string, over: Partial<ReadingMark> = {}): ReadingMark => {
    const start = P.indexOf(quote);
    return { id, bookId: "b1", kind: "text", chapterIndex: 0, paragraphIndex: 0, start, end: start + quote.length, quote, createdAt: `2026-12-01T10:00:0${id.at(-1)}Z`, ...over };
};
const book = { id: "b1", title: "潮聲", format: "txt" as const, totalChapters: 1, createdAt: "" };

test("位置：原文沒動照原位；前面多了字照最近的原文找；原文不見了就不畫", () => {
    const line = mark("m1", "風又吹過來", { color: "sage" });
    assert.deepEqual(locateMark(line, P), { start: line.start, end: line.end });
    assert.deepEqual(locateMark(line, `【】${P}`), { start: line.start + 2, end: line.end + 2 });
    assert.equal(locateMark(line, "換了一本"), null); assert.equal(locateMark(line, undefined), null);
    assert.equal(placeMarks([line], [{ paragraphs: ["換了一本"] }]).size, 0);
});

test("畫在字上：切開再接回來一字不差；疊在一起時後劃的在上面", () => {
    const placed = placeMarks([mark("m1", "風從河面吹過來", { color: "sage" }), mark("m2", "吹過來，路燈", { color: "rose" })], [{ paragraphs: [P] }]).get("0:0")!;
    for (const [from, to] of [[0, P.length], [6, 13], [12, 20]]) {
        const cuts = cutByMarks(from, to, placed);
        assert.equal(cuts.map(cut => P.slice(cut.from, cut.to)).join(""), P.slice(from, to));
    }
    assert.equal(cutByMarks(0, P.length, placed).find(cut => P.slice(cut.from, cut.to).startsWith("吹過來"))!.mark!.id, "m2");
});

test("新劃的蓋到舊的併成一條；寫過批註的留著", () => {
    const old = [mark("m1", "風從河面", { color: "sage" }), mark("m2", "路燈亮了", { color: "sky", content: "好看" })];
    const { mark: next, replaced } = mergeHighlight(mark("m3", "河面吹過來，路燈", { color: "rose" }), placeMarks(old, [{ paragraphs: [P] }]).get("0:0")!, P);
    assert.equal(next.quote, "風從河面吹過來，路燈"); assert.deepEqual(replaced, ["m1"]);
});

test("長按先選一小句，不切開表情符號", () => {
    const at = clauseAt(P, P.indexOf("河")); assert.equal(P.slice(at.start, at.end), "風從河面吹過來");
    const comma = clauseAt(P, P.indexOf("，")); assert.equal(P.slice(comma.start, comma.end), "第一夜", "按到標點選前面那句");
    const smile = "好😀，嗯"; const face = clauseAt(smile, 2); assert.equal(smile.slice(face.start, face.end), "好😀");
});

test("給角色看的：只有這次範圍內的，寫明是她寫的；太多時先留寫過批註的", () => {
    const text = marksForPrompt([mark("m1", "路燈亮了", { color: "sage" }), mark("m2", "風又吹過來", { content: "他不想回家" }), mark("m3", "風從河面", { paragraphIndex: 9 }), mark("m4", "第一夜", { kind: "bookmark" })], "小禾", (_, paragraph) => paragraph === 0 ? 3 : 0);
    assert.match(text, /^小禾自己在書上劃的線、寫的批註（不是你寫的，只能看，禁止修改或刪除）：\n- 第 3 段，小禾劃了「路燈亮了」\n- 第 3 段，小禾在「風又吹過來」寫了批註：他不想回家\n/);
    assert.match(text, /禁止當成小禾生活裡發生的事/); assert.equal(text.split("\n").length, 4);
    assert.equal(marksForPrompt([], "小禾", () => 1), "");
    const many = [...Array.from({ length: 60 }, (_, i) => mark(`x${i}1`, "路燈亮了")), mark("m0", "風又吹過來", { content: "最舊的一則" })];
    const capped = marksForPrompt(many, "小禾", () => 1); assert.ok(capped.length < 1500); assert.match(capped, /最舊的一則/);
});

test("批註和討論：一樣只打一次，她寫的有帶到；她刪過的那段寫了也不收", async () => {
    const { id } = newChar();
    const targets = [{ chapterIndex: 0, paragraphIndex: 0, text: P }, { chapterIndex: 0, paragraphIndex: 1, text: "第二夜。" }];
    setModel(() => "[批註:1]先說這段[/批註]\n[批註:2]再說那段[/批註]");
    let from = calls.length;
    const made = await generateAnnotationBatch(book, "一", targets, [], id, { marks: [mark("m1", "路燈亮了", { content: "像在等人" })], skip: new Set(["0:0"]) });
    assert.equal(calls.length - from, 1);
    const sent = bodies.at(-1)!;
    assert.match(sent, /在「路燈亮了」寫了批註：像在等人/); assert.match(sent, /第 1 段不收批註，禁止寫這幾段/);
    assert.deepEqual(made.map(item => item.content), ["再說那段"]);
    const plain = bodies.length; await generateAnnotationBatch(book, "一", targets, [], id);
    assert.ok(!bodies[plain].includes("自己在書上劃的線"), "沒劃過就不多寫");
    setModel(() => "我也看到了。"); from = calls.length;
    const session = createOrGetSession(id); pushChatMessage({ sessionId: session.id, role: "user", content: "這句好", origin: "reading_discuss", mediaData: { readingBookTitle: "潮聲" } } as never);
    await generateReadingChat(session, book, { chapterTitle: "一", chapterContent: `[1] ${P}`, annotations: [], marks: [mark("m1", "路燈亮了", { color: "sage" }), mark("m2", "風從河面", { paragraphIndex: 8 })], focusChapterIndex: 0, paragraphIndexes: [0] }, id);
    assert.equal(calls.length - from, 1); const talk = bodies.at(-1)!;
    assert.match(talk, /第 1 段，[^"]*劃了「路燈亮了」/); assert.ok(!talk.includes("風從河面」"), "範圍外的不帶");
    assert.ok(loadChatMessages(session.id).length > 0 && loadCharacters().some(item => item.id === id));
});

test("共讀紀錄：她的另外一區、有上限、寫明是對書的看法；改了、刪了跟著變；舊紀錄照讀", () => {
    kvRemove(READING_TOGETHER_KEY);
    const { id } = newChar(), chapters = [{ index: 0, title: "第一章" }];
    const session = new ReadingSession({ characterId: id, bookId: "b1" });
    for (let i = 0; i < 70; i++) session.tick({ key: "a", chapterIndex: 0, ends: [{ chapterIndex: 0, paragraphIndex: 0 }] });
    const marks = [...Array.from({ length: 9 }, (_, i) => mark(`m${i}`, "路燈亮了", { color: "sage" })), mark("far1", "風從河面", { paragraphIndex: 5 }), mark("b1", "第一夜", { kind: "bookmark" })];
    recordReadingTogether(session.update("潮聲", chapters, [], new Date(), marks)!);
    let [record] = loadReadingTogether(id);
    assert.equal(record.mine!.length, MAX_NOTES); assert.deepEqual(record.notes, []);
    refreshReadingMark({ ...marks[8], content: "像在等人" }); forgetReadingMark("m7"); [record] = loadReadingTogether(id);
    assert.equal(record.mine!.length, MAX_NOTES - 1);
    const text = readingTogetherText(record, { user: "小禾", character: "阿澈" });
    assert.match(text, /小禾自己在書上劃的線、寫的批註（是小禾對書的看法，不是小禾生活裡發生的事）：/); assert.match(text, /在「路燈亮了」寫了批註：像在等人/);
    assert.match(READING_SUMMARY_RULE, /禁止寫成對方生活裡發生的事/);
    const { mine: _mine, ...old } = record; assert.ok(!readingTogetherText(old, { user: "小禾", character: "阿澈" }).includes("小禾自己"));
    assert.ok(kvGet(READING_TOGETHER_KEY));
});

test("清單：照書的順序、篩選、還沒讀到的只遮角色寫的", () => {
    const chapters = [{ paragraphs: [P, "二", "三"] }, { paragraphs: ["四", "五"] }];
    const his = (id: string, chapterIndex: number, paragraphIndex: number, characterId = "a") => ({ id, bookId: "b1", chapterIndex, paragraphIndex, characterId, characterName: characterId, content: "字", createdAt: "" });
    const items = listNotes([his("h2", 1, 1), his("h1", 0, 1), his("h3", 0, 2, "b")], [mark("m1", "路燈亮了", { color: "sage", content: "好" }), mark("m2", "第一夜", { color: "sky" }), mark("m3", "第一夜", { kind: "bookmark", chapterIndex: 1 })], chapters, readFromPlace(chapters, 0, 2));
    assert.deepEqual(items.map(item => item.id), ["m2", "m1", "h1", "h3", "m3", "h2"]);
    assert.deepEqual(items.filter(item => item.unread).map(item => item.id), ["h3", "h2"]);
    assert.deepEqual(filterNotes(items, "his", "a").map(item => item.id), ["h1", "h2"]);
    assert.deepEqual(filterNotes(items, "mine").map(item => item.id), ["m1"]); assert.deepEqual(filterNotes(items, "line").map(item => item.id), ["m2", "m1"]); assert.deepEqual(filterNotes(items, "bookmark").map(item => item.id), ["m3"]);
});
