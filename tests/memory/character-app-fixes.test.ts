// 角色 App 的畫面：匯入、編輯、照片牆、配角。每項都含平常操作照舊
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as store from "../../lib/character-storage";
import type { Character } from "../../lib/character-types";
import * as transfer from "../../lib/character-worldbook-transfer";
import * as cardNotes from "../../lib/character-card-notes";
import * as versions from "../../lib/character-version-storage";
import * as batch from "../../lib/batch-import";
import * as time from "../../lib/character-time";
import * as view from "../../lib/character-board-view";
import { findNpcNameClashes } from "../../lib/npc-generator";
import * as brief from "../../lib/brief-persona";
import { characterDeletedNotice, characterDeleteFailure } from "../../lib/character-delete";
import * as realWorld from "../../lib/real-world/types";
import * as realWorldCard from "../../lib/real-world/card";
import { mountFile } from "./helpers/mount-file";

const APP = "components/phone-character-app.tsx";
type Rec = Record<string, any>;
type El = { type: unknown; props: Rec };
const make = (name = "甲", persona = "原本的", over: Partial<Character> = {}): Character => ({ ...store.createCharacter({ name, persona, avatar: null }), canvasX: 10, canvasY: 34, ...over });
const later = <T,>() => { let done!: (value: T) => void; return { promise: new Promise<T>(resolve => { done = resolve; }), done: (value: T) => done(value) }; };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const button = (nodes: El[], text: string) => nodes.find(node => node.type === "button" && node.props.children === text)?.props;
const aria = (nodes: El[], label: string) => nodes.find(node => node.props["aria-label"] === label)?.props;
const typed = (value: string) => ({ target: { value } });
const env = () => ({ window: Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 840, setTimeout, clearTimeout }), console: { ...console, error() { } } });
const card = (data: Rec, name = "角色.json") => new File([JSON.stringify(data)], name);
const book = (name: string) => ({ name, entries: [{ content: "條目", key: "鍵", comment: "主題" }] });

// ── 匯入 ──
function importer(start: Character[], over: { answer?: Partial<batch.ConflictAnswer>; groups?: Rec[]; failSave?: boolean; failBook?: boolean } = {}) {
    const got = { list: start, rows: [] as batch.BatchResultRow[], asked: [] as batch.ConflictRequest[], bound: [] as Rec[], writes: 0 };
    const screen = mountFile(APP, "CharListView", {
        "@/lib/character-storage": { ...store, hasSavedBackgroundItems: () => true }, "@/lib/character-view": { orderCharacters: (list: unknown) => list }, "@/lib/character-board-view": view,
        "@/lib/character-world-storage": { DEFAULT_CHARACTER_WORLD_ID: "d" }, "@/lib/batch-import": batch, "@/lib/character-card-notes": cardNotes, "@/lib/kv-db": { kvGet: () => null }, "@/lib/character-version-storage": versions,
        "@/components/ui/batch-import-dialogs": { useBatchImportUi: () => ({ begin() { }, setProgress() { }, setResults: (rows: batch.BatchResultRow[]) => { got.rows = rows; }, askConflict: async (req: batch.ConflictRequest) => { got.asked.push(req); return { choice: "overwrite", applyAll: true, ...over.answer }; } }) },
        "@/lib/real-world/types": realWorld, "@/lib/real-world/card": realWorldCard,
        "@/lib/character-worldbook-transfer": { ...transfer, restoreCharacterWorldBooks: (id: string, books: Rec[]) => { if (over.failBook) throw new Error("滿了"); got.bound.push({ id, books }); return { created: books.length, reused: 0 }; } },
    }, env());
    const run = (files: unknown[]) => screen.render({
        characters: start, bgItems: [], currentWorldId: "d", worldGroups: over.groups ?? [{ id: "d", name: "預設世界", memberIds: start.map(c => c.id) }], onNotice() { },
        onUpdateChars: (next: Character[]) => { if (over.failSave) throw new Error("寫不進去"); got.writes++; got.list = next; },
    }).find(node => node.type === "input")!.props.onChange({ target: { files } }) as Promise<void>;
    return { got, run };
}

