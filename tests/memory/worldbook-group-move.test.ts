// 世界書一次移到分組：多選移動、當場開新分組、移回未分組、在分組裡直接加書。只改分組，其他一個字都不動
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as storage from "../../lib/settings-storage";
import * as groupsLib from "../../lib/worldbook-groups";
import { applySortOrder } from "../../components/ui/sort-sheet";
import * as batch from "../../lib/batch-import";
import * as docx from "../../lib/worldbook-docx";
import { mountFile } from "./helpers/mount-file";

type Any = any;
const OLD = 1000;
const book = (id: string, over: Any = {}) => ({ ...storage.createWorldBook(id), id, name: `書${id}`, description: "說明", updatedAt: OLD, entries: [{ uid: `${id}1`, key: "燈塔", content: "內容", comment: "條目", disable: true }], ...over });
const group = (id: string, enabled = true) => ({ id, name: `組${id}`, enabled, createdAt: 1 });
const words = (n: Any): string => typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(words).join("") : n?.props ? words(n.props.children) : "";

function screen(books: Any[], groups: Any[]) {
    storage.saveWorldBooks(books); groupsLib.saveWorldBookGroups(groups);
    const binding = storage.loadBindingConfig();
    storage.saveBindingConfig({ ...binding, globalDefaults: { ...binding.globalDefaults, worldBookIds: books.map(b => b.id) } } as never);
    const notices: string[] = [];
    const win = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
    win.addEventListener("global-notice", e => notices.push((e as CustomEvent).detail));
    let corner: Any = null;
    const page = mountFile("components/settings/worldbook-manager.tsx", "WorldBookManager", {
        "@/lib/settings-storage": storage, "@/lib/worldbook-groups": groupsLib, "@/lib/batch-import": batch, "@/lib/worldbook-docx": docx,
        "@/lib/worldbook-delete-backup": { purgeWorldBookDeletes: () => [], loadWorldBookDeleteRecords: () => [] },
        "@/lib/binding-usage": { worldBookPlaces: () => [] },
        "@/components/ui/batch-import-dialogs": { useBatchImportUi: () => ({ dialogs: null, begin() { }, setProgress() { }, setResults() { }, askConflict: async () => ({ choice: "overwrite", applyAll: true }) }) }, "@/components/ui/swipe-actions": { useSwipeActions: () => ({}), SwipeActionRow: "row" },
        "@/components/ui/modal": { BottomSheet: "sheet", ConfirmDialog: "dialog", TextExpandModal: "expand" },
        "../phone-settings-app": { SettingsContext: { val: { setSubpageTitle() { }, setOverrideBack() { }, setSubpageRightAction(_: string, node: Any) { corner = node; } } } },
        "@/components/ui/sort-sheet": { SortSheet: "sort", applySortOrder },
        "lucide-react": new Proxy({}, { get: (_, key) => String(key) }),
    }, { window: win });
    const draw = () => page.render({ isActive: true });
    draw(); draw();
    const find = (label: string) => draw().find(n => n.type === "button" && (n.props["aria-label"] === label || words(n).trim().startsWith(label)));
    // 選單開著時按選單裡的，不是後面清單的
    const top = (label: string) => { const open = draw().find(n => n.type === "sheet"); const inside = (n: Any): Any[] => Array.isArray(n) ? n.flatMap(inside) : n?.props ? [n, ...inside(n.props.children)] : []; return inside(open).find(n => n.type === "button" && words(n).trim().startsWith(label)) ?? find(label); };
    return {
        draw, notices, find: top,
        /** 右上角：多選、選單裡的 */
        corner: () => { draw(); return corner?.props; }, change: (files: Any[]) => draw().find(n => n.type === "input" && n.props.multiple)!.props.onChange({ target: { files } }),
        press: (label: string) => { draw(); if (label === "多選") { assert.ok(corner, "沒有「多選」"); corner.props.quick.onSelect(); return; } const b = top(label); assert.ok(b, `沒有「${label}」`); assert.ok(!b.props.disabled, `「${label}」按不了`); b.props.onClick({}); },
        pick: (...ids: string[]) => ids.forEach(id => draw().find(n => n.props["data-wb-book"] === id)!.props.onClick()),
        sheet: () => draw().find(n => n.type === "sheet"),
    };
}
const where = () => Object.fromEntries(storage.loadWorldBooks().map(b => [b.id, b.groupId]));

