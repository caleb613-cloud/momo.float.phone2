// 共創：等記憶的時候收回的私聊不送出去。只用替身模型。
import "./helpers/fake-idb";
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as e from "../../lib/cocreate-engine";
import * as db from "../../lib/cocreate-storage";
import * as chat from "../../lib/chat-storage";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import * as s from "../../lib/settings-storage";

const secret = "藍色圍巾放在抽屜裡";
const kept = "明天一起吃早餐";

for (const native of [false, true]) test(`等記憶的時候收回的私聊不送出去，沒收回的照送（${native ? "原生動作" : "文字動作"}）`, async () => {
    const c = createCharacter({ name: "甲", persona: "慢熟", personality: "慢熟", tags: [], avatar: null } as any);
    saveCharacters([c]);
    s.saveApiConfigs([{ id: "a", name: "a", baseUrl: "https://example.invalid/v1", apiKey: "stub", defaultModel: "m", provider: "openai", enableNativeTools: native } as any]);
    s.saveUserIdentities([{ id: "u", name: "小滿", persona: "" } as any]);
    // 她收回的那句如果剛好是關鍵字，世界書也不該再被它叫出來
    s.saveWorldBooks([{ id: "w", name: "設定", entries: [{ uid: "1", key: "藍色圍巾", content: "黃茶杯在窗邊", constant: false, position: 1, depth: 4, probability: 100, useProbability: true, role: 0, insertion_order: 100, keysecondary: "", comment: "", use_regex: false, disable: false, preventRecursion: false }] }] as any);
    const bindings = s.loadBindingConfig();
    bindings.globalDefaults = { ...bindings.globalDefaults, userIdentityId: "u", apiConfigId: "a", worldBookIds: ["w"] };
    s.saveBindingConfig(bindings);
    const sessionId = chat.createOrGetSession(c.id).id;
    chat.pushChatMessage({ sessionId, role: "user", content: kept } as any);

    const v = db.ensureActiveCoCreateChapter(db.createDefaultCoCreateSession(c.id, "書"));
    v.settings.streamingEnabled = false;
    v.messages = [db.createCoCreateMessage("user", "write", "開始", "小滿", v.activeChapterId)];
    const sent: string[] = [];
    globalThis.fetch = async (_url: any, init: any) => {
        sent.push(JSON.stringify(JSON.parse(String(init.body)).messages));
        return Response.json({ choices: [{ message: { role: "assistant", content: "好" }, finish_reason: "stop" }] });
    };

    const message = chat.pushChatMessage({ sessionId, role: "user", content: secret } as any) as { id: string };
    await e.generateCoCreateReply(v, "write");
    assert.ok(sent[0].includes(secret) && sent[0].includes("黃茶杯"), "沒收回時照送");

    // 近況讀完、還沒送出的那一刻收回
    const run = e.generateCoCreateReply(v, "write");
    for (let i = 0; i < 6; i += 1) await new Promise<void>((done) => queueMicrotask(done));
    assert.equal(sent.length, 1, "收回時還沒送出");
    chat.retractChatMessage(message.id);
    await run;
    assert.equal(sent.length, 2, "只送一次");
    assert.ok(!sent[1].includes(secret), "收回的不送");
    assert.ok(!sent[1].includes("黃茶杯"), "也不拿它叫出世界書");
    assert.ok(sent[1].includes(kept), "沒收回的照送");
});