test("匯入：同一批後面那張蓋掉前面那張，版本和世界書都跟著後面那張", async () => {
    const { got, run } = importer([]);
    await run(["舊的", "新的"].map((text, i) => card({ name: i ? " 甲 " : "甲", description: text, worldBooks: [book(text)] })));
    assert.deepEqual(got.list.map(c => c.persona), ["新的"]);
    assert.equal(typeof got.list[0].canvasX, "number", "照樣排進照片牆");
    assert.equal(got.bound.at(-1)!.books[0].name, "新的");
    assert.equal(versions.getCharacterCurrentVersion(got.list[0].id), 2);
    assert.equal(versions.loadCharacterVersions(got.list[0].id)[0].data.persona, "舊的");
});

test("匯入：平常的新增、覆蓋、另存、略過照舊；覆蓋保留編號、位置和示例對話", async () => {
    const one = make("甲", "原本的", { exampleDialogue: "嗨" });
    const over = importer([one]);
    await over.run([card({ name: "甲", description: "改了" }), card({ name: "乙", description: "新來的" })]);
    assert.deepEqual(over.got.rows.map(row => [row.outcome, row.reason]), [["overwrite", undefined], ["success", undefined]]);
    const [first] = over.got.list;
    assert.deepEqual([first.id, first.canvasX, first.persona, first.exampleDialogue, first.wechatID], [one.id, 10, "改了", "嗨", one.wechatID]);
    const copy = importer([one], { answer: { choice: "copy" } });
    await copy.run([card({ name: "甲", wechatID: one.wechatID })]);
    assert.deepEqual(copy.got.list.map(c => c.name), ["甲", "甲（2）"]);
    assert.notEqual(copy.got.list[1].wechatID, one.wechatID, "另存的那位要有自己的帳號");
    const fresh = importer([]);
    await fresh.run([card({ name: "丙", wechatID: "abc" })]);
    assert.equal(fresh.got.list[0].wechatID, "abc", "沒人用的帳號照卡上的");
    const skip = importer([one], { answer: { choice: "skip" } });
    await skip.run([card({ name: "甲" })]);
    assert.equal(skip.got.writes, 0);
});

test("匯入：兩個世界都有同名的，先問要覆蓋哪一位，只改選的那位；只有一位時不多問", async () => {
    const [a, b] = [make(), make()];
    const groups = [{ id: "d", name: "城裡", memberIds: [a.id] }, { id: "e", name: "海邊", memberIds: [b.id] }];
    const two = importer([a, b], { groups, answer: { targetId: b.id } });
    await two.run([card({ name: "甲", description: "改這位" })]);
    assert.deepEqual(two.got.asked[0].candidates!.map(item => item.id), [a.id, b.id]);
    assert.match(two.got.asked[0].candidates![1].label, /^海邊・甲/);
    assert.deepEqual(two.got.list.map(c => c.persona), ["原本的", "改這位"]);
    const one = importer([a]);
    await one.run([card({ name: "甲" })]);
    assert.equal(one.got.asked[0].candidates, undefined);
    // 「套用到全部」選了覆蓋：碰到好幾位同名的還是要問
    let asked = 0;
    const resolve = batch.createConflictResolver(async () => { asked++; return { choice: "overwrite", applyAll: true }; });
    for (const candidates of [undefined, undefined, [{ id: "a", label: "a" }, { id: "b", label: "b" }]]) await resolve({ fileName: "f", itemName: "甲", candidates });
    assert.equal(asked, 2);
});

test("匯入：大寫副檔名照收；場景略過要說；世界書沒進來要說", async () => {
    const { got, run } = importer([]);
    await run([card({ name: "甲" }, "A.JSON"), card({ name: "乙", scenario: "外出" }), card({ name: "丙", worldBooks: [{ name: "雨", entries: null }, book("雪")] }), card({ name: "丁" }, "圖.gif")]);
    assert.deepEqual(got.rows.map(row => row.outcome), ["success", "success", "success", "fail"]);
    assert.equal(got.rows[1].reason, "略過了場景，沒有加進人設");
    assert.match(got.rows[2].reason!, /1 本世界書讀不懂/);
    const broken = importer([], { failBook: true });
    await broken.run([card({ name: "甲", worldBooks: [book("雨")] })]);
    assert.equal(broken.got.list.length, 1); assert.match(broken.got.rows[0].reason!, /「雨」沒有存進去/);
});

