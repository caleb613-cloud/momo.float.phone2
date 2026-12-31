// 提示詞檢視、雲服務重連：換了對象就不拿上一份充數；換了專案就不沿用上一個專案的狀態
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mountFile } from "./helpers/mount-file";
import * as registry from "../../components/debug-prompt-registry";
import * as config from "../../lib/cloud-backup/config";
import { clipText } from "../../lib/clip-text";

type Any = any;
type Node = { type: unknown; props: Record<string, any> };
const later = () => { let done!: (value?: any) => void; const promise = new Promise<any>(resolve => { done = resolve; }); return { promise, done }; };
const settle = () => new Promise<void>(done => setTimeout(done, 0));
const text = (node: Node): string => [node.props.children].flat(9).map((kid: any) => typeof kid === "string" ? kid : kid?.props ? text(kid) : "").join("");
const typed = (value: string) => ({ target: { value } });

function viewer(over: Record<string, unknown>) {
    const people = [{ id: "a", name: "周遠" }, { id: "b", name: "林澄" }];
    const page = mountFile("components/debug-prompt-panel.tsx", "DebugPromptPanel", {
        "@/lib/debug-store": { getDebugChatState: () => null, getDebugPromptSnapshot: () => null }, "@/lib/floating-dock-store": { getFloatingDockState: () => ({}) }, "@/lib/calendar-utils": { getWeekStartIso: () => "2026-01-05" },
        "@/lib/chat-storage": { CHAT_APP_SETTINGS_UPDATED_EVENT: "x", loadChatAppSettings: () => ({ promptViewerEnabled: true }), hydrateChatStorage: async () => undefined, loadChatContacts: () => [], loadChatSessions: () => people.map(({ id }) => ({ id, contactId: id })), loadChatMessages: () => [] },
        "@/lib/character-storage": { loadCharacters: () => people }, "@/lib/character-view": { orderCharacters: (list: unknown) => list }, "@/lib/reading-storage": { loadBooks: () => [] }, "@/lib/map-storage": { loadMapWorlds: () => [] }, "@/lib/moments-storage": { getAllPosts: () => [] },
        "@/components/debug-prompt-registry": registry, "@/lib/diary-entry-storage": { loadDiaryEntries: () => [] }, "@/lib/clip-text": { clipText }, ...over,
    }, { requestAnimationFrame: () => 0, window: new EventTarget(), document: new EventTarget() });
    const draw = (): Node[] => page.render(); draw(); draw().find(node => node.props["aria-label"] === "開啟提示詞檢視器")!.props.onClick({ stopPropagation() {} }); draw();
    const press = (label: string) => draw().find(node => node.type === "button" && (text(node).trim() === label || node.props["aria-label"] === label))!.props.onClick({ stopPropagation() {} });
    const blocks = () => draw().filter(node => typeof node.type === "function" && node.type.name === "PromptBlock");
    const rows = () => draw().filter(node => typeof node.type === "function" && node.type.name === "PickRow");
    const app = () => draw().find(node => String(node.props["aria-label"] ?? "").startsWith("App："))!;
    return { draw, press, blocks, rows, app, tab: (label: string) => { app().props.onClick(); draw(); press(label); draw(); draw(); }, body: () => blocks()[0]?.props.message.content, pick: (id: string) => { rows().find(node => node.props.options.some((option: any) => option.id === id))!.props.onChange(id); draw(); draw(); } };
}
const result = (content: string) => ({ messages: [{ role: "system", content }], model: "m", presetName: "p", characterName: "周遠" });

test("提示詞檢視：預覽到一半換頁、換人，舊結果不放進來；沒換的照常顯示；內容照原樣整份給", async () => {
    const slow = later(), moved = viewer({ "@/lib/diary-entry-engine": { previewDiaryEntryPromptPayload: () => slow.promise } });
    moved.tab("日記"); const wait = moved.press("看提示詞"); moved.tab("購物"); slow.done(result("私人日記")); await wait; assert.equal(moved.body(), undefined);
    const usual = viewer({ "@/lib/diary-entry-engine": { previewDiaryEntryPromptPayload: async () => result(`${"字".repeat(119)}🌙後面`) } });
    usual.tab("日記"); await usual.press("看提示詞"); assert.match(String(usual.body()), /^字+🌙後面$/); usual.pick("b"); assert.equal(usual.body(), undefined);
});

test("提示詞檢視：「複製全部」把每一段全文照順序複製，複製不到會說", async () => {
    let got = "", works = true;
    const page = viewer({ "@/lib/copy-text": { copyText: async (value: string) => { got = value; return works; } }, "@/lib/diary-entry-engine": { previewDiaryEntryPromptPayload: async () => ({ ...result("甲".repeat(900)), messages: [{ role: "system", content: "甲".repeat(900) }, { role: "user", content: [{ type: "text", text: "乙" }, { type: "image_url" }] }] }) } });
    page.tab("日記"); assert.ok(!page.draw().some(node => node.type === "button" && text(node).trim() === "複製全部"), "還沒看提示詞時沒有");
    await page.press("看提示詞"); await page.press("複製全部"); await new Promise(done => setImmediate(done));
    assert.ok(got.includes("甲".repeat(900))); assert.match(got, /^【第 1 段，共 2 段｜[^】]+】\n甲+\n\n【第 2 段，共 2 段｜[^】]+】\n乙\n\[圖片\]$/);
    works = false; page.press("已複製"); await new Promise(done => setImmediate(done)); assert.ok(page.draw().some(node => text(node).trim() === "沒複製到"));
});

