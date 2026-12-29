// 他先開口的那一次有標記：本機發的、雲端代發取回來的都有；下一次主動時列出最近五次的第一則，一般回覆一個字都不變
import { newChar, setModel, calls } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CLOUD_BACKUP_CONFIG, saveCloudBackupConfig } from "../../lib/cloud-backup/config";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { loadChatMessages, pushChatMessage, replaceResponseBatchWithParts, type ChatMessage } from "../../lib/chat-storage";
import { startFollowUpService, stopFollowUpService } from "../../lib/follow-up-service";
import { recoverInterruptedGenerations } from "../../lib/generation-recovery";
import { upsertIdleReconnectRule } from "../../lib/idle-reconnect-storage";
import { kvSet } from "../../lib/kv-db";
import { proactiveOpenings, usedOpeningsText } from "../../lib/proactive-openings";
import { cloudProactiveId, consumeServerOutbox } from "../../lib/push-outbox-client";
import { saveTimedWakeSchedule } from "../../lib/timed-wake-storage";

const HOUR = 3_600_000, TITLE = "### 你前幾次主動開口的第一則";
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
let n = 0;
const said = (content: string, over: Partial<ChatMessage> = {}) => ({ id: `m${++n}`, sessionId: "s", role: "assistant", content, status: "sent", createdAt: new Date(1_790_000_000_000 + n * 1000).toISOString(), ...over }) as ChatMessage;
const hers = (content = "嗯") => said(content, { role: "user" });
const firsts = (history: ChatMessage[]) => proactiveOpenings(history).map(items => [items[0].content, items.length]);

test("有標記的照次數分、只留最近五次；沒標記的舊訊息和一般回覆不列", () => {
    const history = [said("舊的主動訊息"), hers(), said("一般回覆")];
    for (let i = 1; i <= 7; i++) history.push(said(`第${i}次`, { proactiveId: `p${i}` }), said("後面", { proactiveId: `p${i}` }));
    assert.deepEqual(firsts(history), [7, 6, 5, 4, 3].map(i => [`第${i}次`, 2]));
    assert.equal(usedOpeningsText([said("舊的主動訊息"), hers(), said("一般回覆")]), "");
    assert.equal(usedOpeningsText([]), "");
});

test("追發用原本的次數分；她說過話之後同樣是第一次追發，算另一次", () => {
    const history = [said("好"), said("甲", { followUpIndex: 1 }), said("乙", { followUpIndex: 1 }), said("[對方沒有回覆]", { id: "_marker_2_1", role: "user" }), said("丙", { followUpIndex: 2 }), hers(), said("好"), said("丁", { followUpIndex: 1 })];
    assert.deepEqual(firsts(history), [["丁", 1], ["丙", 1], ["甲", 2]]);
});

test("收回的不列；貼圖、照片、語音只寫種類，網址不放；太長的截短；整段原文", () => {
    const p = (proactiveId: string, content: string, over = {}) => said(content, { proactiveId, ...over });
    const history = [
        p("a", "收回的整次", { isRetracted: true }),
        p("b", "收回的第一則", { isRetracted: true }), p("b", "剩下這則"),
        p("c", "", { mediaType: "image", mediaUrl: "https://pic.fake/1.png", mediaData: { label: "河堤" } }), p("c", "後面"),
        p("d", "看這個 https://web.fake/abc?x=1 好笑"),
        p("e", "一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十"),
        p("f", "", { mediaType: "tool_call" }),
    ];
    const text = usedOpeningsText(history);
    assert.equal(text, [
        "### 你前幾次主動開口的第一則（新到舊，都用過了）",
        "- 「一二三四五六七八九十一二三四五六七八九十一二三四…」，共 1 則",
        "- 「看這個 （連結） 好笑」，共 1 則",
        "- 第一則是照片，共 2 則",
        "- 「剩下這則」，共 1 則",
        "禁止再用同樣的開頭、順序和口頭禪。",
    ].join("\n"));
    assert.equal(usedOpeningsText([p("g", "先不要提的河堤")], words => words.includes("河堤")).split("\n")[1], "- 共 1 則");
});

