// 新手會卡住的地方：帶開場白的卡收得進來、沒收進來的要說、「用在」點下去到對的地方、標出這個角色的世界書
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
import * as links from "../../lib/character-deeplink";
import type { Character } from "../../lib/character-types";
import { mountFile } from "./helpers/mount-file";

type Rec = Record<string, any>;
const person = (name: string): Character => ({ ...store.createCharacter({ name, persona: "原本的", avatar: null }), canvasX: 1, canvasY: 1 });
const config = (over: Rec) => settings.saveBindingConfig({ globalDefaults: {}, characterBindings: [], ...over } as any);

/** 真的匯入：角色、世界書、世界觀都寫進儲存 */
async function importCards(start: Character[], cards: Rec[], choice: batch.ConflictChoice = "overwrite") {
    store.saveCharacters(start);
    const got = { rows: [] as batch.BatchResultRow[] };
    const screen = mountFile("components/phone-character-app.tsx", "CharListView", {
        "@/lib/character-storage": { ...store, hasSavedBackgroundItems: () => true }, "@/lib/character-view": { orderCharacters: (list: unknown) => list }, "@/lib/character-board-view": view,
        "@/lib/character-world-storage": { DEFAULT_CHARACTER_WORLD_ID: "d" }, "@/lib/batch-import": batch, "@/lib/kv-db": { kvGet: () => null }, "@/lib/character-version-storage": versions,
        "@/components/ui/batch-import-dialogs": { useBatchImportUi: () => ({ begin() { }, setProgress() { }, setResults: (rows: batch.BatchResultRow[]) => { got.rows = rows; }, askConflict: async () => ({ choice, applyAll: true }) }) },
        "@/lib/real-world/types": realWorld, "@/lib/real-world/card": realWorldCard, "@/lib/character-worldbook-transfer": transfer, "@/lib/settings-storage": settings, "@/lib/character-card-notes": cardNotes,
    }, { window: Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 840, setTimeout, clearTimeout }) });
    const files = cards.map((card, i) => new File([JSON.stringify(card)], `${i}.json`));
    await screen.render({
        characters: start, bgItems: [], currentWorldId: "d", worldGroups: [{ id: "d", name: "預設世界", memberIds: start.map(c => c.id) }], onNotice() { },
        onUpdateChars: (next: Character[]) => store.saveCharacters(next),
    }).find(node => node.type === "input")!.props.onChange({ target: { files } });
    return { rows: got.rows, list: store.loadCharacters() };
}
const full = (name: string) => ({
    schema: "ai_phone_character", name, description: "圖書館員", first_mes: "雨停了", scenario: "舊書店",
    realWorld: { worldView: "parallel", worldNote: "抽到卡才算見面", meetMode: "no" },
    worldBooks: [{ name: `${name}的書`, entries: [{ content: "條目", key: "鍵", comment: "主題" }], bind: { defaults: true, apps: [] } }],
});

test("開場白、場景略過，世界觀和世界書照樣讀進去並綁對人：新匯入、覆蓋、另存、一次好幾張", async () => {
    config({}); settings.saveWorldBooks([]);
    const old = person("甲");
    const check = (list: Character[], id: string, name: string, row: batch.BatchResultRow, outcome: string) => {
        const char = list.find(c => c.id === id)!;
        assert.equal(row.outcome, outcome); assert.equal(row.reason, "略過了開場白和場景，沒有加進人設");
        assert.equal(char.persona, "圖書館員"); assert.doesNotMatch(JSON.stringify(char), /雨停了|舊書店/);
        const world = realWorld.worldViewValueOf(id);
        assert.deepEqual([world.worldView, world.worldNote, world.meetMode], ["parallel", "抽到卡才算見面", "no"]);
        const ids = settings.loadBindingConfig().characterBindings.find(b => b.characterId === id)?.defaults.worldBookIds ?? [];
        assert.deepEqual(ids.map(bookId => settings.loadWorldBooks().find(b => b.id === bookId)?.name), [`${name}的書`]);
    };
    const two = await importCards([old], [full("甲"), full("乙")]);
    check(two.list, old.id, "甲", two.rows[0], "overwrite");
    check(two.list, two.list.find(c => c.name === "乙")!.id, "乙", two.rows[1], "success");
    assert.equal(versions.loadCharacterVersions(old.id)[0].data.persona, "原本的", "覆蓋前照原本的規則留一份");
    const copied = await importCards(two.list, [full("甲")], "copy");
    check(copied.list, copied.list.find(c => c.name === "甲（2）")!.id, "甲", copied.rows[0], "copy");
});