test("匯入：沒存成功不報成功，也不多記一個版本；換了人設而簡介還是舊的要提醒", async () => {
    const one = make("甲", "原本的", { briefPersona: "舊簡介" });
    const { got, run } = importer([one], { failSave: true });
    await assert.rejects(run([card({ name: "甲", description: "改" }), card({ name: "乙" })]));
    assert.deepEqual(got.rows.map(row => row.outcome), ["fail", "fail"]);
    assert.equal(versions.getCharacterCurrentVersion(one.id), 1);
    const ok = importer([one]);
    await ok.run([card({ name: "甲", description: "改" })]);
    assert.equal(ok.got.list[0].briefPersona, "舊簡介"); assert.match(ok.got.rows[0].reason!, /簡量人設還是舊的/);
});

// ── 存檔時跟最新的清單合起來 ──
test("合併：只套用自己改的；別處改的、新增的、刪掉的都留著", () => {
    const [a, b, c] = [make("甲"), make("乙"), make("丙")], copy = (x: Character, over: Rec = {}) => ({ ...structuredClone(x), ...over }) as Character;
    const added = make("丁"), mine = make("戊");
    const out = store.mergeCharacterEdits([a, b, c], [{ ...a, persona: "我改的" }, b, c, mine], [copy(a, { timeZone: "Asia/Tokyo" }), copy(b, { persona: "別處改的" }), added]);
    assert.deepEqual(out.map(x => [x.name, x.persona, x.timeZone]), [["甲", "我改的", "Asia/Tokyo"], ["乙", "別處改的", undefined], ["丁", "原本的", undefined], ["戊", "原本的", undefined]]);
    assert.deepEqual(store.mergeCharacterEdits([a, b], [b], [copy(a), copy(b)]).map(x => x.name), ["乙"], "自己刪的照刪");
    assert.deepEqual(store.mergeCharacterEdits([a], [{ ...a, briefPersona: undefined }], [copy(a, { briefPersona: "舊" })])[0].briefPersona, "舊", "沒改到的欄位不動");
    assert.equal(store.mergeCharacterEdits([{ ...a, briefPersona: "舊" }], [{ ...a, briefPersona: undefined }], [copy(a, { briefPersona: "舊" })])[0].briefPersona, undefined, "自己清掉的照清");
    assert.deepEqual(store.mergeCharacterEdits([a, b], [a, b], []), [a, b], "剛好讀不出來時不當成全刪了");
    assert.deepEqual(store.mergeCharacterEdits([a, b], [a, b, mine], [], true).map(x => x.name), [mine.name], "BX02 別頁真的刪光了：只留剛加的，不把刪掉的帶回來");
});

function app(over: { deleting?: Promise<number>; exporting?: () => Promise<unknown> } = {}) {
    const [a, b] = [make("甲"), make("乙")], notices: string[] = [], contacts: string[] = [];
    store.saveCharacters([a, b]);
    const screen = mountFile(APP, "PhoneCharacterApp", {
        "@/lib/character-storage": { ...store, exportCharacterAsJson: over.exporting ?? (async () => "done"), exportCharacterAsPng: over.exporting }, "@/lib/character-version-storage": versions, "@/lib/character-view": { orderCharacters: (list: unknown) => list },
        "@/lib/character-world-storage": { loadCharacterWorldGroups: () => [], CHARACTER_WORLDS_UPDATED_EVENT: "world" }, "@/lib/character-delete": { characterDeletedNotice, characterDeleteFailure, cleanupDeletedCharacter: async () => { await over.deleting; return { memories: 0, phone: false }; } },
        "@/lib/character-worldbook-transfer": { collectCharacterWorldBooks: () => [] }, "@/lib/kv-db": { kvGet: () => "" },
        "@/lib/chat-storage": { loadChatContacts: () => [], addChatContact: (id: string) => contacts.push(id), createOrGetSession: () => ({ id: "s" }) },
    }, { ...env(), CustomEvent });
    const show = () => screen.render({ onNotice: (text: string) => notices.push(text) });
    const child = () => show().find(node => node.props.characters || node.props.char)!.props;
    return { a, b, notices, contacts, show, child, names: () => store.loadCharacters().map(c => `${c.name}：${c.persona}`) };
}