async function reconnect(opt: { url?: string; found: boolean; saved: boolean | null }) {
    let current: any = { ...config.DEFAULT_CLOUD_BACKUP_CONFIG, url: "https://a.supabase.co", key: "fixture" }, deployed: string | null = "有", scheduled = opt.saved;
    const page = mountFile("components/settings/cloud-services-setup.tsx", "CloudServicesSetup", {
        "@/lib/cloud-backup/config": { ...config, loadCloudBackupConfig: () => current, saveCloudBackupConfig: (next: any) => { current = next; } }, "@/lib/cloud-backup/storage-client": { testCloudBackupConnection: async () => ({ ok: true }) },
        "@/lib/cloud-deploy-status": { getWeixinCloudDeployedAt: () => deployed, markWeixinCloudDeployed: () => { deployed = "有"; }, clearWeixinCloudDeployed: () => { deployed = null; scheduled = null; }, savedWeixinCloudScheduled: () => scheduled, saveWeixinCloudScheduled: (on: boolean) => { scheduled = on; } },
        "@/lib/weixin-cloud-sync": { probeWeixinCloudDeployed: async () => opt.found }, "@/lib/personal-push-cloud": { connectPersonalPushCloud: async () => ({ status: "absent" }), isPersonalPushCloudActive: () => false }, "@/lib/personal-push-version": { isPushCloudOutdated: () => false }, "@/components/ui/form": { Input: "Field" },
    });
    const draw = (): Node[] => page.render(), press = (label: string) => draw().find(node => node.type === "button" && text(node).includes(label))!.props.onClick(); draw(); draw();
    press("已經部署過"); if (opt.url) draw().filter(node => node.type === "Field").find(node => String(node.props.value).includes("supabase.co"))!.props.onChange(typed(opt.url)); press("探測並連線"); await settle(); await settle(); draw();
    return { deployed, scheduled };
}

test("雲服務重連：同一個專案原本關著的定時不會被記成開；換到沒部署微信的專案，舊標記清掉", async () => {
    assert.deepEqual(await reconnect({ found: true, saved: false }), { deployed: "有", scheduled: false }); assert.deepEqual(await reconnect({ found: true, saved: null }), { deployed: "有", scheduled: true });
    assert.deepEqual(await reconnect({ found: false, saved: true, url: "https://b.supabase.co" }), { deployed: null, scheduled: null }); assert.deepEqual(await reconnect({ found: false, saved: true }), { deployed: "有", scheduled: true });
});

const plain = (over: Record<string, unknown> = {}) => ({ role: "system", content: "第一行", ...over });
/** 一段的畫面：直接叫那個元件 */
function block(message: any, open: boolean, onToggle = () => {}) {
    const page = viewer({ "@/lib/diary-entry-engine": { previewDiaryEntryPromptPayload: async () => ({ ...result(""), messages: [message] }) } });
    page.tab("日記");
    return Promise.resolve(page.press("看提示詞")).then(() => {
        const node = page.blocks()[0] as Any, tree: Node = (node.type as (props: any) => Node)({ ...node.props, open, onToggle });
        const flat = (value: any): Node[] => Array.isArray(value) ? value.flatMap(flat) : value?.props ? [value, ...flat(value.props.children)] : [];
        return { root: tree, all: flat(tree), text: text(tree) };
    });
}

test("一段提示詞：收起時整塊都能按、有看全文；展開後全文都在、只有標題列收得起來", async () => {
    let turned = 0; const long = `${"風".repeat(119)}🌙${"燈".repeat(52000)}`, turn = () => { turned += 1; };
    const shut = await block(plain({ role: "user", content: long, _debugMeta: { marker: "History [3] + History [2] + main", depth: 4, order: 100 } }), false, turn);
    shut.root.props.onClick(); assert.equal(turned, 1); assert.ok(shut.text.includes("看全文")); assert.match(shut.text, /^你52,121 字/); assert.ok(shut.text.length < 500);
    const open = await block(plain({ role: "user", content: long, _debugMeta: { marker: "History [3] + History [2] + main", depth: 4, order: 100 } }), true, turn);
    assert.equal(open.root.props.onClick, undefined, "按內文不能收起，不然選不了字"); assert.equal(open.all.find((node: Node) => node.props.className === "pv-msg-body")!.props.children, long);
    let stopped = 0; open.all.find((node: Node) => node.type === "button")!.props.onClick({ stopPropagation() { stopped += 1; } }); assert.deepEqual([turned, stopped], [2, 1]);
    assert.ok(open.text.includes("對話、預設・放在倒數第 4 則前面"));
    assert.ok(!(await block(plain(), false)).text.includes("看全文"), "短的本來就看得完");
    assert.ok((await block(plain({ role: "assistant" }), false)).text.startsWith("角色"));
});

