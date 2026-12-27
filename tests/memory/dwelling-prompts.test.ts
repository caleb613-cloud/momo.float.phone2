// 棲所探索與更新、真心話、查手機、共創、工坊說明（假 API）
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readableItemPage } from "../../lib/dwelling-item-page";

const PAGE = "<!DOCTYPE html>\n<html><head><style>body{color:red}</style></head><body><p>到港口之前記得帶傘。</p></body></html>";

test("棲所 49：收完整的照看；只差外框的拆掉；寫到一半的不收", () => {
    const whole = "```html\n" + PAGE + "\n```";
    assert.equal(readableItemPage(whole), whole);
    assert.equal(readableItemPage("```\n<article><h1>紙條</h1></article>\n```"), "```html\n<article><h1>紙條</h1></article>\n```");
    assert.equal(readableItemPage(`給你：\n${PAGE}`), whole);
    assert.equal(readableItemPage("```html\n" + PAGE), whole);
    assert.equal(readableItemPage("一張舊船票。"), "一張舊船票。");
    assert.equal(readableItemPage("<style>a{}</style><div>a<br>b</div>"), "```html\n<style>a{}</style><div>a<br>b</div>\n```");
    for (const cut of ["```html\n<!DOCTYPE html>\n<html><head><style>body{color:red}</style></head><body><p>到港口之前記得", "```html\n<html><style>body{col", "```html\n<article>紙條", "```html\n<", "```html", "", "<div>a</div"]) assert.equal(readableItemPage(cut), null, cut);
});

test("棲所 49：停在長度上限時說得出原因，不當成探索過", async () => {
    const { id } = newChar();
    const { generateItemHtml } = await import("../../lib/dwelling-engine");
    const run = () => generateItemHtml(id, "書房", "書桌", "紙條", "折過的紙");
    setModel(() => ({ truncated: "```html\n<html><body><p>到港口之前記得" }));
    assert.deepEqual([(await run()).html, /沒收完整/.test((await run()).error ?? "")], [null, true]);
    setModel(() => ({ truncated: "```html\n" + PAGE }));
    assert.match((await run()).html ?? "", /帶傘/);
    setModel(() => ({ truncated: "桌上有一張寫到" }));
    assert.equal((await run()).html, null);
});

test("棲所 57：更新物品不再要求照抄沒附上的欄位；舊的內建句子也換掉，合併後房間家具不變", async () => {
    const { upgradeDwellingItemsPrompt, DWELLING_ITEMS_OUTPUT_LINE } = await import("../../lib/dwelling-engine");
    const { createBuiltinPreset } = await import("../../lib/builtin-preset");
    const { mergeDwellingItems } = await import("../../lib/dwelling-regenerate");
    const now = createBuiltinPreset().prompts.find(p => p.identifier === "dwelling_layout_items")!.content;
    assert.ok(now.includes(DWELLING_ITEMS_OUTPUT_LINE)); assert.doesNotMatch(now, /icon\/label\/position/);
    const old = now.replace(DWELLING_ITEMS_OUTPUT_LINE, () => "輸出完整 JSON（和原佈局相同格式），保持所有房間和傢俱的 id/name/description/icon/label/position 不變，只更新 items。");
    assert.equal(upgradeDwellingItemsPrompt([{ role: "system", content: old }])[0].content, now);
    assert.equal(upgradeDwellingItemsPrompt([{ role: "system", content: "我自己寫的" }])[0].content, "我自己寫的");
    const layout = { rooms: [{ id: "r", name: "書房", description: "安靜", furniture: [{ id: "f", icon: "🪑", label: "書桌", position: "center", items: [{ id: "a", name: "筆", preview: "舊" }] }] }] } as never;
    const merged = mergeDwellingItems(layout, { rooms: [{ id: "r", furniture: [{ id: "f", items: [{ id: "b", name: "信", preview: "新" }] }] }] } as never);
    assert.deepEqual([merged.rooms[0].description, merged.rooms[0].furniture[0].icon, merged.rooms[0].furniture[0].items[0].name], ["安靜", "🪑", "信"]);
});