test("刪一位的時候別處改了另一位、編輯時別處刪了另一位：都照最新的；平常的編輯、刪除照舊", async () => {
    const deleting = later<number>(), one = app({ deleting: deleting.promise });
    one.child().onSelect(one.a);
    const removal = one.child().onDelete(false);
    store.saveCharacters([one.a, { ...one.b, persona: "別處改的" }]);
    deleting.done(0); await removal;
    assert.deepEqual(one.names(), ["乙：別處改的"]);

    const two = app(); two.child().onEdit(two.a); store.saveCharacters([two.a]);
    two.child().onSave({ ...two.a, persona: "新的" }, true);
    assert.deepEqual(two.names(), ["甲：新的"]);

    const gone = app(); gone.child().onEdit(gone.a); store.saveCharacters([gone.b]);
    gone.child().onSave({ ...gone.a, persona: "新的" }, true);
    assert.deepEqual(gone.names(), ["乙：原本的"]); assert.match(gone.notices.at(-1)!, /已經在別的地方刪除/);

    const plain = app(); plain.child().onEdit(plain.a); plain.child().onSave({ ...plain.a, persona: "新的" }, true);
    assert.deepEqual(plain.names(), ["甲：新的", "乙：原本的"]); assert.match(plain.notices.at(-1)!, /已備份舊卡/);
});

test("別處把角色刪光了：舊畫面存檔不會把人帶回來", () => {
    const edit = app(); edit.child().onEdit(edit.a); store.saveCharacters([]);
    edit.child().onSave({ ...edit.a, persona: "舊頁" }, true);
    assert.deepEqual(edit.names(), []); assert.match(edit.notices.at(-1)!, /已經在別的地方刪除/);
});
test("別處把角色刪光了：舊畫面放新角色，只多那一位", () => {
    const add = app(), page = add.child(); store.saveCharacters([]);
    page.onUpdateChars([add.a, add.b, make("丙")]);
    assert.deepEqual(add.names(), ["丙：原本的"]);
});
test("別處刪掉的角色：舊畫面換版本不會重建它的歷史", () => {
    const back = app(); versions.backupCharacterVersion(back.a, "manual"); versions.backupCharacterVersion({ ...back.a, persona: "第二版" }, "manual");
    back.child().onSelect(back.a);
    const second = versions.loadCharacterVersions(back.a.id).find(item => item.version === 2)!;
    versions.clearCharacterVersions(back.a.id); store.saveCharacters([back.b]);
    back.child().onRestoreVersion(second);
    assert.equal(versions.loadCharacterVersions(back.a.id).length, 0);
    assert.deepEqual(back.names(), ["乙：原本的"]); assert.match(back.notices.at(-1)!, /已經在別的地方刪除/);
});
test("角色清單剛好讀不出來：照畫面上的存，不當成全刪了", () => {
    const unread = app(), open = unread.child(); store.saveCharacters("壞掉" as never);
    open.onUpdateChars([{ ...unread.a, persona: "新的" }, unread.b]);
    assert.deepEqual(unread.names(), ["甲：新的", "乙：原本的"]);
});

test("照片牆的「開始聊天」提示：人刪了就收掉，不會加回聯絡人；還在的照樣能開始聊", async () => {
    const one = app(); one.child().onBoardOpen(true); one.child().onPlacementDone(one.a);
    const stale = button(one.show(), "開始聊天")!;
    one.child().onSelect(one.a); await one.child().onDelete(false);
    assert.equal(button(one.show(), "開始聊天"), undefined);
    stale.onClick(); assert.deepEqual(one.contacts, []);
    const two = app(); two.child().onBoardOpen(true); two.child().onPlacementDone(two.a);
    button(two.show(), "開始聊天")!.onClick(); assert.deepEqual(two.contacts, [two.a.id]);
});

test("匯出 JSON 和圖片：真的完成才說成功；取消不說，失敗說失敗", async () => {
    for (const [exporting, want] of [[async () => "done", ["匯出成功"]], [async () => "cancelled", []], [async () => { throw new Error("x"); }, ["匯出失敗，請再試一次"]]] as const) {
        const one = app({ exporting }); one.child().onSelect(one.a); await one.child().onExportJson();
        assert.deepEqual(one.notices, want);
        await one.child().onExportPng(); assert.deepEqual(one.notices, [...want, ...want]);
    }
    const wait = later<unknown>(), one = app({ exporting: () => wait.promise }); one.child().onSelect(one.a); void one.child().onExportJson(); await tick();
    assert.deepEqual(one.notices, []);
});

