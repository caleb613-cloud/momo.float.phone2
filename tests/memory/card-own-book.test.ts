// 外部角色卡自己附的世界書（character_book，酒館格式）：跟角色一起收進來、掛給那個角色；同名的先問，讀不懂的說明
import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as store from "../../lib/character-storage";
import * as settings from "../../lib/settings-storage";
import * as transfer from "../../lib/character-worldbook-transfer";
import * as versions from "../../lib/character-version-storage";
import * as batch from "../../lib/batch-import";
import * as view from "../../lib/character-board-view";
import * as cardNotes from "../../lib/character-card-notes";
import * as realWorld from "../../lib/real-world/types";
import * as realWorldCard from "../../lib/real-world/card";
import * as usage from "../../lib/binding-usage";
import type { Character } from "../../lib/character-types";
import type { WorldBookConfig } from "../../lib/settings-types";
import { mountFile } from "./helpers/mount-file";

type Rec = Record<string, any>;
type Answer = Partial<batch.ConflictAnswer>;
const person = (name: string): Character => ({ ...store.createCharacter({ name, persona: "原本的", avatar: null }), canvasX: 1, canvasY: 1 });
const setConfig = (over: Rec = {}) => settings.saveBindingConfig({ globalDefaults: {}, characterBindings: [], ...over } as any);
const entry = (content: string, over: Rec = {}) => ({ keys: ["燈塔"], secondary_keys: [], content, comment: content, enabled: true, insertion_order: 10, position: "before_char", extensions: {}, ...over });
const card = (name: string, book: unknown, over: Rec = {}) => ({ spec: "chara_card_v2", spec_version: "2.0", data: { name, description: "圖書館員", character_book: book, ...over } });
const book = (name: string, entries: unknown) => ({ name, entries });
const saveBook = (name: string, contents: string[]): WorldBookConfig => {
    const made = settings.parseWorldBookFromJson(JSON.stringify(book(name, contents.map(c => entry(c)))))!;
    settings.saveWorldBooks([...settings.loadWorldBooks(), made]);
    return made;
};
const json = (value: unknown, i = 0) => new File([JSON.stringify(value)], `${i}.json`, { type: "application/json" });
/** 外部工具匯出的 PNG：只有 chara 那一段 */
function png(value: unknown): File {
    const text = Buffer.from(`chara\0${Buffer.from(JSON.stringify(value)).toString("base64")}`, "latin1");
    const chunk = (type: string, data: Buffer) => { const size = Buffer.alloc(4); size.writeUInt32BE(data.length); return Buffer.concat([size, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]); };
    return new File([Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("tEXt", text), chunk("IEND", Buffer.alloc(0))])], "0.png", { type: "image/png" });
}

/** 角色 App 的匯入：真的解析、真的存檔，只有視窗的回答是給的 */
async function run(files: File[], { character = "overwrite", books = [] }: { character?: batch.ConflictChoice; books?: Answer[] } = {}) {
    const start = store.loadCharacters(); let rows: batch.BatchResultRow[] = [];
    const asked: { name: string; note?: string; candidates?: batch.ConflictRequest["candidates"] }[] = [];
    const screen = mountFile("components/phone-character-app.tsx", "CharListView", {
        "@/lib/character-storage": { ...store, hasSavedBackgroundItems: () => true }, "@/lib/character-view": { orderCharacters: (list: unknown) => list }, "@/lib/character-board-view": view,
        "@/lib/character-world-storage": { DEFAULT_CHARACTER_WORLD_ID: "d" }, "@/lib/batch-import": batch, "@/lib/kv-db": { kvGet: () => null }, "@/lib/character-version-storage": versions, "@/lib/canvas-encode": {},
        "@/components/ui/batch-import-dialogs": { useBatchImportUi: (noun: string) => ({
            begin() { }, setProgress() { }, setResults: (got: batch.BatchResultRow[]) => { rows = got; },
            askConflict: async (req: batch.ConflictRequest) => {
                if (noun !== "世界書") return { choice: character, applyAll: true };
                asked.push({ name: req.itemName, note: req.overwriteNote?.(), candidates: req.candidates });
                return { choice: "copy", applyAll: false, ...books[asked.length - 1] };
            },
        }) },
        "@/lib/real-world/types": realWorld, "@/lib/real-world/card": realWorldCard, "@/lib/character-worldbook-transfer": transfer, "@/lib/settings-storage": settings, "@/lib/character-card-notes": cardNotes,
    }, { window: Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 840, setTimeout, clearTimeout }) });
    await screen.render({
        characters: start, bgItems: [], currentWorldId: "d", worldGroups: [{ id: "d", name: "預設世界", memberIds: start.map(c => c.id) }], onNotice() { }, onUpdateChars: (next: Character[]) => store.saveCharacters(next),
    }).find(node => node.type === "input")!.props.onChange({ target: { files } });
    return { rows, asked };
}
const idOf = (name: string) => store.loadCharacters().find(c => c.name === name)!.id;
const slotOf = (id: string) => settings.loadBindingConfig().characterBindings.find(b => b.characterId === id)?.defaults;
const booksOf = (id: string) => (slotOf(id)?.worldBookIds ?? []).map(bookId => settings.loadWorldBooks().find(b => b.id === bookId)!);
const shape = (list: WorldBookConfig[]) => list.map(b => [b.name, b.entries.map(e => e.content)]);
beforeEach(() => { store.saveCharacters([]); settings.saveWorldBooks([]); setConfig(); });

