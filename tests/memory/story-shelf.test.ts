// 劇情書架的清單、設定的五個內頁、故事檔案的三個分頁：每個設定都還找得到，入口到對的頁。
import * as promptTags from "../../lib/prompt-tags";
import * as brandLines from "../../lib/preset-brand-lines";
import { newChar } from "./helpers/memory-kit";
import { mountFile } from "./helpers/mount-file";
import test from "node:test";
import assert from "node:assert/strict";
import * as file from "../../lib/story-file";
import * as scripts from "../../lib/story-scripts";
import * as shelf from "../../lib/story-shelf";
import * as story from "../../lib/story-storage";
import { userPronouns } from "../../lib/user-pronouns";
import * as world from "../../lib/story-world";

newChar();
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const session = (id: string, over: object = {}) => ({ id, characterId: "a", branchId: "main", updatedAt: "2026-01-09", ...over }) as Any;
const who = (id: string, name = id) => ({ id, name });

test("書架：只打開過沒寫的不算一本；照最近寫的排；停在上次那一章；隱藏、刪掉的不列；多人組一定列", () => {
    const list: Record<string, Any[]> = {
        "single:a": [session("a1", { lastMessageId: "m", lastMessageAt: "2026-01-02" }), session("a2", { branchId: "b", branchName: "雨夜", lastMessageAt: "2026-01-05" })],
        "single:b": [session("b1")], "single:c": [session("c1", { lastMessageId: "m", lastMessageAt: "2026-01-07", storyAvatar: "圖" })], "single:d": [session("d1", { autoStartPrompt: "來接我" })], "group:g": [session("g1")],
    };
    const casts = shelf.storyCasts([who("a", "周遠"), who("b"), who("c"), who("d")], [who("a"), who("b"), who("c"), who("d"), who("藏")], [{ id: "g", name: "小隊", characterIds: ["不在了", "b"] }, { id: "空", name: "空", characterIds: ["不在了"] }] as Any);
    assert.deepEqual(casts.map(c => [c.name, c.characterId]).slice(-1), [["小隊", "b"]]);
    const books = shelf.storyShelfBooks(casts, cast => list[shelf.storyCastKey(cast)] ?? [], { "single:a": "a2", "single:c": "刪掉的那章" });
    assert.deepEqual(books.map(b => [b.key, b.current.id, b.chapter]), [["single:c", "c1", 1], ["single:a", "a2", 2], ["single:d", "d1", 1], ["group:g", "g1", 1]]);
    assert.equal(books[0].cover, "圖");
});

test("第幾章：還沒寫的主線不算，第一個故事就是第一章；主線寫過、只有主線、分線刪掉以後都對；標題、書架、目錄同一份", () => {
    const main = session("m"), wrote = session("m", { lastMessageId: "x", lastMessageAt: "2026-01-01" }), one = session("s1", { branchId: "script_1", branchName: "雨夜" }), two = session("s2", { branchId: "b", branchName: "晴天" });
    const say = (list: Any[]) => [shelf.storyChapters(list).length, ...list.map(item => shelf.storyChapterOf(list, item.id))];
    assert.deepEqual([say([main]), say([wrote]), say([main, one]), say([main, one, two]), say([wrote, one, two]), say([main, two]), say([one])], [[1, 1], [1, 1], [1, 0, 1], [2, 0, 1, 2], [3, 1, 2, 3], [1, 0, 1], [1, 1]]);
    const cast = shelf.storyCasts([who("a", "周遠")], [who("a")], [])[0], book = (page: string) => shelf.storyShelfBooks([cast], () => [main, one], { [shelf.storyCastKey(cast)]: page })[0];
    assert.deepEqual([book("s1").chapter, book("s1").sessions.length, book("m").chapter], [1, 1, 0]);
    const catalog = (list: Any[]) => { const page = mountFile("components/story/story-pagination-manager.tsx", "StoryPaginationManager", { "@/lib/story-storage": story, "@/lib/story-file": file, "@/lib/story-shelf": shelf }); return (page.render({ characters: [who("a", "周遠")], groups: [], sessions: list, activeCharacterId: "a", activeGroupId: "", activeSessionId: "s1", userName: "小晴" }) as Any[]); };
    const text = (node: Any): string => [node?.props?.children].flat(4).filter(x => typeof x === "string" || typeof x === "number").join("");
    for (const [list, total, numbers] of [[[main, one, two], "共 2 章", ["", "第 1 章", "第 2 章"]], [[wrote, one], "共 2 章", ["第 1 章", "第 2 章"]]] as [Any[], string, string[]][]) {
        const nodes = catalog(list); assert.ok(nodes.some(n => n.type === "p" && text(n) === total), total);
        assert.deepEqual(nodes.filter(n => n.props.className === "story-directory-number").map(text), numbers);
    }
});

