// 共創刪章：那章的對話留在存檔，不顯示、不送；復原後位置、章號、對話都回來。正文可以刪到空白。
import { newChar } from "./helpers/memory-kit";
import { mountFile } from "./helpers/mount-file";
import { fakePage, realLibs, RETRY_PARTS, settle, words } from "./helpers/real-libs";
import test from "node:test";
import assert from "node:assert/strict";
import * as store from "../../lib/cocreate-storage";
import * as t from "../../lib/cocreate-tools";
import * as e from "../../lib/cocreate-engine";
import * as ch from "../../lib/cocreate-chapters";
import * as characters from "../../lib/character-storage";
import * as s from "../../lib/settings-storage";
import { mergeCoCreateInBackground as merge } from "../../lib/cocreate-keep";
import { recordCoCreateProjectionEvent } from "../../lib/cocreate-memory";
import { kvGet, kvSet } from "../../lib/kv-db";

const APP = "components/cocreate/cocreate-app.tsx", LIB = "ai_phone_cocreate_library_v1";
const at = (i: number) => new Date(Date.now() - 600_000 + i * 1000).toISOString();
/** 甲乙丙三章，每章一問一答；最後一則分不出是哪一章 */
function book(id = "A"): any {
    const v: any = store.createDefaultCoCreateSession(id, "試寫");
    for (const content of ["甲", "乙", "丙"]) v.chapters.push({ ...store.createNextCoCreateChapter(v.chapters), title: `${content}章`, content: `${content}的正文` });
    v.activeChapterId = v.chapters[2].id;
    v.messages = v.chapters.flatMap((c: any, i: number) => [["user", "問"], ["assistant", "答"]].map(([role, word], j) => ({ ...store.createCoCreateMessage(role as never, "write", `${c.title}${word}`, "x", c.id), createdAt: at(i * 2 + j) })));
    v.messages.push({ ...store.createCoCreateMessage("user", "write", "很舊的話", "x", v.chapters[1].id), createdAt: at(9), chapterGuessed: true });
    return v;
}
const del = (v: any, num: string, autoAccept = true) => t.executeCoCreateToolCalls(v, [{ name: "刪除", args: { path: `章節/${num}` } }], 1, [], { autoAccept }).session as any;
const shown = (v: any) => ch.shownCoCreateMessages(v).map(m => m.content);
const toc = (v: any) => v.chapters.map((c: any) => `${c.num}${c.title}${c.content}`);
const last = (v: any) => v.revisions.filter((r: any) => r.deletedChapter).at(-1).id;
const back = (v: any, id = last(v)) => t.rollbackCoCreateRevision(v, id);
const ALL = ["甲章問", "甲章答", "乙章問", "乙章答", "丙章問", "丙章答", "很舊的話"], NO_B = ALL.filter(x => !x.startsWith("乙"));

test("刪章：直接刪、確認後才刪，那章的對話留著但不算；分不出哪一章的照舊；復原後都回來", () => {
    const v = book(), queued = del(v, "02", false);
    assert.deepEqual(shown(queued), ALL, "還沒確認就照舊");
    for (const gone of [del(v, "02"), t.applyCoCreatePendingMutation(queued, queued.pendingMutations[0].id).session as any]) {
        assert.equal(gone.messages.length, 7); assert.deepEqual(shown(gone), NO_B);
        assert.deepEqual(toc(gone), ["01甲章甲的正文", "02丙章丙的正文"]);
        const out = back(gone);
        assert.ok(out.success); assert.deepEqual(toc(out.session), toc(v)); assert.deepEqual(shown(out.session), ALL);
        assert.equal(out.session.revisions.length, 0);
    }
    assert.deepEqual(shown({ ...v, chapters: v.chapters.slice(1) }), ALL, "以前刪掉、沒有紀錄的照舊");
});

test("連刪兩章不管先復原哪一章，順序都對；後來新增過章節也不重號", () => {
    const v = book();
    for (const [a, b] of [["02", "02"], ["01", "01"], ["03", "02"], ["02", "01"]]) for (const flip of [false, true]) {
        const gone = del(del(v, a), b), ids = gone.revisions.map((r: any) => r.id);
        if (flip) ids.reverse();
        assert.deepEqual(toc(back(back(gone, ids[0]).session, ids[1]).session), toc(v), `${a}${b}${flip}`);
    }
    const more = del(v, "02"); more.chapters.push({ ...store.createNextCoCreateChapter(more.chapters), title: "丁章", content: "" });
    assert.deepEqual(back(more).session.chapters.map(c => c.num + c.title), ["01甲章", "02乙章", "03丙章", "04丁章"]);
});