test("只進主動的請求；一般回覆有沒有標記都逐字相同", async () => {
    const { id, sid } = newChar();
    const session = { id: sid, contactId: id, isGroup: false } as never;
    const at = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
    const base = [said("今天風很大", { createdAt: at(9) }), said("記得關窗", { createdAt: at(9) }), hers("好")].map(item => ({ ...item, sessionId: sid }));
    base[2].createdAt = at(8);
    const marked = base.map((item, i) => i < 2 ? { ...item, proactiveId: "x" } : item);
    const now = Date.now();
    const build = async (history: ChatMessage[], options: object) => (await buildChatPromptMessages(session, history, { now, ...options } as never)).llmMessages.map(message => String(message.content));
    const paths = [
        { appTags: ["chat", "text", "idle_wake"], timedWakeElapsedMinutes: 480 }, { appTags: ["chat", "text", "user_timed_wake"], timedWakeElapsedMinutes: 480 },
        { appTags: ["chat", "text", "timed_wake"], timedWakeElapsedMinutes: 480, timedWakeIntent: "聊聊" }, { appTags: ["chat", "text", "followup"], followUpCount: 1, followUpDelay: 60 },
    ];
    for (const options of paths) for (const where of [{ paceMarks: true }, { noLiveLocation: true }]) {
        const all = await build(marked, { ...options, ...where });
        assert.equal(all.filter(text => text.startsWith(TITLE)).length, 1);
        assert.ok(all.some(text => text.includes("- 「今天風很大」，共 2 則")));
        assert.deepEqual(all.filter(text => !text.startsWith(TITLE)), await build(base, { ...options, ...where }), "其他一個字都不變");
    }
    for (const appTags of [["chat", "text"], ["chat", "voice"], ["chat", "offline"]]) assert.deepEqual(await build(marked, { appTags }), await build(base, { appTags }));
});

test("本機發的冷場重連、固定時間、稍後聯絡：同一次的每則同一個標記，下一次的請求就看得到", async () => {
    const real = Date.now, g = globalThis as { document?: unknown };
    g.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
    try {
        for (const kind of ["idle", "user", "character"]) {
            const { id, sid } = newChar();
            pushChatMessage({ sessionId: sid, role: "user", content: "晚點聊", createdAt: new Date(real() - 5 * HOUR).toISOString() });
            if (kind === "idle") upsertIdleReconnectRule({ id: `rule_${id}`, sessionId: sid, characterId: id, intervalMinutes: 60, intent: "", consecutiveCount: 0, createdAt: real() } as never);
            else saveTimedWakeSchedule({ id: `wake_${id}`, sessionId: sid, characterId: id, fireAt: real() - 1000, createdAt: real() - HOUR, delayMinutes: 60, intent: "聊聊", source: kind } as never);
            setModel(() => "風停了\n\n剛剛還很大");
            startFollowUpService();
            Date.now = () => real() + 10 * 60_000;
            const mine = () => loadChatMessages(sid).filter(message => message.role === "assistant");
            for (let i = 0; i < 120 && mine().length < 2; i++) await wait(100);
            stopFollowUpService(); Date.now = real;
            assert.deepEqual(mine().map(message => message.content), ["風停了", "剛剛還很大"], kind);
            assert.ok(mine()[0].proactiveId, kind);
            assert.equal(mine()[0].proactiveId, mine()[1].proactiveId);
            assert.ok(!calls[0].includes(TITLE));
            assert.match(usedOpeningsText(loadChatMessages(sid)), /「風停了」，共 2 則/);
        }
    } finally { stopFollowUpService(); Date.now = real; delete g.document; }
});

