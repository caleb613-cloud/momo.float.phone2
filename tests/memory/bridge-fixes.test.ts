// 現實橋：誰說的、同一件事只算一次、日曆不少人、句式不改原文、複製和範例分得清楚（81～88）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadCharacters } from "../../lib/character-storage";
import { loadChatMessages, loadChatSessions } from "../../lib/chat-storage";
import { speakerRole } from "../../lib/chat-line-notes";
import { copyText } from "../../lib/copy-text";
import { loadOwnerCalendarPlans } from "../../lib/calendar-storage";
import { loadCustomAppTimelineEntries } from "../../lib/custom-app-storage";
import { buildRecallQuery } from "../../lib/memory-recall-query";
import { setAutoApiPaused } from "../../lib/auto-api-pause";
import { retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { traceOf } from "../../lib/memory-recall-trace";
import { loadMemoryConfig, saveMemoryEntry } from "../../lib/memory-storage";
import { fillBridgeTemplate as serverFill } from "../../lib/push-bridge-shared";
import { applyServerBridgeEntry, processBridgeItem } from "../../lib/reality-bridge/engine";
import { saveBridgeRules, takeBridgeWaiting } from "../../lib/reality-bridge/storage";
import { bridgeCharacterId, fillBridgeTemplate } from "../../lib/reality-bridge/text";
import type { BridgeRule, BridgeRuleActions } from "../../lib/reality-bridge/types";
import { loadNativeTimeline, prepareShortTermContext } from "../../lib/short-term-assembler";

let n = 0;
const rule = (actions: BridgeRuleActions, process: BridgeRule["process"] = { mode: "raw" }): BridgeRule => ({ id: `r${++n}`, name: "測試", matchType: `t${n}`, enabled: true, process, actions, createdAt: "2026-12-01T00:00:00.000Z" });
const send = async (r: BridgeRule, payload: string) => { saveBridgeRules([r]); return processBridgeItem({ id: `i${++n}`, type: r.matchType, payload, createdAt: new Date().toISOString() }); };
const sessionOf = (id: string) => loadChatSessions().find(s => s.contactId === id && !s.isGroup)!.id;
const nameOf = (id: string) => loadCharacters().find(c => c.id === id)!.name;
const reads = (id: string, text: string) => loadNativeTimeline(id, { userName: "小晴" }).filter(e => e.content.includes(text));

const SIX = [
    ["我買了黃花", "user", "assistant"], ["我改到南站", "assistant", "user"], ["西站班車停駛", "user", "system"],
    ["下雨了", "assistant", "system"], ["我先買車票", "user", "user"], ["我等你", "assistant", "assistant"],
] as const;

test("81 報告的六則：短期和整理都照「TA 記成」，旁白不歸給誰，畫面位置不變", async () => {
    const { id } = newChar();
    for (const [text, role, historyRole] of SIX) await send(rule({ chat: { characterId: id, role, historyRole, requestReply: false } }), text);
    const messages = loadChatMessages(sessionOf(id));
    for (const [text, role, historyRole] of SIX) {
        assert.equal(messages.find(m => m.content === text)!.role, role);
        const [entry, more] = reads(id, text);
        assert.ok(entry && !more, text);
        const who = historyRole === "user" ? "小晴: " : historyRole === "assistant" ? `${nameOf(id)}: ` : "";
        if (who) assert.ok(entry.content.includes(who + text), entry.content);
        else assert.ok(!entry.content.includes(`小晴: ${text}`) && !entry.content.includes(`${nameOf(id)}: ${text}`), entry.content);
    }
});

test("82 記入短期記憶：沒裝任何 App 也讀得到一次，別的角色讀不到", async () => {
    const { id } = newChar(), other = newChar();
    await send(rule({ timeline: { characterId: id } }), "七點一起去看船");
    assert.equal(loadCustomAppTimelineEntries(id).length, 1);
    assert.equal(reads(id, "看船").length, 1);
    assert.equal(reads(other.id, "看船").length, 0);
});

test("83 想起記憶的查詢：改約算使用者說的，角色的話只當輔助，旁白不算", async () => {
    const { id } = newChar();
    for (const [text, role, historyRole] of SIX.slice(0, 4)) await send(rule({ chat: { characterId: id, role, historyRole, requestReply: false } }), text);
    const history = loadChatMessages(sessionOf(id));
    const query = buildRecallQuery(history.map(m => ({ ...m, role: speakerRole(m) })))!;
    assert.equal(query.userText, "我改到南站");
    assert.deepEqual(query.routes, [{ text: "我改到南站", weight: 1 }, { text: "我買了黃花", weight: 0.5 }]);
    // 產品那條路也是這樣查
    const at = new Date().toISOString();
    for (const [key, content, tag] of [["s", "約在南站見", "南站"], ["w", "西站常常停駛", "西站"]]) await saveMemoryEntry({ id: `${id}_${key}`, characterId: id, sourceApp: "chat", type: "long_term", content, importance: 0.5, tags: [tag], createdAt: at, updatedAt: at } as never);
    const picked = await retrieveMemoriesForPrompt(id, "", loadMemoryConfig(), { history });
    assert.equal(picked[0]?.content, "約在南站見");
    assert.ok(traceOf(picked));
});

test("84 同一個訊號有文字、卡片和短期記憶：畫面都在，角色只讀到一次；兩次真的發生的分開算", async () => {
    const { id } = newChar(), other = newChar();
    const both = rule({ chat: { characterId: id, role: "user", requestReply: false }, card: { characterId: id }, timeline: { characterId: id } });
    await send(both, "北門買花");
    assert.equal(loadChatMessages(sessionOf(id)).length, 2);
    assert.equal(reads(id, "北門買花").length, 1);
    const chat = prepareShortTermContext(id, "chat", { userName: "小晴", history: loadChatMessages(sessionOf(id)) });
    assert.equal(chat.truncatedHistory.filter(m => m.content.includes("北門買花")).length, 1);
    await send(both, "北門買花");
    assert.equal(reads(id, "北門買花").length, 2);
    // 只有卡片、或文字和卡片給不同的人：各自讀得到
    await send(rule({ card: { characterId: id }, timeline: { characterId: id } }), "只有卡片");
    assert.equal(reads(id, "只有卡片").length, 1);
    await send(rule({ chat: { characterId: id, role: "user", requestReply: false }, card: { characterId: other.id } }), "分給兩個人");
    assert.equal(reads(id, "分給兩個人").length, 1); assert.equal(reads(other.id, "分給兩個人").length, 1);
});

test("84 App 關著時由雲端先寫好聊天那則，回來補卡片也只算一次", async () => {
    const { id } = newChar();
    const r = rule({ chat: { characterId: id, role: "user", requestReply: true }, card: { characterId: id }, timeline: { characterId: id } });
    saveBridgeRules([r]);
    await applyServerBridgeEntry({ item: { id: "srv1", type: r.matchType, payload: "東門買茶", createdAt: new Date().toISOString() }, ruleId: r.id, executed: true, processedText: "東門買茶", chat: { characterId: id, role: "user" } });
    assert.equal(loadChatMessages(sessionOf(id)).length, 2);
    assert.equal(reads(id, "東門買茶").length, 1);
});

test("全部暫停時收到、恢復後補跑：文字、卡片、短期記憶角色只讀到一次，{{char}} 是對的那位", async () => {
    const other = newChar(), { id } = newChar();
    const r = rule({ chat: { characterId: id, role: "user", requestReply: true }, card: { characterId: id }, timeline: { characterId: id }, calendar: { direction: "future", durationMinutes: 30 } });
    const plain = rule({ timeline: { characterId: id } }); plain.matchType = r.matchType;
    saveBridgeRules([r, plain]);
    const item = { id: "hold1", type: r.matchType, payload: "{{char}}到了西門", createdAt: new Date().toISOString() };
    const said = `${nameOf(id)}到了西門`;
    setAutoApiPaused(true);
    await processBridgeItem(item, { auto: true });
    // 不用模型的那條照跑，要用模型的先留著
    assert.equal(loadChatMessages(loadChatSessions().find(s => s.contactId === id)?.id ?? "").filter(m => m.content.includes("西門")).length, 0);
    assert.equal(reads(id, said).length, 1);
    setAutoApiPaused(false);
    const next = takeBridgeWaiting()!;
    assert.deepEqual(next.ruleIds, [r.id]);
    await processBridgeItem(next.item, { auto: true, only: next.ruleIds });
    assert.equal(takeBridgeWaiting(), null);
    assert.equal(loadChatMessages(sessionOf(id)).filter(m => m.mediaType === "app_card" || m.content === said).length, 2, "畫面上文字和卡片都在");
    // 沒用模型那條先記過一次；補跑的這條不管有幾種動作只再多一次
    assert.equal(reads(id, said).length, 2);
    assert.equal(reads(other.id, "西門").length, 0);
    assert.ok(JSON.stringify(loadOwnerCalendarPlans("user", "self")).includes(said));
});

test("85 日曆標題不會少一個人：只有一位就寫名字，不只一位照選的，沒選也不留空", async () => {
    const { id } = newChar();
    const titles = () => JSON.stringify(loadOwnerCalendarPlans("user", "self"));
    const text = "{{char}}和{{user}}晚上去散步", calendar = { direction: "future" as const, durationMinutes: 60 };
    await send(rule({ chat: { characterId: id, role: "user", requestReply: false }, calendar }), text);
    assert.ok(titles().includes(`${nameOf(id)}和使用者晚上去散步`), titles());
    const other = { id: "another" };
    const two = { chat: { characterId: id, role: "user" as const, requestReply: false }, card: { characterId: other.id }, calendar };
    assert.equal(bridgeCharacterId(two), undefined);
    assert.equal(bridgeCharacterId({ ...two, calendar: { ...calendar, characterId: other.id } }), other.id);
    await send(rule({ calendar }), "{{char}}和{{user}}去看海");
    assert.ok(titles().includes("角色和使用者去看海"));
});

test("86 套句式：只換句式的欄位，送進來的原文逐字保留；離線那邊同一套", () => {
    const item = { type: "tpl", payload: "金額 NT$&29，備註{type}$1$$" };
    for (const fill of [fillBridgeTemplate, serverFill]) {
        assert.equal(fill("我記下了：{payload}（{type}）", item), "我記下了：金額 NT$&29，備註{type}$1$$（tpl）");
        assert.equal(fill("花了 {payload} 元", { type: "x", payload: "120" }), "花了 120 元");
    }
});

test("87 複製：真的寫進去才算成功；被拒絕、沒有剪貼簿、備用的也不行都回報失敗", async () => {
    const area = { style: {}, select() {}, setSelectionRange() {}, remove() {} };
    const saved = { nav: Object.getOwnPropertyDescriptor(globalThis, "navigator"), doc: Object.getOwnPropertyDescriptor(globalThis, "document") };
    const run = async (clipboard: unknown, fallback: boolean) => {
        Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard } });
        Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => area, body: { appendChild() {} }, execCommand: () => fallback } });
        return copyText("abc");
    };
    try {
        const refuse = { writeText: async () => { throw new Error("NotAllowedError"); } };
        assert.equal(await run({ writeText: async () => {} }, false), true);
        assert.equal(await run(refuse, true), true);
        assert.equal(await run(refuse, false), false);
        assert.equal(await run(undefined, false), false);
    } finally {
        for (const [key, value] of [["navigator", saved.nav], ["document", saved.doc]] as const) if (value) Object.defineProperty(globalThis, key, value); else delete (globalThis as Record<string, unknown>)[key];
    }
});

test("88 還沒設好雲端：地址標成範例、金鑰不給複製，帶去設定", () => {
    const app = readFileSync("components/reality-bridge-app.tsx", "utf8");
    assert.doesNotMatch(app, /copy\(`Bearer|copy\((uploadUrl|screenChatUrl)/);
    assert.match(app, /const cloudCode = [\s\S]{0,260}=> ready \?/);
    assert.match(app, /範例：[\s\S]{0,200}mascotNavigate\("settings", "data"\)/);
    // 複製失敗時不把金鑰攤在畫面上
    assert.match(app, /copyFailed\.secret \? null : <textarea/);
});
