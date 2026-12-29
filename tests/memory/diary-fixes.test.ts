// 手記查錯 DI01～DI52：字不會少、存檔不會被蓋掉、刪掉的不再送出、晚到的不蓋掉後選的。
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { setClock } from "./helpers/clock";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { kvGet, kvSet } from "../../lib/kv-db";
import * as store from "../../lib/diary-entry-storage";
import * as utils from "../../lib/diary-entry-utils";
import * as plan from "../../lib/diary-entry-timer-plan";
import * as photo from "../../lib/diary-photo";
import { generateDiaryEntryForCharacter } from "../../lib/diary-entry-engine";
import { DIARY_ENTRIES_UPDATED_EVENT, DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT } from "../../lib/diary-entry-timer-service";
import { UNREADABLE_SAVES_KEY } from "../../lib/keep-unreadable";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import type { DiaryEntry } from "../../lib/diary-entry-types";
import { mountFile } from "./helpers/mount-file";

const KEY = "ai_phone_diary_entries_v1", OLD = "ai_phone_diary_entries_old_", TIMER = "ai_phone_diary_entry_timer_settings_v1";
const AT = "2024-02-29T20:00:00+08:00";
let a = "";
(globalThis as { FileReader?: unknown }).FileReader ??= class {
  onload?: (event: { target: { result: string } }) => void; result = "";
  readAsDataURL(blob: Blob) { void blob.arrayBuffer().then(data => { this.result = `data:${blob.type};base64,${Buffer.from(data).toString("base64")}`; this.onload?.({ target: { result: this.result } }); }); }
};
const make = (over: Partial<DiaryEntry> = {}) => ({ id: "id", characterId: a, characterName: "阿澈", title: "日常", dateLabel: "", mood: "", weather: "", tags: [], body: "摘草莓", blocks: [], trigger: "manual", createdAt: "2024-02-28T10:00:00.000Z", updatedAt: "", ...over }) as DiaryEntry;
const parse = (value: object, cut = false) => utils.parseDiaryEntryContent(JSON.stringify(value), cut);
const shown = (entry: { body: string; blocks: DiaryEntry["blocks"] }) => utils.readableDiaryBlocks(entry).map(block => "text" in block ? block.text : block.type).join("|");
const rows = () => store.loadDiaryEntries();
beforeEach(() => { setClock(Date.parse(AT)); ({ id: a } = newChar()); for (let n = 1; n < 6; n += 1) kvSet(`${OLD}000${n}`, "[]"); kvSet(KEY, "[]"); kvSet(UNREADABLE_SAVES_KEY, "{}"); kvSet(TIMER, "{}"); });

test("正文一個字不少：長的留全文、分段少一句就看正文、第十一行也在", () => {
  assert.ok(utils.parseDiaryEntryContent(`${"甲".repeat(3000)}結尾`).body.endsWith("結尾")); assert.ok(parse({ body: `${"甲".repeat(6000)}結尾` }).body.endsWith("結尾"));
  store.saveDiaryEntries([make({ body: `${"甲".repeat(6000)}結尾` })]); assert.ok(rows()[0].body.endsWith("結尾"));
  assert.equal(shown(parse({ body: "收到邀請，但最後我沒去。", blocks: ["收到邀請"] })), "收到邀請，但最後我沒去。");
  assert.match(shown(parse({ body: `${"甲\n".repeat(10)}結尾` })), /結尾$/);
  assert.match(shown(parse({ body: `${"甲".repeat(80)}結尾`, blocks: [{ type: "image", description: "景色".repeat(60) }] })), /結尾\|image/);
  // 平常的樣子不變：分段跟正文一樣多、寫法有點不同、只有畫面
  const same = parse({ body: "早上下雨。下午放晴。", blocks: ["早上下雨。", { type: "quote", text: "下午放晴。" }] }); assert.deepEqual(utils.readableDiaryBlocks(same), same.blocks);
  const styled = parse({ body: "今天去買菜，心情不錯", blocks: ["去買菜了", { type: "todo", items: ["買蔥"] }] }); assert.deepEqual(utils.readableDiaryBlocks(styled), styled.blocks);
  const picture = parse({ blocks: [{ type: "image", description: "窗邊的貓" }] }); assert.deepEqual(utils.readableDiaryBlocks(picture), picture.blocks);
});

test("沒寫完的標示：正文收好了就不標，真的斷在正文才標", () => {
  for (const text of ['{"body":"完稿","blocks":[{"text":"開', '{"text":"這篇寫完了"}']) assert.equal(utils.parseDiaryEntryContent(text, true).cut, undefined, text);
  assert.equal(utils.parseDiaryEntryContent('{"title":"雨","body":"今天下').cut, true); assert.equal(utils.parseDiaryEntryContent("今天下雨", true).cut, true);
});