test("畫面上不出現代號：角色名稱、組成的代號、空的提示", async () => {
    assert.deepEqual(registry.partNames("shortTermMemory-open + WB: 燈塔 + chat_output_format + memoryCore + Weird + 線上規則 + main"), ["最近的對話", "世界書", "這次要做的事", "核心記憶", "其他設定", "線上規則", "預設"]);
    assert.equal(registry.placeText(0), "放在最後面"); assert.equal(registry.placeText(undefined), "");
    const page = viewer({}), words = page.draw().map(node => [node.props.children].flat(9).filter((kid: any) => typeof kid === "string").join("")).join("|");
    assert.doesNotMatch(words, /Prompt|XML|content|ON|OFF|tokens|字元|條訊息|system/);
});

test("App 收成一列；群聊自己一格，只列群；選完收起來", () => {
    const sessions = [{ id: "s1", contactId: "a" }, { id: "g1", contactId: "group:g1", isGroup: true, groupName: "河堤小隊", participantIds: ["a", "b"] }];
    const page = viewer({ "@/lib/chat-storage": { CHAT_APP_SETTINGS_UPDATED_EVENT: "x", loadChatAppSettings: () => ({ promptViewerEnabled: true }), hydrateChatStorage: async () => undefined, loadChatContacts: () => [], loadChatSessions: () => sessions, loadChatMessages: () => [] } });
    const chips = () => page.draw().filter(node => node.props["aria-pressed"] !== undefined).map(node => text(node)), names = () => page.rows()[0].props.options.map((option: any) => option.label);
    assert.deepEqual(chips(), []); assert.equal(page.app().props["aria-expanded"], false); assert.deepEqual(names(), ["周遠"]);
    page.app().props.onClick(); const all = chips();
    for (const name of ["私聊", "群聊", "攻略本", "夢境劇場", "時光信", "脆", "黑市", "獨家特調"]) assert.ok(all.includes(name), name);
    page.press("群聊"); page.draw(); page.draw();
    assert.deepEqual(chips(), []); assert.equal(page.app().props["aria-label"], "App：群聊"); assert.deepEqual(names(), ["河堤小隊"]); assert.equal(page.rows()[0].props.value, "g1");
});

test("正在看的時候背景又送了別的：這一份不換掉、展開的不收起；重開才換成最近那次", async () => {
    const snap = (id: string, content: string, sessionId = "a") => ({ id, sessionId, appId: "chat", model: "m", presetName: "p", characterName: "周遠", messages: [{ role: "system", content }] });
    let latest: any = snap("1", "真的送出的那次");
    const page = viewer({ "@/lib/debug-store": { getDebugChatState: () => null, getDebugPromptSnapshot: () => latest }, "@/lib/chat-engine": { previewPromptRequestSnapshot: async () => snap("2", "剛剛看的") } });
    assert.equal(page.body(), "真的送出的那次");
    await page.press("重新整理"); page.blocks()[0].props.onToggle(); assert.equal(page.blocks()[0].props.open, true);
    latest = snap("3", "別人的", "b"); page.draw(); page.draw(); latest = snap("4", "又一次"); page.draw(); page.draw();
    assert.equal(page.body(), "剛剛看的"); assert.equal(page.blocks()[0].props.open, true);
    page.press("關閉"); page.draw(); page.press("開啟提示詞檢視器"); page.draw(); assert.equal(page.body(), "又一次");
});

test("想起的記憶可能不同：按了預覽才寫；真的送出過的那份、不會想起記憶的 App 不寫", async () => {
    const line = "想起的記憶可能跟實際送出的略有不同", snap = { id: "1", sessionId: "a", appId: "chat", model: "m", presetName: "p", characterName: "周遠", messages: [{ role: "system", content: "x" }] };
    const page = viewer({ "@/lib/prompt-preview-recall": { recallPreviewNote: () => line }, "@/lib/debug-store": { getDebugChatState: () => null, getDebugPromptSnapshot: () => snap }, "@/lib/chat-engine": { previewPromptRequestSnapshot: async () => snap },
        "@/lib/shopping-engine": { previewShoppingPromptPayload: async () => result("x") }, "@/lib/diary-entry-engine": { previewDiaryEntryPromptPayload: async () => result("x") } });
    const notes = () => page.draw().filter(node => node.props.className === "pv-note").map(text).filter(words => words === line).length;
    assert.equal(notes(), 0); await page.press("重新整理"); assert.equal(notes(), 1);
    page.tab("購物"); await page.press("看提示詞"); assert.equal(notes(), 0); page.tab("日記"); assert.equal(notes(), 0); await page.press("看提示詞"); assert.equal(notes(), 1);
});