test("上次寫到哪一句：最後一段的結尾；思考、標籤、失敗訊息不算；太長收短，不切壞表情", () => {
    const line = (...rows: [string, string][]) => shelf.storyLastLine(rows.map(([role, rawContent]) => ({ role, rawContent })) as Any);
    assert.equal(line(["assistant", "<think>構思。</think><content>他走過橋，風很大。「等我。」</content><story_status>心情</story_status>"], ["system", "連線失敗"]), "他走過橋，風很大。「等我。」");
    assert.equal(line(["assistant", "很久以前的事。他把外套脫下來，搭在她肩上。"]), "他把外套脫下來，搭在她肩上。");
    const long = line(["assistant", "🌙".repeat(80)]) as Any; assert.ok(long.isWellFormed() && Array.from(long).length <= 61 && long.endsWith("…"));
    assert.equal(line(["system", "失敗"]), "");
});

// ── 劇情設定 ──
function settings(view?: string, over: Any = {}) {
    const box: Any = { ui: {}, settings: {}, tags: [], css: 0, redo: 0, spoil: [], repo: 0, closed: 0 };
    const page = mountFile("components/story/story-settings-page.tsx", "StorySettingsPage", { "@/lib/story-storage": story, "@/lib/user-pronouns": { userPronouns }, "@/lib/prompt-tags": promptTags, "@/lib/preset-brand-lines": brandLines, "@/components/ui/char-limit-input": { CharLimitInput: "limit" }, "@/components/story/story-pagination-manager": { StoryPaginationManager: "catalog" }, "@heroicons/react/24/outline": new Proxy({}, { get: (_, k) => k }), "lucide-react": new Proxy({}, { get: (_, k) => k }) }, { window: {}, document: { querySelector: () => null } });
    const flat = (node: Any): Any[] => Array.isArray(node) ? node.flatMap(flat) : node && typeof node === "object" && "props" in node ? typeof node.type === "function" ? (/^(SettingCard|ToggleRow)$/.test(node.type.name) ? flat(node.type(node.props)) : [node]) : [node, ...flat(node.props.children)] : [];
    const draw = () => (page.render({ view, characters: [], groups: [], ownerSessions: [], activeSessionId: "s", activeCharacterId: "a", activeGroupId: "", userName: "小雨", userGender: over.userGender, uiPrefs: { quickInputEnabled: true, autoReadingEnabled: true, ...over.uiPrefs }, hideSpoilers: false, settings: over.settings ?? {}, schemeRepo: story.loadStorySchemeRepository(), boundPreset: { name: "我的預設", prompts: over.prompts ?? [{ identifier: "p", name: "條目甲", content: "內容", enabled: true }] }, foldTags: "think", contextExcludedTags: "x",
        onClose: () => { box.closed++; }, onUiPrefsChange: (v: Any) => { box.ui = v; }, onSettingsChange: (v: Any) => { box.settings = v; }, onHideSpoilersChange: (v: Any) => box.spoil.push(v), onTagsChange: (...v: Any[]) => { box.tags = v; }, onOpenCss: () => { box.css++; }, onRebuildCache: () => { box.redo++; }, onSchemeRepoChange: () => { box.repo++; } }) as Any[]).slice(0, 1).flatMap(flat);
    const words = (node: Any): string => Array.isArray(node) ? node.map(words).join("") : node == null || typeof node === "boolean" ? "" : typeof node === "object" ? words(node.props?.children) : String(node);
    return { box, draw, words, title: () => words(draw().find(n => n.type === "strong")), text: () => draw().flatMap(n => [n.props.children].flat(3).filter(x => typeof x === "string" || typeof x === "number").concat(n.type === "catalog" ? [] : n.props.label ?? "", "\n")).join(""),
        go: (name: string) => draw().find(n => n.type === "button" && words(n).startsWith(name))!.props.onClick(), back: () => draw().find(n => n.type === "button" && n.props["aria-label"]?.startsWith("返回"))!.props.onClick() };
}
const PLACES: [string, string[]][] = [
    ["寫法", ["預設名稱", "額外要求", "最少字數", "最多字數", "寫「TA」", "顯示會劇透的內容"]],
    ["閱讀和語音", ["上傳字型檔案", "字型網址", "背景桌布", "自動閱讀", "閱讀速度", "朗讀"]],
    ["輸入和小手機", ["快捷輸入", "輸入方案", "插入後游標位置", "小手機", "聊天接進劇情"]],
    ["狀態列和小劇場", ["狀態列", "小劇場"]],
    ["進階", ["頁面樣式", "重新整理劇情顯示", "專屬條目", "我的預設", "條目甲", "收起來的標籤", "不送給他看的標籤"]],
];