test("壞掉的欄位：物件不當正文、空換行不存、false 不打勾、只有改後的字不劃掉、不留半個表情", () => {
  for (const body of [{}, "\\n", " "]) assert.throws(() => parse({ body }), /沒寫完整/);
  assert.equal(parse({ body: ["第一段", "第二段"] }).body, "第一段\n第二段");
  const done = [false, "false", true, "true", undefined].map(value => (parse({ blocks: [{ type: "todo", items: [{ text: "泡茶", done: value }] }] }).blocks[0] as { items: { done: boolean }[] }).items[0].done);
  assert.deepEqual(done, [false, false, true, true, false]);
  assert.deepEqual(parse({ blocks: [{ type: "correction", replacement: "我去" }] }).blocks, [{ type: "paragraph", text: "我去" }]);
  assert.deepEqual(parse({ blocks: [{ type: "correction", text: "不去", replacement: "我去" }] }).blocks, [{ type: "correction", text: "不去", replacement: "我去" }]);
  const emoji = [parse({ body: "x", tags: [`${"a".repeat(15)}🍎`] }).tags[0], utils.formatDiaryEntryContext([make({ body: `${"a".repeat(519)}🥹` })]), photo.buildDiaryPhotoPrompt(make({ body: `${"字".repeat(299)}🍋` }))];
  for (const text of emoji) assert.ok((text as string & { isWellFormed(): boolean }).isWellFormed());
  const order = utils.formatDiaryEntryContext([make({ title: "先", createdAt: "2025-01-01T00:01:00+08:00" }), make({ title: "後", createdAt: "2024-12-31T23:30:00Z" })]); assert.match(order.split("#2")[0], /後/);
  const old = store.normalizeDiaryEntry(make({ body: "", blocks: [{ type: "TODO", items: ["買麵包"] }] as never }))!; assert.match(old.body, /買麵包/); assert.equal(old.blocks[0].type, "todo");
});

test("讀不懂的存檔：先留原文再存新的；舊的那段不動；讀不懂的那筆接回去", () => {
  kvSet(KEY, "[{"); store.createDiaryEntry(make({ body: "新篇" })); assert.equal(rows().length, 1); assert.equal(JSON.parse(kvGet(UNREADABLE_SAVES_KEY)!)[KEY], "[{");
  kvSet(`${OLD}0001`, "{}"); kvSet(KEY, JSON.stringify([make(), { 舊: "看不懂的" }, make({ id: "id" })])); assert.equal(rows().length, 1, "同一個編號只列一次");
  store.createDiaryEntry(make({ body: "再一篇" })); assert.equal(kvGet(`${OLD}0001`), "{}"); assert.match(kvGet(KEY)!, /看不懂的/); assert.equal(rows().length, 2);
  kvSet(UNREADABLE_SAVES_KEY, "{}"); store.createDiaryEntry(make({ body: "平常" })); assert.equal(kvGet(UNREADABLE_SAVES_KEY), "{}");
});

test("匯入：空白的不蓋掉有字的；寫到一半新寫的、刪掉的都照現在的", async () => {
  store.saveDiaryEntries([make()]); await store.mergeImportedDiaries(JSON.stringify([make({ body: "  " })]), true); assert.equal(rows()[0].body, "摘草莓");
  assert.deepEqual(await store.mergeImportedDiaries(JSON.stringify([make({ body: "改寫" })]), true), { added: 0, replaced: 1 }); assert.equal(rows()[0].body, "改寫");
  const many = Array.from({ length: 501 }, (_, i) => make({ id: `i${i}`, body: `第${i}篇`, createdAt: new Date(Date.parse("2023-01-01") + i * 1000).toISOString() }));
  const merging = store.mergeImportedDiaries(JSON.stringify(many), false); store.createDiaryEntry(make({ body: "等的時候寫的" })); store.deleteDiaryEntry("id"); await merging;
  const bodies = rows().map(entry => entry.body); assert.equal(bodies.length, 502); assert.ok(bodies.includes("等的時候寫的")); assert.ok(!bodies.includes("改寫")); assert.ok(bodies.includes("第0篇"));
});

test("定時：只有真的開著才算；1970 年也是時間；字級存了空白當 100%", () => {
  kvSet(TIMER, JSON.stringify({ enabled: "false" })); assert.equal(store.loadDiaryEntryTimerSettings().enabled, false); kvSet(TIMER, JSON.stringify({ enabled: true })); assert.equal(store.loadDiaryEntryTimerSettings().enabled, true);
  const settings = (at: string) => ({ enabled: true, intervalHours: 24, characterIds: ["a"], lastRunAtByCharacter: { a: at } });
  assert.deepEqual(plan.planDiaryTimer(settings("1970-01-01T00:00:00Z"), ["a"], Date.now()), { due: ["a"], unstarted: [] }); assert.deepEqual(plan.planDiaryTimer(settings("壞"), ["a"], Date.now()), { due: [], unstarted: ["a"] });
  kvSet(store.DIARY_ENTRY_FONT_SCALE_KEY, "  "); assert.equal(store.loadDiaryEntryFontScale(), 1);
});