test("新增角色時重畫，還是同一張卡", () => {
    const one = app(); one.child().onCreate(0);
    assert.equal(one.child().char.id, one.child().char.id);
});

// ── 編輯檔案 ──
function form(char = make(), over: { brief?: () => Promise<string>; existing?: boolean; globals?: Rec } = {}) {
    const saved: Rec[] = [], notices: string[] = [];
    const screen = mountFile(APP, "CharArchiveView", {
        "@/lib/real-world/types": realWorld, "@/lib/canvas-encode": { canvasToSmallBlob: async () => new Blob(["ok"]) }, "@/lib/character-storage": store, "@/lib/character-time": time, "@/lib/character-version-storage": versions,
        "@/components/character/signature-field": { useSignatureDraft: () => ({ dirty: false, value: {} }) }, "@/components/character/character-home": { usePortraitFly: () => null, portraitStyle: () => ({}), Portrait: "Portrait" },
        "@/lib/brief-persona": { ...brief, generateBriefPersonaText: over.brief },
    }, { ...env(), ...over.globals });
    const show = (isEditing = true) => screen.render({ char, isEditing, isExisting: Boolean(over.existing), onSave: (data: Rec) => saved.push(data), onNotice: (text: string) => notices.push(text), onCancelEdit() { } });
    const field = (label: string) => show().find(node => node.props.label === label)!.props;
    const save = () => { button(show(), "儲存")!.onClick(); if (over.existing) button(show(), "覆蓋現在的版本")?.onClick(); };
    return { show, field, save, saved, notices };
}

test("簡介：平常生成照樣填進去；等的時候改了簡介或人設，先不蓋，按「換成這份」才換", async () => {
    const run = async (during?: (f: ReturnType<typeof form>) => void) => {
        const wait = later<string>(), f = form(make(), { brief: () => wait.promise });
        const generating = button(f.show(), "AI 生成")!.onClick(); during?.(f); wait.done("AI 寫的"); await generating;
        return f;
    };
    const plain = await run(); plain.save(); assert.equal(plain.saved[0].briefPersona, "AI 寫的");
    const mine = await run(f => f.field("簡量人設").onChange("我寫的"));
    assert.equal(mine.field("簡量人設").value, "我寫的");
    button(mine.show(), "換成這份")!.onClick(); assert.equal(mine.field("簡量人設").value, "AI 寫的"); assert.equal(button(mine.show(), "換成這份"), undefined);
    const changed = await run(f => f.field("人設").onChange("換了工作"));
    changed.save(); assert.deepEqual([changed.saved[0].persona, changed.saved[0].briefPersona], ["換了工作", undefined]);
});

test("離開編輯後才回來的簡介不要；沒套用的網址也不留著", async () => {
    const wait = later<string>(), f = form(make(), { brief: () => wait.promise, existing: true });
    const generating = button(f.show(), "AI 生成")!.onClick();
    button(f.show(), "貼圖片網址")!.onClick(); aria(f.show(), "圖片網址")!.onChange(typed("https://example.com/a.png"));
    f.show(false); wait.done("晚到的"); await generating;
    assert.ok(!f.show(false).some(node => node.props.text === "晚到的"));
    assert.equal(aria(f.show(), "圖片網址"), undefined);
    assert.equal(button(f.show(), "AI 生成")!.disabled, false, "回來還能再生成");
});

test("照片：網址不對先說、對的照用；還在處理時不能存；後套用的網址不被先選的檔案蓋掉", async () => {
    const f = form(), url = (value: string) => { if (!aria(f.show(), "圖片網址")) button(f.show(), "貼圖片網址")!.onClick(); aria(f.show(), "圖片網址")!.onChange(typed(value)); button(f.show(), "套用")!.onClick(); };
    url("example.com/a.png"); assert.match(f.notices[0], /https/); assert.equal(aria(f.show(), "圖片網址")!.value, "example.com/a.png", "打的字留著可以改");
    url("https://example.com/a.png"); f.save(); assert.equal(f.saved[0].avatar, "https://example.com/a.png");
    let reader: Rec = {};
    const busy = form(make(), { globals: { FileReader: class { constructor() { reader = this as unknown as Rec; } readAsDataURL() { } } } });
    const picking = busy.show().find(node => node.props.type === "file")!.props.onChange({ target: { files: [new File(["x"], "x.png")] } });
    busy.save(); assert.equal(busy.saved.length, 0); assert.match(busy.notices[0], /照片還在處理/);
    button(busy.show(), "貼圖片網址")!.onClick(); aria(busy.show(), "圖片網址")!.onChange(typed("https://example.com/b.png")); button(busy.show(), "套用")!.onClick();
    reader.error = new Error("讀不到"); reader.onerror(); await picking;
    assert.equal(busy.notices.length, 1, "已經不要的那張讀不到不用說"); busy.save(); assert.equal(busy.saved[0].avatar, "https://example.com/b.png");
});