test("外部卡附的世界書沒收進來：說出名字和幾條；空的、沒附的不提", () => {
    const book = (entries: unknown) => cardNotes.cardSkippedNotes(JSON.stringify({ spec: "chara_card_v2", data: { name: "甲", character_book: { name: "霧港", entries } } }));
    assert.deepEqual(book([{}, {}]), ["卡裡附的世界書「霧港」（2 條）沒有收進來，要用得另外匯入世界書檔"]);
    assert.match(book({ 0: {}, 1: {}, 2: {} })[0], /3 條/);
    for (const none of [[], null, undefined]) assert.deepEqual(book(none), []);
    for (const bad of ["壞掉", "null", "[1]", null]) assert.deepEqual(cardNotes.cardSkippedNotes(bad), []);
});

test("「用在」點下去：一處直接開，同一個人的開他的設定，好幾處先問；世界書和正則一樣", () => {
    const [a, b, gone] = [person("林澄"), person("小安"), "gone"];
    store.saveCharacters([a, b]);
    const slot = { worldBookIds: ["w"], regexIds: ["r"] };
    const at = (over: Rec) => { config(over); return [usage.worldBookPlaces("w"), usage.regexPlaces("r")]; };
    const bind = (characterId: string, defaults: Rec, appOverrides: Rec = {}) => ({ characterId, defaults, appOverrides });
    const cases: [Rec, links.BindingPlaceLink | null][] = [
        [{}, {}],
        [{ globalDefaults: slot }, { characterId: undefined, appId: undefined }],
        [{ appDefaults: { chat: slot } }, { characterId: undefined, appId: "chat" }],
        [{ characterBindings: [bind(a.id, slot)] }, { characterId: a.id, appId: undefined }],
        [{ characterBindings: [bind(a.id, {}, { chat: slot })] }, { characterId: a.id, appId: "chat" }],
        [{ characterBindings: [bind(a.id, slot, { chat: slot })] }, { characterId: a.id }],
        [{ characterBindings: [bind(a.id, slot), bind(gone, slot)] }, { characterId: a.id, appId: undefined }],
        [{ characterBindings: [bind(a.id, slot), bind(b.id, slot)] }, null],
        [{ globalDefaults: slot, characterBindings: [bind(a.id, slot)] }, null],
    ];
    for (const [over, want] of cases) for (const places of at(over)) assert.deepEqual(usage.onlyPlace(places), want, JSON.stringify(over));
    // 同名的兩位，清單上看得出是誰
    const twin = person("林澄"); store.saveCharacters([a, twin]);
    const [same] = at({ characterBindings: [bind(a.id, slot), bind(twin.id, slot)] });
    assert.deepEqual(same.map(place => place.label), [a, twin].map(c => `林澄（帳號 ${c.wechatID}）`));
});

test("「用在」那一行：帶著要開的地方換頁；好幾處時選哪個開哪個", () => {
    const saved: links.BindingPlaceLink[] = []; const pages: string[] = [];
    const window = new EventTarget(); window.addEventListener("settings-navigate", event => pages.push((event as CustomEvent).detail.page));
    const line = mountFile("components/settings/binding-usage-line.tsx", "BindingUsageLine", { "@/lib/binding-usage": usage, "@/lib/character-deeplink": { setBindingPlaceLink: (place: links.BindingPlaceLink) => saved.push(place) } }, { window });
    const places = [{ characterId: "a", label: "林澄" }, { appId: "chat", label: "所有角色的聊天" }];
    const buttons = (props: Rec) => line.render(props).filter(node => node.type === "button");
    buttons({ places: places.slice(0, 1) })[0].props.onClick();
    assert.equal(saved[0].characterId, "a"); assert.deepEqual(pages, ["binding"]);
    buttons({ places })[0].props.onClick(); assert.equal(pages.length, 1, "好幾處：先問，還沒換頁");
    const shown = buttons({ places }); assert.equal(shown.length, 3); shown[2].props.onClick();
    assert.equal(saved[1].appId, "chat"); assert.equal(pages.length, 2); assert.equal(buttons({ places }).length, 1);
});