test("送出前再看一次：刪掉的篇章、以後的日記不給他看，刪掉的角色不送", async () => {
  store.saveDiaryEntries([make({ body: "摘草莓的事" }), make({ id: "b", body: "昨天的雨" }), make({ id: "c", body: "明年的事", createdAt: "2025-02-28T00:00:00.000Z" })]);
  setModel(() => JSON.stringify({ body: "寫好了" }));
  const writing = generateDiaryEntryForCharacter(a, rows()); store.deleteDiaryEntry("id"); await writing;
  const sent = calls.join("\n"); assert.equal(calls.length, 1); assert.doesNotMatch(sent, /摘草莓的事|body: 明年的事/); assert.match(sent, /昨天的雨/);
  setModel(() => "x"); const gone = generateDiaryEntryForCharacter(a, []); saveCharacters([...loadCharacters().filter(x => x.id !== a), { ...loadCharacters()[0], id: "別人" }]); await assert.rejects(gone); assert.equal(calls.length, 0);
});

test("照片：後選的不被先選的蓋掉；那篇刪了會說", async () => {
  const real = photo.uploadDiaryPhoto; store.saveDiaryEntries([make()]);
  const gif = (name: string, wait?: Promise<unknown>) => { const file = new File([Uint8Array.from(atob("R0lGODlhAQABAAAAACw="), c => c.charCodeAt(0))], name, { type: "image/gif" }); if (wait) { const read = file.arrayBuffer.bind(file); file.arrayBuffer = async () => { await wait; return read(); }; } return file; };
  assert.equal(await real("id", gif("一")), true); const first = rows()[0].photo!.assetId; const both = [real("id", gif("二")), real("id", gif("三"))]; assert.deepEqual(await Promise.all(both), [true, true]);
  assert.notEqual(rows()[0].photo!.assetId, first); store.deleteDiaryEntry("id"); assert.equal(await real("id", gif("四")), false);
});

async function page(extra: Record<string, unknown> = {}) {
  const file = "components/diary/diary-entries-app.tsx", modules: Record<string, unknown> = {}, notices: string[] = [];
  for (const [, path] of readFileSync(file, "utf8").matchAll(/from "@\/(lib\/[^"]+)"/g)) modules[`@/${path}`] = { ...await import(`../../${path}`) };
  const style = () => ({ overflow: "auto", touchAction: "auto" }), timers: (() => void)[] = [];
  const doc = Object.assign(new EventTarget(), { getElementById: () => ({}), body: { style: style() }, documentElement: { style: {} } });
  const win = Object.assign(new EventTarget(), { setTimeout: (fn: () => void) => timers.push(fn), clearTimeout() {} });
  Object.assign(modules, { "@/lib/diary-generating-tracker": { useDiaryGenerating: () => [] }, "@/components/ui/use-character-view": { useCharacterView: () => "", useVisibleCharacters: (_: string, all: unknown) => all } }, extra);
  const app = mountFile(file, "DiaryEntriesApp", modules, { window: win, document: doc }), props = { onBack() {}, onNotice: (text: string) => notices.push(text) };
  const draw = () => app.render(props), of = (key: string): any => draw().find(n => key in n.props)?.props, click = (name: string) => draw().find(n => n.props.className === name)!.props.onClick();
  draw(); return { draw, of, click, notices, win, doc, timers, modules };
}
const tell = (target: EventTarget, name: string) => target.dispatchEvent(new CustomEvent(name));

test("畫面：別處刪掉的收起來；定時改了跟著變；離開又回來看得到寫好的", async () => {
  store.saveDiaryEntries([make()]); const app = await page(); app.of("onOpen").onOpen(); assert.ok(app.of("onRetry")); tell(app.win, DIARY_ENTRIES_UPDATED_EVENT); assert.ok(app.of("onRetry"), "還在的照開");
  store.deleteDiaryEntry("id"); tell(app.win, DIARY_ENTRIES_UPDATED_EVENT); assert.equal(app.of("onRetry"), undefined);
  kvSet(TIMER, JSON.stringify({ enabled: true, intervalHours: 24 })); tell(app.win, DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT); app.click("diary-home-link diary-home-timer"); assert.equal(app.of("settings").settings.enabled, true);
  setModel(() => JSON.stringify({ body: "剛寫好的" })); let told = 0; app.win.addEventListener(DIARY_ENTRIES_UPDATED_EVENT, () => { told += 1; }); app.click("diary-write-btn"); await app.of("onGenerateMany").onGenerateMany([a]); assert.equal(told, 1); assert.equal(app.of("entry").entry.body, "剛寫好的");
});