test("真心話大冒險：主持人看得到設定過的關係；滑手機的紀錄每種最多三筆", async () => {
    const { pickRecentLines } = await import("../../lib/game-engine");
    const lines = pickRecentLines([...Array.from({ length: 10 }, (_, i) => `[小紅書 (12:0${i})] 看了第${i}篇`), "[私聊 (12:11)] 他：到家了", "[私聊 (12:12)] 我：好", "[私聊 (12:13)] 他：晚安", "[私聊 (12:14)] 我：晚安"]);
    assert.equal(lines.filter(l => l.includes("小紅書")).length, 3); assert.equal(lines.filter(l => l.includes("私聊")).length, 4);
    assert.match(lines[0], /第7篇/);
    const { TRUTH_OR_DARE_GAME_HTML: html } = await import("../../lib/game-builtin-html");
    const src = html.match(/function seatRelations\(\)\{[\s\S]*?\n  \}/)![0];
    const S = { player: { name: "小晴" }, seats: [{ type: "me" }, { type: "char", id: "a", name: "周遠" }, { type: "char", id: "b", name: "林澄" }], chosen: [{ id: "a", relations: { player: "戀人", others: [{ id: "b", label: "哥哥" }, { id: "z", label: "同事" }] } }, { id: "b" }] };
    assert.equal(new Function("S", `${src}; return seatRelations()`)(S), "他們的關係：周遠和小晴：戀人；周遠是林澄的哥哥。");
    assert.equal(new Function("S", `${src}; return seatRelations()`)({ ...S, chosen: [] }), "");
    new Function(html.match(/<script>([\s\S]*)<\/script>/)![1]);
});

test("查手機：沒有金額欄位的 App 不帶幣別規則，其他照舊", async () => {
    const { buildCheckPhoneTimeAnchor } = await import("../../lib/checkphone-engine");
    assert.match(buildCheckPhoneTimeAnchor("Asia/Taipei"), /照當地物價/);
    const none = buildCheckPhoneTimeAnchor("Asia/Taipei", undefined, [], null);
    assert.doesNotMatch(none, /計價|物價/); assert.match(none, /時間錨點/);
});

test("共創：稿子還在稿紙上時說清楚；其他 App 的近況只帶最新十筆，稿子不會被擠掉", async () => {
    const { id } = newChar();
    const cs = await import("../../lib/cocreate-storage");
    const { generateCoCreateReply } = await import("../../lib/cocreate-engine");
    const { kvSet } = await import("../../lib/kv-db");
    const day = (n: number) => new Date(Date.now() - 86_400_000 + n * 60_000).toISOString();
    kvSet("ai_phone_diary_entries_v1", JSON.stringify(Array.from({ length: 30 }, (_, i) => ({ id: `d${i}`, characterId: id, characterName: "周遠", title: `日記${i}號`, body: "海邊", blocks: [], tags: [], mood: "", weather: "", createdAt: day(i + 10), updatedAt: day(i + 10) }))));
    const base = cs.createCoCreateSession("港都", id);
    const chapterId = base.activeChapterId ?? base.chapters[0]?.id;
    const draft = { ...base, messages: [{ id: "m1", role: "assistant", content: "渡船駛來。", mode: "write", chapterId, createdAt: day(1) }, { id: "m2", role: "user", content: "要讓他上船嗎？", mode: "discuss", createdAt: day(60) }] } as never;
    let sent = "";
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => { sent = JSON.parse(init.body).messages.map((m: { content: string }) => m.content).join("\n"); return (real as never as (u: string, i: unknown) => Promise<Response>)(url, init); }) as never;
    try {
        setModel(() => "讓他上船。");
        await generateCoCreateReply(draft, "discuss");
        assert.match(sent, /渡船駛來/);
        if (chapterId) { assert.match(sent, /寫好的正文就在前面的對話裡/); assert.doesNotMatch(sent, /（暫無正文）| 0 字/); }
        assert.equal(sent.match(/《日記\d+號》/g)?.length, 10); assert.match(sent, /日記29號/);
    } finally { globalThis.fetch = real; }
});

test("工坊說明：寫到的設定名稱在畫面上都找得到，關著的便籤牆說沒開放", async () => {
    const { readFileSync } = await import("node:fs");
    const { QA_BASE_KNOWLEDGE_MD } = await import("../../lib/qa-knowledge");
    const { QA_FAQ_DOC_MD } = await import("../../lib/qa-faq");
    const menu = readFileSync("components/phone-settings-app.tsx", "utf8");
    const all = `${QA_BASE_KNOWLEDGE_MD}\n${QA_FAQ_DOC_MD}`;
    for (const [, name] of all.matchAll(/「設定 → ([^」→]+)」/g)) assert.ok(menu.includes(`"${name.trim()}"`), name);
    assert.doesNotMatch(all, /賬|自定義|服務端轉發|「原生工具」/);
    assert.match(QA_BASE_KNOWLEDGE_MD, /便籤牆。問到就直說目前沒有開放/);
});