test("這章之前的修訂跟著回來；刪章的紀錄不會被後面的修訂擠掉，畫面一直列得到", () => {
    const edit = (v: any, i: number) => t.executeCoCreateToolCalls(v, [{ name: "追加", args: { path: "章節/01/正文", content: `句${i}` } }], 1, [], { autoAccept: true }).session as any;
    let v = t.executeCoCreateToolCalls(book(), [{ name: "追加", args: { path: "章節/02/正文", content: "新" } }], 1, [], { autoAccept: true }).session as any;
    v = del(v, "02");
    assert.equal(ch.listedCoCreateRevisions(v).length, 1, "那章不在，一般修訂先不列");
    assert.equal(ch.listedCoCreateRevisions(back(v).session).length, 1);
    for (let i = 0; i < 90; i++) v = edit(v, i);
    assert.equal(v.revisions.length, 80); assert.equal(ch.listedCoCreateRevisions(v).length, 7);
    assert.ok(back(v).success);
});

test("存檔再讀回來：刪掉的還藏著、還能復原；舊訊息沒記章的不跟著藏", () => {
    const v = book(); delete v.messages[6].chapterGuessed; delete v.messages[6].chapterId; v.activeChapterId = v.chapters[1].id;
    kvSet(LIB, JSON.stringify({ activeSessionId: v.id, sessions: [v], settings: v.settings }));
    store.saveCoCreateSession(del(store.getStoredCoCreateSession(v.id), "02"));
    const read: any = store.getStoredCoCreateSession(v.id);
    assert.deepEqual(shown(read), NO_B); assert.equal(read.messages.length, 7);
    assert.deepEqual(toc(back(read).session), toc(v));
});

test("刪章：摘要含那章的對話就退回上一份，沒含到就留著；復原後換回來", () => {
    const v = book();
    v.chapters[0].memoryEntries = [{ text: "甲的總結", archivedAt: at(1.5) }]; v.chapters[2].memoryEntries = [{ text: "乙丙的總結", archivedAt: at(5.5) }];
    v.rollingSummary = "乙丙的總結"; v.lastMemorySummarizedAt = at(5);
    assert.equal(del(v, "01").rollingSummary, "乙丙的總結");
    const gone = del(v, "02"); assert.equal(gone.rollingSummary, "甲的總結"); assert.equal(back(gone).session.rollingSummary, "乙丙的總結");
    // 摘要裡兩章都刪了：只復原一章還不能換回來
    const both = del(gone, "02"), ids = both.revisions.map((r: any) => r.id), one = back(both, ids[0]).session;
    assert.equal(one.rollingSummary, "甲的總結"); assert.equal(back(one, ids[1]).session.rollingSummary, "乙丙的總結");
});

test("合併：搭檔刪章時她改過那章就留著、對話也照舊；她剛復原的不會再被刪；兩邊都刪只有一筆", () => {
    const sent = book(), written = del(sent, "02");
    const edited = { ...sent, chapters: sent.chapters.map((c: any, i: number) => i === 1 ? { ...c, content: "改過" } : c) };
    const kept = merge(edited, sent, written);
    assert.equal(kept.chapters.length, 3); assert.deepEqual(shown(kept), ALL); assert.equal(kept.revisions.length, 0);
    const gone = merge(sent, sent, written); assert.deepEqual(shown(gone), NO_B); assert.equal(gone.chapters.length, 2);
    const again = merge(back(gone).session, sent, written, [written]); assert.deepEqual(toc(again), toc(sent)); assert.deepEqual(shown(again), ALL);
    assert.equal(merge(del(sent, "02"), sent, written).revisions.length, 1);
    // 她刪掉的那章，搭檔剛好又寫了字：復原時看得到
    const more = t.executeCoCreateToolCalls(sent, [{ name: "追加", args: { path: "章節/02/正文", content: "新的字" } }], 1, [], { autoAccept: true }).session;
    assert.match(back(merge(del(sent, "02"), sent, more)).session.chapters[1].content!, /新的字/);
});

function rig() {
    const c = newChar();
    s.saveApiConfigs([{ id: "a", name: "a", baseUrl: "https://example.invalid/v1", apiKey: "stub", defaultModel: "m", provider: "openai" } as any]);
    s.saveUserIdentities([{ id: "u", name: "小滿", persona: "" } as any]);
    const bindings = s.loadBindingConfig();
    bindings.globalDefaults = { ...bindings.globalDefaults, userIdentityId: "u", apiConfigId: "a", worldBookIds: [] }; s.saveBindingConfig(bindings);
    const calls: string[] = [];
    globalThis.fetch = async (_url: any, init: any) => { calls.push(JSON.stringify(JSON.parse(String(init.body)).messages)); return Response.json({ choices: [{ message: { role: "assistant", content: "好" }, finish_reason: "stop" }] }); };
    return { c, calls, v: book(c.id) };
}