test("新匯入：書一起收、掛給他，寫明幾條；停用的照樣停用；深度、次要關鍵字留著", async () => {
    const { rows, asked } = await run([json(card("甲", book("霧港", [
        entry("燈塔在北邊", { secondary_keys: ["夜晚"], selective: true, extensions: { position: 4, depth: 2, role: 1, selectiveLogic: 3 } }),
        entry("港口禁漁", { enabled: false }), entry("一直都在", { constant: true, keys: [] }),
    ])))]);
    assert.equal(rows[0].outcome, "success"); assert.equal(asked.length, 0);
    assert.equal(rows[0].reason, "附的世界書「霧港」收了 3 條，其中 1 條在卡裡是停用的，照樣停用，掛給這個角色");
    const [got] = booksOf(idOf("甲"));
    assert.deepEqual(shape([got]), [["霧港", ["燈塔在北邊", "港口禁漁", "一直都在"]]]);
    assert.deepEqual(got.entries.map(e => e.disable), [false, true, false]);
    const [first] = got.entries;
    assert.deepEqual([first.position, first.depth, first.role, first.keySecondary, first.keyLogic], [4, 2, 1, "夜晚", 3]);
    assert.equal(got.entries[1].position, 0); assert.equal(got.entries[2].constant, true);
});

test("PNG 卡、書沒有名字、條目是物件形狀：一樣收；開場白照樣略過並說明", async () => {
    const { rows } = await run([png(card("甲", { entries: { 0: entry("一"), 1: entry("二") } }, { first_mes: "雨停了" }))]);
    assert.equal(rows[0].reason, "略過了開場白，沒有加進人設；附的世界書「甲的世界書」收了 2 條，掛給這個角色");
    assert.deepEqual(shape(booksOf(idOf("甲"))), [["甲的世界書", ["一", "二"]]]);
});

test("全域和 App 的書照讀，不會因為多了這本就讀不到；清單上也這樣標", async () => {
    setConfig({ globalDefaults: { worldBookIds: ["g"] }, appDefaults: { story: { worldBookIds: ["s"] } } });
    await run([json(card("甲", book("霧港", [entry("一")])))]);
    const id = idOf("甲"), [own] = slotOf(id)!.worldBookIds!, now = settings.loadBindingConfig();
    assert.deepEqual(settings.resolveBinding(now, id, "chat").worldBookIds, ["g", own]);
    assert.deepEqual(settings.resolveBinding(now, id, "story").worldBookIds, ["s", own]);
    assert.deepEqual(now.globalDefaults.worldBookIds, ["g"]);
    const marks = usage.characterBookMarks(id, new Set(["g", own]))!;
    assert.deepEqual([...marks.marks], [["g", "全域預設"], [own, "使用中"]]); assert.match(marks.note, /全域預設那幾本也會讀/);
});