test("多選移到分組：一次移過去，沒勾的不動，內容、開關、綁定都不變", () => {
    const books = [book("a", { enabled: false }), book("b", { groupId: "2" }), book("c")];
    const s = screen(books, [group("1"), group("2")]);
    const bindings = JSON.stringify(storage.loadBindingConfig());
    s.press("多選"); assert.ok(s.find("移到分組")!.props.disabled, "一本都沒勾時不能按");
    s.pick("a", "b"); s.press("移到分組"); s.press("組1");
    assert.deepEqual(where(), { a: "1", b: "1", c: undefined });
    const plain = ({ groupId: _g, updatedAt: _u, ...rest }: Any) => rest;
    assert.deepEqual(storage.loadWorldBooks().map(plain), JSON.parse(JSON.stringify(books.map(plain))));
    assert.equal(storage.loadWorldBooks()[2].updatedAt, OLD);
    assert.equal(JSON.stringify(storage.loadBindingConfig()), bindings);
    assert.deepEqual(s.notices, ["2 本已移到「組1」"]);
    assert.equal(s.sheet(), undefined); assert.ok(s.corner()?.quick, "移完回到平常的清單");
});

test("多選當場開新分組；取消不會多一組，勾的也還在", () => {
    const s = screen([book("a"), book("b")], []);
    s.press("多選"); s.pick("a", "b"); s.press("移到分組"); s.press("新增分組");
    s.sheet()!.props.onClose();
    assert.equal(groupsLib.loadWorldBookGroups().length, 0); assert.match(words(s.draw().find(n => n.props.role === "toolbar")), /已選 2 本/);
    s.press("移到分組"); s.press("新增分組");
    s.draw().find(n => n.type === "input" && n.props["aria-label"] === "分組名稱")!.props.onChange({ target: { value: "港邊" } });
    s.press("儲存");
    const [made] = groupsLib.loadWorldBookGroups(); assert.equal(made.name, "港邊");
    assert.deepEqual(where(), { a: made.id, b: made.id });
});

test("多選移回未分組；分組已被刪掉的書本來就算未分組，不改它", () => {
    const s = screen([book("a", { groupId: "1" }), book("b", { groupId: "沒了" })], [group("1")]);
    s.press("多選"); s.pick("a", "b"); s.press("移到分組"); s.press("未分組");
    assert.equal(where().a, undefined); assert.equal(storage.loadWorldBooks()[1].updatedAt, OLD);
    assert.deepEqual(s.notices, ["2 本已移到未分組"]);
});

test("移進整組已關的：按之前看得到會停用，移完真的不送", () => {
    const s = screen([book("a"), book("b")], [group("1", false)]);
    s.press("多選"); s.pick("a"); s.press("移到分組");
    assert.match(words(s.find("組1")), /整組已關，移入會停用/);
    s.press("組1");
    assert.deepEqual(s.notices, ["1 本已移到「組1」，這組已關，先不會用到"]);
    assert.deepEqual(groupsLib.filterActiveWorldBooks(storage.loadWorldBooks()).map(b => b.id), ["b"]);
    assert.equal(storage.loadWorldBooks()[0].enabled, undefined, "書自己的開關不動");
    s.press("組1 的選單"); s.press("加入已經有的世界書"); assert.match(words(s.sheet()), /這組已關，加進來的書會跟著停用/);
});

test("分組裡「加入世界書」：只列不在這組的，寫出目前在哪組，勾好一次加", () => {
    const s = screen([book("a", { groupId: "1" }), book("b", { groupId: "2" }), book("c")], [group("1"), group("2")]);
    s.press("組1 的選單"); s.press("加入已經有的世界書");
    const text = words(s.sheet()); assert.doesNotMatch(text, /書a/); assert.match(text, /書b組2/); assert.match(text, /書c未分組/);
    assert.ok(s.find("先勾要加入的書")!.props.disabled);
    s.press("書b"); s.press("書c"); s.press("書b"); s.press("書b"); s.press("加入 2 本");
    assert.deepEqual(where(), { a: "1", b: "1", c: "1" });
    s.press("組1 的選單"); assert.equal(s.find("加入已經有的世界書"), undefined, "全部都在這組了，不用再加"); s.sheet()!.props.onClose();
    s.press("組2 的選單"); assert.ok(s.find("加入已經有的世界書"), "空的分組也能直接加");
});