test("送出去的歷史、預覽、總結輸入、含那章的共創動態都沒有刪掉那章的對話；復原後又有", async () => {
    const { c, v, calls } = rig();
    recordCoCreateProjectionEvent({ sessionId: v.id, characterId: c.id, title: "試寫", partnerName: "x", userName: "x", memory: "甲章的動態", timestamp: at(1.5), chapterId: "p1" });
    recordCoCreateProjectionEvent({ sessionId: v.id, characterId: c.id, title: "試寫", partnerName: "x", userName: "x", memory: "乙章的動態", timestamp: at(5.5), chapterId: "p2" });
    const gone = del(v, "02"), run = async (w: any) => {
        calls.length = 0;
        await e.generateCoCreateReply(w, "write"); await e.generateCoCreateSessionMemory(w);
        assert.equal(calls.length, 2);
        return [...calls, JSON.stringify((await e.previewCoCreatePromptPayload(w, "write")).messages)];
    };
    const [reply, memory, preview] = await run(gone);
    for (const text of [reply, memory, preview]) { assert.doesNotMatch(text, /乙章/); assert.match(text, /甲章問/); assert.match(text, /很舊的話/); }
    assert.match(reply, /甲章的動態/);
    const again = await run(back(gone).session);
    for (const text of again) assert.match(text, /乙章答/);
    assert.match(again[0], /乙章的動態/);
});

async function open() {
    const c = newChar(), sent: any[] = [], v = book(c.id);
    store.saveCoCreateLibrary({ activeSessionId: v.id, sessions: [v], settings: v.settings });
    const libs = await realLibs(APP, { "@/lib/cocreate-engine": { generateCoCreateReply: async (draft: any) => { sent.push(draft); return { content: "新的回答", updatedSession: draft }; }, CoCreateCutError: class extends Error {}, generateCoCreateChapterAutoArchive: async () => null, generateCoCreateSessionMemory: async () => null } });
    const page = fakePage({ getSelection: () => null }), ui = mountFile(APP, "CoCreateApp", { ...libs, ...RETRY_PARTS, "@/components/ui/use-character-view": { useVisibleCharacters: () => characters.loadCharacters() } }, { window: page, document: page, requestAnimationFrame: () => 0 });
    const draw = () => ui.render({ onClose() {} });
    const press = async (match: RegExp, n = 0) => { const hit = draw().filter(x => x.type === "button" && match.test(`${x.props["aria-label"] ?? ""}${words(x)}`)); assert.ok(hit[n], String(match)); hit[n].props.onClick(); await settle(); draw(); };
    draw(); await settle(); draw(); await press(/試寫.*目前作品/); await settle();
    const said = () => draw().filter(n => n.type === "article" && n.props["data-cc-msg"]).length;
    return { draw, press, said, sent, saved: () => JSON.parse(kvGet(LIB)!).sessions[0] };
}

test("畫面：刪章後稿紙不顯示、存檔還在；重寫前面那段也不會把它們弄丟；從「最近修訂」復原後又看得到", async () => {
    const x = await open(); assert.equal(x.said(), 7);
    await x.press(/^章節$/); await x.press(/^刪除第 02 章/);
    assert.equal(x.draw().find(n => n.type === "button" && /確認刪除/.test(words(n)))!.props.className, "cocreate-danger-action");
    assert.match(words(x.draw().find(n => n.props["aria-labelledby"] === "cocreate-chapter-delete-title")), /對話也會收起來.*最近修訂/);
    await x.press(/確認刪除/); assert.equal(x.saved().messages.length, 7);
    await x.press(/^正文$/); assert.equal(x.said(), 5);
    // 重寫第一段回覆：後面看得到的換掉，收起來的留著
    x.draw().filter(n => n.type === "button" && /這段的選單/.test(n.props["aria-label"] ?? ""))[1].props.onClick();
    const sheet: any = x.draw().find(n => n.props.title && /　/.test(String(n.props.title)))!;
    [sheet.props.children].flat(3).filter(Boolean).find((n: any) => /重試以下/.test(words(n))).props.onClick(); await settle(); x.draw();
    assert.deepEqual(x.saved().messages.map((m: any) => m.content).sort(), ["乙章問", "乙章答", "新的回答", "甲章問"].sort());
    await x.press(/^章節$/); await x.press(/復原這一章/);
    assert.ok(!x.draw().find(n => n.type === "button" && words(n) === "復原")!.props.className, "復原不是危險動作，不用紅色");
    await x.press(/^復原$/); await x.press(/^正文$/);
    assert.equal(x.said(), 4); assert.deepEqual(x.saved().chapters.map((c: any) => c.num + c.title), ["01甲章", "02乙章", "03丙章"]);
});

test("畫面：正文刪到完全空白存得進去，之後退得回來", async () => {
    const x = await open();
    await x.press(/^章節$/); await x.press(/^開啟第 02 章/); await x.press(/^編輯章節/);
    const body = x.draw().find(n => n.props["data-placeholder"]?.startsWith("這一章還沒有正文"))!;
    body.props.ref.current = { innerText: "", focus() {}, contains: () => false };
    await x.press(/^儲存修改/);
    assert.equal(x.saved().chapters[1].content, undefined); assert.equal(x.saved().chapters[1].words, 0); assert.equal(x.saved().chapters[1].title, "乙章");
    const v: any = store.loadCoCreateSession(); assert.equal(t.rollbackCoCreateRevision(v, v.revisions[0].id).session.chapters[1].content, "乙的正文");
});