test("雲端代發取回來的照種類標；代回的一般回覆、認不出來的不標；追發沿用原本的次數", async () => {
    assert.equal(cloudProactiveId({ id: "1", trigger_key: "idle:r:0+" }), "outbox_1");
    assert.equal(cloudProactiveId({ id: "2", trigger_key: null, meta: { idleReconnect: { ruleId: "r" } } }), "outbox_2");
    for (const trigger_key of [null, "reply:s", "followup:s:1", "periodcare:c:1", "shortcut:x"]) assert.equal(cloudProactiveId({ id: "3", trigger_key, meta: {} }), undefined);

    const { sid } = newChar(), url = "https://abcd.supabase.co", real = globalThis.fetch;
    (globalThis as { location?: unknown }).location ??= { origin: "http://local.test" };
    saveCloudBackupConfig({ ...DEFAULT_CLOUD_BACKUP_CONFIG, url, key: "test-key" });
    kvSet("personal_push_cloud_state_v1", JSON.stringify({ enabled: true, url, projectRef: "abcd", schemaVersion: 99 }));
    kvSet("push_account_subscribed_v1", JSON.stringify({ subscribed: true, checkedAt: Date.now() }));
    pushChatMessage({ sessionId: sid, role: "user", content: "早" });
    const row = (id: string, trigger_key: string, meta = {}) => ({ id, session_id: sid, trigger_key, raw_text: `${id}一\n\n${id}二`, meta: { sessionId: sid, ...meta }, created_at: new Date().toISOString() });
    let left = [row("冷場", "idle:r:0"), row("定時", "timedwake:w"), row("回覆", `reply:${sid}`), row("追", `followup:${sid}:1`, { followUpIndex: 1 })];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const ids = init?.body ? JSON.parse(String(init.body)).ids : null;
        if (ids) left = left.filter(item => !ids.includes(item.id));
        return new Response(JSON.stringify({ ok: true, entries: ids ? [] : left }), { status: 200 });
    }) as typeof fetch;
    try { await consumeServerOutbox({ force: true, rearmIdle: false }); } finally { globalThis.fetch = real; }
    const marks = loadChatMessages(sid).filter(message => message.role === "assistant").map(message => [message.content, message.proactiveId, message.followUpIndex]);
    assert.deepEqual(marks, [
        ["冷場一", "outbox_冷場", undefined], ["冷場二", "outbox_冷場", undefined], ["定時一", "outbox_定時", undefined], ["定時二", "outbox_定時", undefined],
        ["回覆一", undefined, undefined], ["回覆二", undefined, undefined], ["追一", undefined, 1], ["追二", undefined, 1],
    ]);
});

test("改過內容、存到一半被關掉再接回來：標記都還在", async () => {
    const { sid } = newChar();
    for (const content of ["風停了", "剛剛還很大"]) pushChatMessage({ sessionId: sid, role: "assistant", content, responseBatchId: "b1", proactiveId: "p1" });
    replaceResponseBatchWithParts(sid, "b1", [{ content: "風小了" }, { content: "真的" }], "風小了\n\n真的");
    assert.deepEqual(loadChatMessages(sid).map(message => [message.content, message.proactiveId]), [["風小了", "p1"], ["真的", "p1"]]);

    const { sid: other } = newChar(), receivedAt = Date.now() - 500;
    pushChatMessage({ sessionId: other, role: "assistant", content: "第一句", responseBatchId: "b2", proactiveId: "p2", createdAt: new Date(receivedAt).toISOString() });
    localStorage.setItem(`float_generation_journal_v1:chat:${other}#b2`, JSON.stringify({ key: `chat:${other}#b2`, kind: "chat", ownerId: other, startedAt: receivedAt, receivedAt, background: true, text: "第一句\n\n第二句", batch: { id: "b2", proactiveId: "p2" } }));
    await recoverInterruptedGenerations();
    assert.deepEqual(loadChatMessages(other).filter(message => message.role === "assistant").map(message => [message.content, message.proactiveId]), [["第一句", "p2"], ["第二句", "p2"]]);
});