test("這一章已歸檔時，輸入列上面說會寫進第幾章，跟真的寫進去的同一章", async () => {
    const { mountFile } = await import("./helpers/mount-file");
    const { fakePage, realLibs, RETRY_PARTS, settle, words } = await import("./helpers/real-libs");
    const APP = "components/cocreate/cocreate-app.tsx";
    const c = createCharacter({ name: "甲", persona: "慢熟", personality: "慢熟", tags: [], avatar: null } as any);
    saveCharacters([c]);
    /** archived：每一章歸檔了沒；at：選著第幾章 */
    const open = async (archived: boolean[], at: number) => {
        let v = db.ensureActiveCoCreateChapter(db.createDefaultCoCreateSession(c.id, "試寫"));
        while (v.chapters.length < archived.length) v = { ...v, chapters: [...v.chapters, db.createNextCoCreateChapter(v.chapters)] };
        v = { ...v, activeChapterId: v.chapters[at].id, chapters: v.chapters.map((chapter, i) => archived[i] ? { ...chapter, archivedAt: "2026-01-01T00:00:00.000Z" } : chapter) };
        v.messages = [db.createCoCreateMessage("user", "write", "他推開門。", "小滿", v.activeChapterId), db.createCoCreateMessage("assistant", "write", "門後是海。", "甲", v.activeChapterId)];
        db.saveCoCreateLibrary({ activeSessionId: v.id, sessions: [v], settings: v.settings });
        const libs = await realLibs(APP, { "@/lib/cocreate-engine": { generateCoCreateReply: async (draft: any) => ({ content: "好。", updatedSession: draft }), CoCreateCutError: class extends Error { }, generateCoCreateChapterAutoArchive: async () => null, generateCoCreateSessionMemory: async () => null } });
        const page = fakePage();
        const ui = mountFile(APP, "CoCreateApp", { ...libs, ...RETRY_PARTS, "@/components/ui/use-character-view": { useVisibleCharacters: () => [c] } }, { window: page, document: page, requestAnimationFrame: () => 0 });
        const draw = () => ui.render({ onClose() { } });
        draw(); await settle(); draw().find(n => n.props.className === "cocreate-work-main")!.props.onClick(); await settle(); draw();
        const saved = () => db.getStoredCoCreateSession(v.id)!;
        return {
            draw, saved,
            note: () => words(draw().find(n => /cocreate-send-note/.test(String(n.props.className)))),
            press: (label: string) => draw().find(n => n.type === "button" && words(n) === label)!.props.onClick(),
            send: async () => { draw().find(n => n.type === "textarea")!.props.onChange({ target: { value: "天亮了。", style: {} } }); draw().find(n => n.props["aria-label"] === "傳送")!.props.onClick(); await settle(); draw(); },
            landed: () => { const s = saved(), said = s.messages.find(m => m.content === "天亮了。")!; return s.chapters.find(ch => ch.id === said.chapterId)!.num; },
        };
    };
    // 沒歸檔：不出現，寫進這一章
    const plain = await open([true, false], 1);
    assert.equal(plain.note(), ""); await plain.send(); assert.equal(plain.landed(), "02");
    // 選著歸檔的，後面有撰寫中的：說的和寫的都是最後一個沒歸檔的
    const jump = await open([true, false, false], 0), before = JSON.stringify(jump.saved());
    assert.equal(jump.note(), "這一章已歸檔，會寫進第 03 章");
    jump.press("討論"); assert.equal(jump.note(), "這一章已歸檔，會接在第 03 章");
    assert.equal(JSON.stringify(jump.saved()), before, "只是說明，不動存檔");
    await jump.send(); assert.equal(jump.landed(), "03");
    assert.equal(jump.note(), "", "換到那一章之後就不說了");
    // 全部歸檔：會新開一章
    const fresh = await open([true, true], 1);
    assert.equal(fresh.note(), "這一章已歸檔，會新開第 03 章");
    assert.equal(fresh.saved().chapters.length, 2);
    await fresh.send(); assert.equal(fresh.landed(), "03"); assert.equal(fresh.saved().chapters.length, 3);
    // 改舊的一句：寫回那一句原本的章節，不說會換章
    const edit = await open([true, false], 0);
    assert.notEqual(edit.note(), "");
    edit.draw().filter(n => /這段的選單/.test(n.props["aria-label"] ?? ""))[0].props.onClick();
    const sheet = edit.draw().find(n => n.props.title && /　/.test(String(n.props.title)))!;
    [sheet.props.children].flat(3).filter(Boolean).find((n: any) => /編輯/.test(words(n))).props.onClick();
    assert.equal(edit.note(), ""); await edit.send(); assert.equal(edit.landed(), "01");
});