test("同名角色覆蓋：掛在原本那位，原本的書和綁法不動；另存：掛在新的那位", async () => {
    const old = person("甲"); store.saveCharacters([old]);
    const mine = saveBook("自己的書", ["我寫的"]);
    const kept = { characterId: old.id, defaults: { worldBookIds: [mine.id], presetId: "p" }, appOverrides: { chat: { worldBookIds: ["c"] } } };
    setConfig({ characterBindings: [kept] });
    const over = await run([json(card("甲", book("霧港", [entry("一")])))]);
    assert.equal(over.rows[0].outcome, "overwrite");
    assert.deepEqual(shape(booksOf(old.id)), [["自己的書", ["我寫的"]], ["霧港", ["一"]]]);
    const now = settings.loadBindingConfig().characterBindings[0];
    assert.equal(now.defaults.presetId, "p"); assert.equal(now.defaults.worldBookMode, undefined); assert.deepEqual(now.appOverrides, kept.appOverrides);
    const copy = await run([json(card("甲", book("霧港", [entry("一")])))], { character: "copy" });
    assert.equal(copy.asked.length, 0); assert.match(copy.rows[0].reason!, /手機上已經有一樣的，直接用那本，掛給這個角色/);
    assert.deepEqual(shape(booksOf(idOf("甲（2）"))), [["霧港", ["一"]]]); assert.equal(settings.loadWorldBooks().length, 2);
    // 略過的角色，書也不收
    await run([json(card("甲", book("別本", [entry("一")])))], { character: "skip" });
    assert.equal(settings.loadWorldBooks().length, 2);
});

test("同名的書內容不同：先問。略過不收不掛、另存兩本都在、覆蓋才換內容；誰在用也說", async () => {
    const other = person("乙"); store.saveCharacters([other]);
    const old = saveBook("霧港", ["舊的"]);
    setConfig({ characterBindings: [{ characterId: other.id, defaults: { worldBookIds: [old.id] }, appOverrides: {} }] });
    const file = (name: string, content: string) => json(card(name, book("霧港", [entry(content)])));
    const skip = await run([file("甲", "新的")], { books: [{ choice: "skip" }] });
    assert.deepEqual(skip.asked[0], { name: "霧港", note: "這本也用在：乙，那裡讀到的也會換", candidates: undefined });
    assert.equal(skip.rows[0].reason, "附的世界書「霧港」略過了，沒有掛給這個角色");
    assert.deepEqual(shape(settings.loadWorldBooks()), [["霧港", ["舊的"]]]); assert.equal(slotOf(idOf("甲")), undefined);
    const copy = await run([file("丙", "新的")], { books: [{ choice: "copy" }] });
    assert.match(copy.rows[0].reason!, /另存成「霧港（2）」，收了 1 條，掛給這個角色/);
    assert.deepEqual(shape(booksOf(idOf("丙"))), [["霧港（2）", ["新的"]]]); assert.deepEqual(shape(booksOf(other.id)), [["霧港", ["舊的"]]]);
    // 另存過的再匯入一次認得回來，不再問、不再多一本
    const again = await run([file("丙", "新的")]); assert.equal(again.asked.length, 0); assert.equal(settings.loadWorldBooks().length, 2);
    const over = await run([file("丁", "更新的")], { books: [{ choice: "overwrite" }] });
    assert.match(over.rows[0].reason!, /「霧港」（1 條）換成卡裡的內容，掛給這個角色/);
    assert.equal(booksOf(idOf("丁"))[0].id, old.id); assert.deepEqual(shape(booksOf(other.id)), [["霧港", ["更新的"]]]);
});

test("手機上同名的有兩本：要自己選換哪一本；關著的那本會提醒", async () => {
    const [one, two] = [saveBook("霧港", ["一號"]), saveBook("霧港", ["二號"])];
    settings.saveWorldBooks(settings.loadWorldBooks().map(b => b.id === two.id ? { ...b, enabled: false } : b));
    const { rows, asked } = await run([json(card("甲", book("霧港", [entry("新的")])))], { books: [{ choice: "overwrite", targetId: two.id }] });
    assert.deepEqual(asked[0].candidates!.map(c => c.id).sort(), [one.id, two.id].sort());
    const now = settings.loadWorldBooks();
    assert.equal(now.find(b => b.id === one.id)!.entries[0].content, "一號"); assert.equal(now.find(b => b.id === two.id)!.entries[0].content, "新的");
    assert.match(rows[0].reason!, /這本現在是關著的，要用得先打開/);
});