test("設定・進階：只列劇情會送的條目、用現在的名字、不露內容；存著的選擇不動", () => {
    const one = (identifier: string, name: string, over: Any = {}) => ({ identifier, name, content: `<${identifier}> 原始碼`, enabled: true, ...over });
    const prompts = [one("c", "▸ 微信體沉浸指令", { tags: ["chat", "text"] }), one("v", "漫卷格式", { tags: ["vn"] }), one("s", "劇情格式", { tags: ["story"] }), one("old", "舊標籤", { featureTag: "chat" }), one("all", "沒標籤"), one("wx", "▸ 微信體沉浸指令")];
    const open = (saved?: string[]) => { const page = settings("advanced", { prompts, settings: saved ? { enabledPresetPromptIds: saved } : {} }); return { page, rows: () => [page.draw().find(n => n.props.className === "story-preset-prompt-list").props.children].flat(2) }; };
    const { page, rows } = open(); assert.deepEqual(rows().map(page.words), ["劇情格式", "沒標籤", "▸ LINE 聊天沉浸指令"]); assert.ok(!page.text().includes("原始碼"));
    const tick = (at: Any, checked: boolean) => at.page.draw().filter((n: Any) => n.type === "input" && n.props.type === "checkbox" && !n.props.value)[0].props.onChange({ target: { checked } });
    tick({ page }, false); assert.deepEqual(page.box.settings.enabledPresetPromptIds, ["c", "v", "old", "all", "wx"], "沒列出來的照原本留著");
    const saved = open(["c", "all"]); tick(saved, true); assert.deepEqual(saved.page.box.settings.enabledPresetPromptIds, ["c", "all", "s"]);
});

test("設定：第一頁五列；原本每一項都在對的內頁，只出現一次；返回先回第一頁再回劇情", () => {
    for (const [name, items] of PLACES) {
        const page = settings(); assert.equal(page.title(), "劇情設定"); assert.equal(page.draw().filter(n => n.props.className?.includes("story-settings-entry")).length, 5);
        page.go(name); assert.equal(page.title(), name); const text = page.text();
        for (const item of items) assert.ok(text.includes(item), `${name} 少了 ${item}`);
        for (const [other, theirs] of PLACES) if (other !== name) for (const item of theirs.filter(x => x.length > 3 && !text.includes(name + x))) if (!items.some(x => x.includes(item))) assert.ok(!text.includes(item), `${name} 多了 ${item}`);
        page.back(); assert.equal(page.title(), "劇情設定"); page.back(); assert.equal(page.box.closed, 1);
    }
    const css = settings("advanced"); assert.equal(css.title(), "進階"); css.go("頁面樣式"); css.go("重新整理劇情顯示"); assert.deepEqual([css.box.css, css.box.redo], [1, 1]);
    assert.doesNotMatch(PLACES.map(([name]) => { const p = settings(); p.go(name); return p.text(); }).join(""), /公用倉庫|跨域|像素|上下文|注入/);
});

