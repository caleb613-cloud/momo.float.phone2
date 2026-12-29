// 共創紀錄：重寫那次不帶含舊段落的摘要；只討論不說成寫完；刪角色有勾才清他的共創動態，作品都留。
import { newChar } from "./helpers/memory-kit";
import { mountFile } from "./helpers/mount-file";
import { fakePage, realLibs, RETRY_PARTS, settle, words } from "./helpers/real-libs";
import test from "node:test";
import assert from "node:assert/strict";
import * as store from "../../lib/cocreate-storage";
import * as e from "../../lib/cocreate-engine";
import * as cm from "../../lib/cocreate-memory";
import * as characters from "../../lib/character-storage";
import * as s from "../../lib/settings-storage";
import * as backup from "../../lib/memory-delete-backup";
import * as gone from "../../lib/gone";
import { kvGet, kvSet } from "../../lib/kv-db";

/* eslint-disable @typescript-eslint/no-explicit-any */
const APP = "components/cocreate/cocreate-app.tsx", LIB = "ai_phone_cocreate_library_v1";
const at = (i: number) => new Date(Date.now() - 600_000 + i * 1000).toISOString();

function rig() {
    const c = newChar();
    s.saveApiConfigs([{ id: "a", name: "a", baseUrl: "https://example.invalid/v1", apiKey: "stub", defaultModel: "m", provider: "openai" } as any]);
    s.saveUserIdentities([{ id: "u", name: "小滿", persona: "" } as any]);
    const bindings = s.loadBindingConfig();
    bindings.globalDefaults = { ...bindings.globalDefaults, userIdentityId: "u", apiConfigId: "a", worldBookIds: [] }; s.saveBindingConfig(bindings);
    const calls: string[] = [];
    globalThis.fetch = async (_url: any, init: any) => { calls.push(JSON.stringify(JSON.parse(String(init.body)).messages)); return Response.json({ choices: [{ message: { role: "assistant", content: "新的一段" }, finish_reason: "stop" }] }); };
    const v: any = store.ensureActiveCoCreateChapter(store.createDefaultCoCreateSession(c.id, "試寫"));
    // 0～3 進過「早的總結」，4～5 進過「近的總結」，6～7 還沒總結
    v.messages = ["一問", "一答", "二問", "二答", "三問", "三答", "四問", "四答"].map((text, i) => ({ ...store.createCoCreateMessage(i % 2 ? "assistant" : "user", "write", text, "x", v.activeChapterId), createdAt: at(i) }));
    v.chapters[0].memoryEntries = [{ text: "早的總結", archivedAt: at(3.5) }, { text: "近的總結", archivedAt: at(5.5) }];
    v.rollingSummary = "近的總結"; v.lastMemorySummarizedAt = at(5);
    [["早的總結", 3.5], ["近的總結", 5.5]].forEach(([memory, i], n) => cm.recordCoCreateProjectionEvent({ sessionId: v.id, characterId: c.id, title: "試寫", partnerName: "x", userName: "x", memory: memory as string, timestamp: at(i as number), chapterId: `p${n}` }));
    store.saveCoCreateLibrary({ activeSessionId: v.id, sessions: [v], settings: { ...v.settings, streamingEnabled: false } });
    return { c, v, calls };
}
async function open() {
    const r = rig();
    const libs = await realLibs(APP, { "@/lib/cocreate-engine": e }), page = fakePage();
    const ui = mountFile(APP, "CoCreateApp", { ...libs, ...RETRY_PARTS, "@/components/ui/use-character-view": { useVisibleCharacters: () => characters.loadCharacters() } }, { window: page, document: page, requestAnimationFrame: () => 0 });
    const draw = () => ui.render({ onClose() {} });
    const wait = async (n: number) => { for (let i = 0; i < 40 && r.calls.length < n; i++) { await settle(50); draw(); } await settle(); draw(); };
    const pick = (i: number, label: RegExp) => {
        draw().filter(n => n.type === "button" && /這段的選單/.test(n.props["aria-label"] ?? ""))[i].props.onClick();
        const sheet: any = draw().find(n => n.props.title && /　/.test(String(n.props.title)))!;
        [sheet.props.children].flat(3).filter(Boolean).find((n: any) => label.test(words(n))).props.onClick();
    };
    draw(); await settle(); draw(); draw().find(n => n.type === "button" && n.props.className === "cocreate-work-main")!.props.onClick(); await settle(); draw();
    return { ...r, draw, wait, pick, saved: () => JSON.parse(kvGet(LIB)!).sessions[0] };
}