test("從角色檔案進世界書：標出他的；自己沒有就標全域那幾本；角色不在了不標", () => {
    const [a, b] = [person("林澄"), person("小安")]; store.saveCharacters([a, b]);
    config({ globalDefaults: { worldBookIds: ["g"] }, characterBindings: [{ characterId: a.id, defaults: { worldBookIds: ["x", "刪掉的"] }, appOverrides: { chat: { worldBookIds: ["y"] } } }] });
    const books = new Set(["g", "x", "y", "z"]);
    const own = usage.characterBookMarks(a.id, books)!;
    assert.deepEqual([...own.marks], [["x", "使用中"], ["y", "使用中"]]); assert.match(own.note, /^林澄有 2 本，標著「使用中」/);
    const shared = usage.characterBookMarks(b.id, books)!;
    assert.deepEqual([...shared.marks], [["g", "全域預設"]]); assert.match(shared.note, /沒有自己的世界書/);
    config({}); const none = usage.characterBookMarks(b.id, books)!;
    assert.equal(none.marks.size, 0); assert.match(none.note, /還沒有世界書/);
    assert.equal(usage.characterBookMarks("gone", books), null);
});

test("同名視窗三個選項各有一句，角色和世界書各說各的；切換版本說清楚世界觀不會跟著換", () => {
    const dialogs = mountFile("components/ui/batch-import-dialogs.tsx", "useBatchImportUi");
    const hints = { skip: "甲句", copy: "乙句", overwrite: "丙句" };
    const hook = dialogs.out.useBatchImportUi; let ui: Rec = {};
    dialogs.out.useBatchImportUi = () => { ui = hook("角色", hints); return ui.dialogs; };
    dialogs.render(); void ui.askConflict({ fileName: "a.json", itemName: "甲" });
    const lines = dialogs.render().filter(node => node.type === "li").map(node => [node.props.children].flat().map((part: any) => part.props.children).join("："));
    assert.deepEqual(lines, ["略過：甲句", "另存一份：乙句", "覆蓋：丙句"]);
    for (const [file, said] of [["components/phone-character-app.tsx", /舊的留在歷史版本/], ["components/settings/worldbook-manager.tsx", /舊內容不會留/]] as const) {
        const text = readFileSync(file, "utf8"); assert.match(text, said); for (const key of Object.keys(hints)) assert.match(text, new RegExp(`${key}: "`));
    }
    assert.match(readFileSync("components/phone-character-app.tsx", "utf8"), /世界觀和能不能見面不在版本裡/);
});

test("條目：展開後第一格是條目名稱，只有一格；世界書、正則、預設展開時都有刪除，走原本的確認", () => {
    const read = (name: string) => readFileSync(`components/settings/${name}-manager.tsx`, "utf8");
    const books = read("worldbook"), opened = books.slice(books.indexOf("{/* Expanded Edit */}"));
    assert.ok(opened.indexOf("條目名稱") < opened.indexOf("觸發關鍵字")); assert.doesNotMatch(books, />備註</);
    assert.equal(books.match(/comment: e\.target\.value/g)?.length, 1);
    for (const [name, open, text] of [["worldbook", "setConfirmDeleteTarget", "刪除條目"], ["regex", "setConfirmDeleteTarget", "刪除規則"], ["preset", "setConfirmDeleteEntry", "刪除條目"]] as const)
        assert.match(read(name), new RegExp(`settings-pill is-danger self-start" onClick=\\{\\(\\) => ${open}\\([\\s\\S]{0,260}${text}`), name);
});