test("時區：清空按 Enter 是跟隨手機；選字按的 Enter 不算；打了字照樣選第一個", () => {
    const enter = (text: string, isComposing = false) => {
        const f = form(); f.show().find(node => node.props.className === "cs-field-value cs-field-link")!.props.onClick();
        aria(f.show(), "搜尋時區")!.onChange(typed(text)); aria(f.show(), "搜尋時區")!.onKeyDown({ key: "Enter", nativeEvent: { isComposing }, preventDefault() { } });
        const open = Boolean(aria(f.show(), "搜尋時區")); f.save(); return [open, f.saved[0].timeZone];
    };
    assert.deepEqual([enter("  "), enter("taipei"), enter("taipei", true)], [[false, undefined], [false, "Asia/Taipei"], [true, undefined]]);
});

test("簡介過期：同一次存檔差幾毫秒不算，之後再改才算", () => {
    const at = Date.parse("2026-03-01T00:00:00Z"), stale = (gap: number) => brief.isBriefPersonaStale({ ...make(), briefPersona: "簡介", briefPersonaUpdatedAt: new Date(at).toISOString(), updatedAt: new Date(at + gap).toISOString() });
    assert.deepEqual([stale(1), stale(0), stale(60_000)], [false, false, true]);
});

// ── 照片牆拖曳 ──
function photo() {
    const ended: unknown[] = [], tapped: string[] = [], moves: number[] = [], marks = new Set<string>(), pinch: { current: unknown } = { current: null };
    const screen = mountFile(APP, "DraggableNode", {}, { document: {} });
    const target = { setPointerCapture() { marks.add("captured"); }, hasPointerCapture: () => true, releasePointerCapture() { }, classList: { add: (name: string) => marks.add(name), remove: (name: string) => marks.delete(name) } };
    const at = (x: number, onButton = false) => ({ pointerId: 1, clientX: x, clientY: 20, currentTarget: target, preventDefault() { }, stopPropagation() { stopped = true; }, target: { tagName: onButton ? "circle" : "IMG", closest: () => onButton ? {} : null } });
    let stopped = false;
    const node = () => screen.render({ id: "a", x: 0, y: 0, rot: 0, zIndex: 1, isEditing: true, use2dTransform: true, zoom: 1, pinchRef: pinch, trashBinRef: { current: { getBoundingClientRect: () => ({ left: 150, right: 200, top: 10, bottom: 30 }) } }, onEditTap: (id: string) => tapped.push(id), onDragMoveAt: (x: number) => moves.push(x), onDragEnd: (...args: unknown[]) => ended.push(args) })[0].props;
    return { ended, tapped, moves, marks, pinch, at, node, stopped: () => { const was = stopped; stopped = false; return was; } };
}