test("畫面：拖著的時候第二根手指碰到，放開後捲得動", async () => {
  store.saveDiaryEntries([make()]); const app = await page(); app.click("diary-home-link diary-home-open"); const row = () => app.of("onPointerDown");
  const touch = (id: number, y = 3) => ({ pointerType: "touch", pointerId: id, currentTarget: { getBoundingClientRect: () => ({ width: 50, height: 50 }) }, clientX: 4, clientY: y, preventDefault() {}, stopPropagation() {} });
  row().onPointerDown(touch(1)); app.timers.at(-1)!(); app.draw(); assert.equal(app.doc.body.style.overflow, "hidden");
  row().onPointerDown(touch(2)); row().onPointerMove(touch(2, 12)); row().onPointerUp(touch(2, 12)); row().onPointerUp(touch(1)); assert.equal(app.doc.body.style.overflow, "auto");
});

test("畫面：字型以最後選的為準；按了恢復預設就不回來", async () => {
  const gates: Record<string, () => void> = {}, fonts = { "@/lib/theme-storage": { getThemeAssetDataUrl: async (id: string) => `data:${id}`, saveThemeAssetFromBlob: (file: { name: string }) => new Promise(resolve => { gates[file.name] = () => resolve(file.name); }) } };
  const app = await page(fonts), pick = (name: string) => app.draw().find(n => n.props.type === "file")!.props.onChange({ target: { files: [{ name }] } });
  const old = pick("舊"), now = pick("新"); gates.新(); await now; gates.舊(); await old; assert.equal(store.loadDiaryEntryFontAssetId(), "新"); assert.equal(app.notices.length, 1);
  const late = pick("慢"); app.of("rightAction").rightAction.props.children[0].props.onClick(); app.of("onReset").onReset(); gates.慢(); await late; assert.equal(store.loadDiaryEntryFontAssetId(), null);
});

test("畫面：縮短間隔照存著的比，要確認；選了又被隱藏的不寫；預覽不切壞表情", async () => {
  const { modules } = await page(), file = "components/diary/diary-entries-app.tsx", base = { enabled: true, characterIds: [a], lastRunAtByCharacter: {} };
  const type = (saved: number, seen: number, text: string) => {
    store.saveDiaryEntryTimerSettings({ ...base, intervalHours: saved }); const out: object[] = [], panel = mountFile(file, "DiaryEntryTimerSettingsPanel", modules);
    const field = () => panel.render({ settings: { ...base, intervalHours: seen }, characters: loadCharacters(), generatingCharacterIds: [], onChange: (patch: object) => out.push(patch), onClose() {} }).find(n => n.props.type === "number")!.props;
    field().onChange({ target: { value: text } }); field().onBlur(); return out;
  };
  assert.deepEqual(type(100, 24, "25"), [], "別處已經改成 100，這裡縮到 25 要先確認"); assert.deepEqual(type(24, 24, "25"), [{ intervalHours: 25 }]); assert.deepEqual(type(24, 24, "12"), []);
  const sent: string[] = [], write = mountFile(file, "DiaryEntryWritePanel", modules); let people = loadCharacters();
  const draw = () => write.render({ characters: people, generatingCharacterIds: [], onGenerateMany: async (ids: string[]) => { sent.push(...ids); return false; }, onClose() {} });
  draw().find(n => "onToggle" in n.props)!.props.onToggle(a); await draw().find(n => n.props["aria-busy"] === false)!.props.onClick(); assert.deepEqual(sent, [a]);
  people = []; assert.equal(draw().find(n => n.props["aria-busy"] === false), undefined);
  const card = mountFile(file, "DiaryEntryCardContent", modules).render({ entry: make({ body: `${"字".repeat(129)}🍎!` }) }).find(n => n.props.className === "diary-entry-card-text")!.props.children;
  assert.equal(card, `${"字".repeat(129)}...`);
});

test("DX07 匯入：備份裡空白的一篇不多加一篇空手記；只有照片的、有字的照收", async () => {
  const photoOnly = make({ id: "p", body: " ", photo: { source: "upload", assetId: "diary_photo_1" } as never });
  assert.deepEqual(await store.mergeImportedDiaries(JSON.stringify([make({ id: "e", body: "  " }), photoOnly, make({ id: "t" })]), true), { added: 2, replaced: 0 });
  assert.deepEqual(rows().map(entry => entry.id).sort(), ["p", "t"]);
});