test("一次好幾張：各掛各的；同一批裡同名不同內容也會問；勾了套用到全部只問一次", async () => {
    const files = [["甲", "一"], ["乙", "二"], ["丙", "三"]].map(([name, content], i) => json(card(name, book("霧港", [entry(content)])), i));
    const { rows, asked } = await run([...files, json(card("丁", undefined), 3)], { books: [{ choice: "copy", applyAll: true }] });
    assert.equal(asked.length, 1);
    assert.deepEqual(["甲", "乙", "丙"].map(name => shape(booksOf(idOf(name)))[0]), [["霧港", ["一"]], ["霧港（2）", ["二"]], ["霧港（3）", ["三"]]]);
    assert.equal(rows[3].reason, undefined); assert.equal(slotOf(idOf("丁")), undefined);
});

test("一次三張、同名不同內容、勾套用到全部選覆蓋：不蓋掉同一批前面那位的，三位各讀到自己的，結果跟實際一致", async () => {
    saveBook("霧港", ["舊"]);
    const files = [["甲", "一"], ["乙", "二"], ["丙", "三"]].map(([name, content], i) => json(card(name, book("霧港", [entry(content)])), i));
    const { rows, asked } = await run(files, { books: [{ choice: "overwrite", applyAll: true }, { choice: "copy", applyAll: true }] });
    assert.equal(asked.length, 2, "第二張再問一次；選了另存套用到全部，第三張不再問");
    assert.match(asked[1].note!, /這本是剛才這一批收進來的/); assert.match(asked[1].note!, /甲/);
    assert.deepEqual(["甲", "乙", "丙"].map(name => shape(booksOf(idOf(name))).map(b => b[1])), [[["一"]], [["二"]], [["三"]]]);
    assert.match(rows[0].reason!, /「霧港」（1 條）換成卡裡的內容/); assert.match(rows[1].reason!, /另存成「霧港（2）」/); assert.match(rows[2].reason!, /另存成「霧港（3）」/);
});

test("同一批內容一樣的照舊共用，不多問；她再問時仍選覆蓋，就寫明前面的也換了", async () => {
    saveBook("霧港", ["舊"]);
    const files = [["甲", "一"], ["乙", "一"], ["丙", "三"]].map(([name, content], i) => json(card(name, book("霧港", [entry(content)])), i));
    const { rows, asked } = await run(files, { books: [{ choice: "overwrite", applyAll: true }, { choice: "overwrite", applyAll: true }] });
    assert.equal(asked.length, 2); assert.equal(settings.loadWorldBooks().length, 1);
    assert.match(rows[1].reason!, /已經有一樣的，直接用那本/); assert.match(rows[2].reason!, /這一批前面用這本的也一起換了/);
});

test("壞掉的書：角色照樣進來；全壞的說讀不懂，壞一半的收好的；空的、沒附的不提", async () => {
    const bad = [book("霧港", [null, 3, { content: { a: 1 } }]), book("霧港", "entries 壞了"), "整本是一串字"];
    for (const [i, value] of bad.entries()) {
        const { rows } = await run([json(card(`壞${i}`, value))]);
        assert.equal(rows[0].outcome, "success"); assert.match(rows[0].reason!, /卡裡附的世界書.*讀不懂，沒有收進來，要用得另外匯入世界書檔/);
    }
    assert.equal(settings.loadWorldBooks().length, 0);
    const half = await run([json(card("甲", book("霧港", [entry("好的"), null, { content: ["x"] }])))]);
    assert.equal(half.rows[0].reason, "卡裡附的世界書有 2 條讀不懂，沒有收進來；附的世界書「霧港」收了 1 條，掛給這個角色");
    for (const [i, none] of [undefined, null, {}, book("霧港", []), book("霧港", {})].entries()) {
        const { rows } = await run([json(card(`空${i}`, none))]); assert.equal(rows[0].reason, undefined);
    }
    for (const junk of [null, "壞掉", "null", "[1]"]) assert.deepEqual(transfer.readCardOwnBook(junk), { book: null, notes: [] });
});

test("自家的卡照舊：worldBooks 照原本的規則收，不多問", async () => {
    saveBook("甲的書", ["舊的"]);
    const own = { schema: "ai_phone_character", name: "甲", description: "圖書館員", worldBooks: [{ name: "甲的書", entries: [{ content: "條目", key: "鍵" }], bind: { defaults: true, apps: [] } }] };
    const { asked, rows } = await run([json(own)]);
    assert.equal(asked.length, 0); assert.equal(rows[0].reason, undefined);
    assert.deepEqual(shape(booksOf(idOf("甲"))), [["甲的書（2）", ["條目"]]]); assert.equal(slotOf(idOf("甲"))!.worldBookMode, undefined);
});