test("設定：使用者人稱照人設的性別寫；沒寫性別只說寫名字", () => {
    const options = (userGender?: string) => settings("writing", { userGender }).draw().filter(n => n.type === "option").map(n => String(n.props.children?.join?.("") ?? n.props.children));
    assert.ok(options("女").includes("寫名字和「她」") && options("女").includes("寫「妳」")); assert.ok(options().includes("寫名字") && options().includes("寫「你」"));
});

test("設定：存的還是原本那些欄位", () => {
    const write = settings("writing"), limit = write.draw().find(n => n.type === "limit")!; limit.props.onCommit(300); assert.equal(write.box.settings.minChars, 300);
    write.draw().filter(n => n.type === "input" && n.props.type === "checkbox").at(-1)!.props.onChange({ target: { checked: false } }); assert.deepEqual(write.box.spoil, [true]);
    const read = settings("reading"), checks = read.draw().filter(n => n.type === "input" && n.props.type === "checkbox");
    checks[0].props.onChange({ target: { checked: false } }); assert.equal(read.box.ui.autoReadingEnabled, false); checks[1].props.onChange({ target: { checked: true } }); assert.equal(read.box.ui.voiceEnabled, true);
    const phone = settings("input").draw().filter(n => n.type === "input" && n.props.type === "checkbox"); assert.equal(phone.length, 3);
});

// ── 故事檔案 ──
test("故事檔案：三個分頁；關掉劇透時沒有他以為的，停在那頁會回到記下的事；還沒解開的事只在記下的事", () => {
    const item = (kind: string, text: string) => ({ t: "add", id: text, kind, text });
    const messages = [{ id: "m", role: "assistant", rawContent: "", fileOps: [item("belief", "他以為她走了"), item("open", "鑰匙在哪"), item("person", "周遠")] }];
    let sheet: Any = { kind: "file" }, hide = false;
    const page = mountFile("components/story/story-script-pages.tsx", "StoryScriptPages", { "@/lib/story-file": file, "@/lib/story-scripts": scripts, "@/lib/story-world": world });
    const all = (node: Any): Any[] => Array.isArray(node) ? node.flatMap(all) : node && typeof node === "object" && "props" in node ? [node, ...all(node.props.children)] : [];
    const draw = () => page.render({ sheet, onSheet: (next: Any) => { sheet = next; }, session: { id: "s" }, messages, theme: "paper", showArt: true, hideSpoilers: hide }) as Any[];
    const tabs = () => draw().filter(n => n.type === "button" && n.props["aria-pressed"] !== undefined).map(n => n.props), shown = () => draw().find(n => typeof n.type === "function" && /Page$/.test((n.type as Any).name))!;
    assert.deepEqual(tabs().map(t => t.children), ["記下的事", "他以為的", "世界狀態"]); assert.equal((shown().type as Any).name, "FilePage");
    tabs()[1].onClick(); assert.equal((shown().type as Any).name, "BeliefPage"); const words = JSON.stringify(all((shown().type as Any)(shown().props)).map(n => n.props.children)); assert.match(words, /他以為她走了/); assert.doesNotMatch(words, /鑰匙在哪/);
    hide = true; assert.deepEqual(tabs().map(t => t.children), ["記下的事", "世界狀態"]); assert.equal((shown().type as Any).name, "FilePage"); assert.equal(shown().props.hideSpoilers, true);
});