test("內頁一本一本選分組照舊", () => {
    const s = screen([book("a"), book("b")], [group("1")]);
    s.pick("a"); const select = () => s.draw().find(n => n.props.id === "wb-group-select")!;
    select().props.onChange({ target: { value: "1" } }); assert.equal(where().a, "1");
    select().props.onChange({ target: { value: "" } }); assert.equal(where().a, undefined);
    select().props.onChange({ target: { value: "__new__" } });
    s.draw().find(n => n.type === "input" && n.props["aria-label"] === "分組名稱")!.props.onChange({ target: { value: "新的" } }); s.press("儲存");
    assert.equal(where().a, groupsLib.loadWorldBookGroups()[1].id); assert.equal(where().b, undefined); assert.ok(select(), "還在這本書裡");
});

test("分組收起來：裡面的書不列，重進還是收著；書、開關、送不送都不變", () => {
    const s = screen([book("a", { groupId: "1" }), book("b")], [group("1")]);
    const shown = () => s.draw().filter(n => n.props?.["data-wb-book"]).map(n => n.props["data-wb-book"]);
    assert.deepEqual(shown(), ["a", "b"]); s.press("收起分組 組1"); assert.deepEqual(shown(), ["b"]);
    s.press("收起未分組"); assert.deepEqual(shown(), []); assert.equal(groupsLib.isUngroupedClosed(), true);
    assert.equal(groupsLib.sanitizeWorldBookGroups(JSON.parse(JSON.stringify(groupsLib.loadWorldBookGroups())))[0].collapsed, true);
    assert.deepEqual(groupsLib.filterActiveWorldBooks(storage.loadWorldBooks()).map(b => b.id), ["a", "b"]);
    s.press("多選 組1"); assert.deepEqual(shown(), ["a"], "按那組的多選會先打開"); s.pick("a"); assert.match(words(s.draw().find(n => n.props.role === "toolbar")), /已選 1 本/);
    groupsLib.setUngroupedClosed(false);
});

test("從分組匯入：新的直接在那組，同名覆蓋也進那組；右上角匯入照舊放未分組", async () => {
    const s = screen([book("a", { groupId: "1" }), book("b")], [group("1"), group("2")]);
    const file = (name: string) => ({ name: `${name}.json`, text: async () => JSON.stringify(book("x", { id: `new-${name}`, name })) });
    const by = (name: string) => storage.loadWorldBooks().find(b => b.name === name)!;
    s.press("組2 的選單"); s.press("匯入世界書到這組"); await s.change([file("新書"), file("書b")]);
    assert.equal(by("新書").groupId, "2"); assert.equal(by("書b").groupId, "2"); assert.equal(by("書b").id, "b", "綁給誰不斷"); assert.equal(by("書a").groupId, "1");
    s.corner().items.find((item: Any) => item.label === "匯入世界書").onSelect(); await s.change([file("另一本")]); assert.equal(by("另一本").groupId, undefined);
});

test("調整順序：分組、某一組的書各排各的，內容和別組不動", () => {
    const s = screen([book("a", { groupId: "1" }), book("b", { groupId: "2" }), book("c", { groupId: "1" })], [group("1"), group("2")]);
    const sort = () => s.draw().find(n => n.type === "sort")!.props;
    s.corner().items.find((item: Any) => item.label === "調整分組順序").onSelect(); sort().onSort(["2", "1"]);
    assert.deepEqual(groupsLib.loadWorldBookGroups().map(g => g.id), ["2", "1"]); sort().onClose();
    s.press("組1 的選單"); s.press("調整這組的順序"); assert.deepEqual(sort().items.map((i: Any) => i.id), ["a", "c"]); sort().onSort(["c", "a"]);
    assert.deepEqual(storage.loadWorldBooks().map(b => b.id), ["c", "b", "a"]); assert.ok(storage.loadWorldBooks().every(b => b.updatedAt === OLD));
    const all = [{ id: "a" }, { id: "x" }, { id: "b" }]; assert.deepEqual(applySortOrder(all, ["b", "沒了", "a"]).map(i => i.id), ["b", "x", "a"]);
});