test("重寫舊段落：摘要含到它就這次不帶、存著的不動；只含別段的照帶；每次只送一次", async () => {
    // [重寫第幾段, 帶早的動態, 帶摘要]
    for (const [index, early, near] of [[5, true, false], [7, true, true], [1, false, false]] as const) {
        const x = await open();
        x.pick(index, /重試以下/); await x.wait(1);
        assert.equal(x.calls.length, 1);
        assert.equal(/早的總結/.test(x.calls[0]), early, `${index} 早`); assert.equal(/近的總結/.test(x.calls[0]), near, `${index} 近`);
        assert.equal(/## 歷史共創摘要/.test(x.calls[0]), near);
        assert.equal(x.saved().rollingSummary, "近的總結"); assert.equal(cm.loadCoCreateProjectionEntries(x.c.id).length, 2);
        assert.ok(x.saved().messages.some((m: any) => m.content === "新的一段"));
    }
});

test("改字重送：那句進過摘要就不帶；下一次照一般送又帶回來", async () => {
    const x = await open();
    const send = async (text: string) => { x.draw().find(n => n.type === "textarea")!.props.onChange({ target: { value: text, style: {} } }); x.draw().find(n => n.type === "button" && /送出|傳送/.test(n.props["aria-label"] ?? ""))!.props.onClick(); };
    x.pick(4, /編輯並重回/); x.draw(); await send("三問改過"); await x.wait(1);
    assert.doesNotMatch(x.calls[0], /近的總結/); assert.match(x.calls[0], /三問改過/);
    await send("五問"); await x.wait(2);
    assert.match(x.calls[1], /近的總結/);
});

test("只討論：總結認得出來，留的紀錄不說寫完；寫過稿子或改過章節的照舊", async () => {
    const { c, v } = rig(); delete v.lastMemorySummarizedAt; v.revisions = [];
    const talk = { ...v, messages: v.messages.map((m: any) => ({ ...m, mode: "discuss" })) };
    assert.equal((await e.generateCoCreateSessionMemory(v))!.discussOnly, false);
    assert.equal((await e.generateCoCreateSessionMemory(talk))!.discussOnly, true);
    assert.equal((await e.generateCoCreateSessionMemory({ ...talk, revisions: [{ id: "r", chapterId: v.chapters[0].id, toolName: "追加", afterContent: "新稿", summary: "", createdAt: at(4) }] }))!.discussOnly, false);
    const put = (discussOnly: boolean) => cm.recordCoCreateProjectionEvent({ sessionId: v.id, characterId: c.id, title: "試寫", partnerName: "x", userName: "x", memory: "談風格", discussOnly })!.content;
    assert.doesNotMatch(put(true), /寫完/); assert.match(put(true), /聊了.*稿子沒有動.*不是真的發生.*談風格/); assert.match(put(false), /一起寫完了一個共創章節/);
});

test("畫面按「立即總結」：全是討論時，存下來的動態寫聊過；等的時候搭檔被刪了就不替他留", async () => {
  for (const leaves of [false, true]) {
    const r = rig(), v = r.v; v.messages = v.messages.map((m: any) => ({ ...m, mode: "discuss" })); delete v.lastMemorySummarizedAt; delete v.rollingSummary; v.chapters[0].memoryEntries = [];
    store.saveCoCreateLibrary({ activeSessionId: v.id, sessions: [v], settings: v.settings }); cm.purgeCoCreateCharacter(r.c.id);
    const libs = await realLibs(APP, { "@/lib/cocreate-engine": { ...e, generateCoCreateSessionMemory: async (v: any, o: any) => { const out = await e.generateCoCreateSessionMemory(v, o); if (leaves) gone.markCharacterDeleting(r.c.id); return out; } } }), page = fakePage();
    const ui = mountFile(APP, "CoCreateApp", { ...libs, ...RETRY_PARTS, "@/components/ui/use-character-view": { useVisibleCharacters: () => characters.loadCharacters() } }, { window: page, document: page, requestAnimationFrame: () => 0 });
    const draw = () => ui.render({ onClose() {} }), press = async (match: RegExp) => { draw().find(n => n.type === "button" && match.test(`${n.props["aria-label"] ?? ""}${words(n)}`))!.props.onClick(); await settle(); draw(); };
    draw(); await settle(); draw(); await press(/目前作品/); await press(/作品選單/); await press(/共創設定/); await press(/立即總結/); await settle();
    const [event] = cm.loadCoCreateProjectionEntries(r.c.id);
    if (leaves) assert.equal(event, undefined);
    else { assert.ok(event); assert.match(event.content, /稿子沒有動/); }
  }
});

function seed() {
    characters.saveCharacters([]);
    const [a, b] = [newChar(), newChar()]; characters.saveCharacters([a, b] as any);
    const work = store.createCoCreateSession("合寫", a.id);
    for (const c of [a, b]) cm.recordCoCreateProjectionEvent({ sessionId: work.id, characterId: c.id, title: "合寫", partnerName: "x", userName: "x", memory: "寫了開頭", chapterId: "c" });
    return { a, b, work };
}
const app = mountFile("lib/character-delete.ts", "cleanupDeletedCharacter", { "./cocreate-memory": cm, "./memory-delete-backup": backup, "./gone": gone }).out as any;
const run = (c: any, withMemories: boolean) => app.cleanupDeletedCharacter(c, withMemories, { load: async () => [], cleanup: async () => undefined, remove: async () => undefined, removeAll: async () => undefined, save: async () => undefined, write: async (k: string, value: string) => { kvSet(k, value); } });

test("刪角色：沒勾共創動態留著，有勾才清他的；一起寫的另一位不動，作品都留", async () => {
    for (const ticked of [false, true]) {
        const { a, b, work } = seed(), before = kvGet(`ai_phone_cocreate_events_${b.id}`), library = kvGet(LIB);
        await run(a, ticked);
        assert.equal(cm.loadCoCreateProjectionEntries(a.id).length, ticked ? 0 : 1);
        assert.equal(kvGet(`ai_phone_cocreate_events_${b.id}`), before); assert.equal(kvGet(LIB), library);
        assert.ok(store.getStoredCoCreateSession(work.id));
    }
});

test("刪除確認視窗：寫明會清幾條共創動態、作品留著、救不回來；沒有就不寫", () => {
    const { a } = seed();
    const view = mountFile("components/character/delete-memories-option.tsx", "DeleteMemoriesOption", {
        "@/lib/dwelling-character-delete": { describeDwellingDelete: async () => [] }, "@/lib/memory-storage": { getMemoryCount: async () => 0 }, "@/lib/cocreate-memory": cm, "@/lib/game-character-delete": { describeGameDelete: () => [] }, "@/lib/vn-character-delete": { describeVnDelete: () => [] },
    });
    assert.match(words(view.render({ characterId: a.id, checked: false, onChange() {} })[0]), /勾了也會刪掉共創動態 1 條（作品會留著），刪了救不回來/);
    assert.deepEqual(cm.describeCoCreateDelete("沒寫過"), []);
});

test("作品庫讀不出來：打開不動原檔；新建一本之前先逐字另存，沒存好就不蓋；正常時不多存", async () => {
    const LIB = "ai_phone_cocreate_library_v1", COPY = "ai_phone_cocreate_unreadable_v1";
    const { kvGet, kvRemove, kvSet } = await import("../../lib/kv-db");
    const db = await import("../../lib/cocreate-storage");
    const wait = () => new Promise(resolve => setTimeout(resolve, 20));
    for (const bad of ['{"sessions":[{"id"', "[]", '{"sessions":{}}', '{"sessions":[null]}']) {
        kvSet(LIB, bad); kvRemove(COPY);
        db.loadCoCreateLibrary("A");
        assert.equal(kvGet(LIB), bad, "只是打開"); assert.equal(kvGet(COPY), null);
        db.createCoCreateSession("新的一本", "A");
        await wait();
        assert.ok(Object.values(JSON.parse(kvGet(COPY)!)).includes(bad), "逐字留著");
        assert.ok(db.loadCoCreateLibrary("A").sessions.some(item => item.title === "新的一本"), "新的看得到");
    }
    kvRemove(LIB); kvRemove(COPY);
    db.createCoCreateSession("好的", "A"); db.createCoCreateSession("又一本", "A");
    await wait();
    assert.equal(kvGet(COPY), null);
    assert.equal(JSON.parse(kvGet(LIB)!).sessions.length, 2);
});