test("照片牆：平常拖了就存；手抖一下只算點按；中斷或改成兩指縮放就回原位", () => {
    const drag = photo(); drag.node().onPointerDown(drag.at(0)); drag.node().onPointerMove(drag.at(40)); drag.node().onPointerUp(drag.at(40));
    assert.deepEqual(drag.ended, [["a", 40, 0]]);
    // 拖完接著按卡片上的按鈕（按到圖示）：不攔、也不開始拖
    drag.marks.clear(); drag.node().onPointerDown(drag.at(10, true)); assert.equal(drag.marks.has("captured"), false);
    const tap = photo(); tap.node().onPointerDown(tap.at(0)); tap.node().onPointerMove(tap.at(2)); assert.match(tap.node().style.transform, /translate\(0px/); tap.node().onPointerUp(tap.at(2)); tap.node().onClickCapture(tap.at(2));
    assert.deepEqual([tap.ended, tap.tapped], [[], ["a"]]);
    const cancel = photo(); cancel.node().onPointerDown(cancel.at(0)); cancel.node().onPointerMove(cancel.at(160)); assert.ok(cancel.marks.has("drag-over-trash")); cancel.node().onPointerCancel(cancel.at(160));
    assert.deepEqual([cancel.ended, cancel.marks.has("drag-over-trash"), cancel.moves.at(-1)], [[], false, -1]); assert.match(cancel.node().style.transform, /translate\(0px/);
    const pinch = photo(); pinch.node().onPointerDown(pinch.at(0)); pinch.node().onPointerMove(pinch.at(20)); pinch.pinch.current = {}; pinch.node().onPointerMove(pinch.at(40));
    assert.deepEqual(pinch.ended, []); assert.match(pinch.node().style.transform, /translate\(0px/);
});

// ── 配角 ──
test("配角：生成中不能換主角；關係建給生成時的那位；重新生成中不能移除", async () => {
    const [a, b] = [make("甲"), make("乙")], reply = later<unknown[]>(), confirmed: string[] = [];
    const npc = (name: string) => ({ name, persona: "同事", personality: "", briefPersona: "", relationLabel: "同事", reverseRelationLabel: "同事" });
    let calls = 0;
    const screen = mountFile(APP, "NpcGeneratorSheet", { "@/lib/npc-generator": { findNpcNameClashes, generateSupportingCharacters: () => ++calls === 1 ? Promise.resolve([npc("丙"), npc("丁")]) : reply.promise } }, env());
    const show = () => screen.render({ characters: [a, b], defaultId: a.id, onConfirm: (_: unknown, id: string) => confirmed.push(id) });
    const select = () => show().find(node => node.type === "select")!.props;
    const first = button(show(), "生成")!.onClick(); assert.equal(select().disabled, true); await first;
    const again = button(show(), "重新生成")!.onClick(); assert.equal(button(show(), "移除")!.disabled, true);
    reply.done([npc("戊")]); await again;
    button(show(), "確認建立")!.onClick(); assert.deepEqual(confirmed, [a.id]);
});

test("配角：補充要求不會跟著換主角送出去；同名的提醒、不擋", async () => {
    const [a, b] = [make("甲"), make("乙")], sent: unknown[][] = [];
    const npc = (name: string) => ({ name, persona: "同事", personality: "", briefPersona: "", relationLabel: "", reverseRelationLabel: "" });
    const screen = mountFile(APP, "NpcGeneratorSheet", { "@/lib/npc-generator": { findNpcNameClashes, generateSupportingCharacters: async (...args: unknown[]) => { sent.push(args.slice(0, 2)); return [npc("丙"), npc(" 丙"), npc("乙")]; } } }, env());
    const show = () => screen.render({ characters: [a, b], defaultId: a.id, onConfirm() { } });
    const of = (type: string) => show().filter(node => node.type === type).map(node => node.props);
    of("textarea")[0].onChange(typed("他家的事")); of("select")[0].onChange(typed(b.id)); assert.equal(of("textarea")[0].value, "");
    of("select")[0].onChange(typed(a.id)); assert.equal(of("textarea")[0].value, "他家的事", "換回來還在");
    of("select")[0].onChange(typed(b.id)); await button(show(), "生成")!.onClick();
    assert.deepEqual(sent, [[b.id, ""]]);
    const confirm = () => show().find(node => node.type === "button" && /^確認建立/.test(String(node.props.children)))!.props;
    assert.equal(confirm().disabled, false);
    assert.equal(show().filter(node => /同名/.test(String(node.props.children))).length, 3);
    of("input").find(input => input.value === " 丙")!.onChange(typed("丁")); of("input").find(input => input.value === "乙")!.onChange(typed("戊"));
    assert.equal(show().filter(node => /同名/.test(String(node.props.children))).length, 0);
});

test("編輯時別處剛改了名字：修改前的備份是最新那張卡，不是畫面上的舊名", () => {
    const one = app(); one.child().onEdit(one.a); store.saveCharacters([{ ...one.a, name: "甲二" }, one.b]);
    one.child().onSave({ ...one.a, persona: "新的" }, true);
    assert.deepEqual(one.names(), ["甲二：新的", "乙：原本的"]); assert.deepEqual(versions.loadCharacterVersions(one.a.id).map(v => v.data.name), ["甲二"]);
});
