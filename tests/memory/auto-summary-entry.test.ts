// 自動整理從聊天入口真的會觸發：不自己加計數，走實際的回覆流程（原生工具開和關、連傳、通話小字、失敗、空白）。假模型。
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadChatMessages, pushChatMessage, takeSavedMessageCount } from "../../lib/chat-storage";
import { getEnabledTools, saveRestTools } from "../../lib/tool-storage";
import { getEventCounter, setLastSummarizedTimestamp } from "../../lib/memory-storage";
import { countPendingEvents } from "../../lib/memory-pending";
import { loadBackoff, SUMMARY_BACKOFF_KEY } from "../../lib/memory-backoff";
import { requestBackgroundChatReply } from "../../lib/follow-up-service";
import { settleChatMemory } from "../../lib/chat-memory-settle";
import { loadApiConfigs, saveApiConfigs } from "../../lib/settings-storage";
import { isSummarizing } from "../../lib/memory-summarizer";

type Sent = { tools: boolean; text: string };
let chats: Sent[] = [], sums: string[] = [];
let chatReply: () => object = () => ({ content: "好" });
let sumStatus = 200;
(globalThis as { fetch: unknown }).fetch = async (_url: string, init?: { body?: string }) => {
    const body = JSON.parse(init?.body ?? "{}");
    const text = JSON.stringify(body.messages ?? "");
    const reply = (message: object) => new Response(JSON.stringify({ choices: [{ message, finish_reason: "stop" }] }), { status: 200 });
    if (text.includes("事件記錄")) {
        sums.push(text);
        return sumStatus === 200 ? reply({ content: "[]" }) : new Response("err", { status: sumStatus });
    }
    chats.push({ tools: Boolean(body.tools?.length), text });
    return reply(chatReply());
};

const settle = async (id: string) => { for (let i = 0; i < 400 && (i < 3 || isSummarizing(id)); i += 1) await new Promise(r => setTimeout(r, 1)); };
function room(every: number, native: boolean, auto = true) {
    const { id, sid } = newChar({}, { autoSummarizeEnabled: auto, summarizationEventInterval: every });
    saveApiConfigs(loadApiConfigs().map(config => ({ ...config, enableNativeTools: native })));
    saveRestTools([{ id: "t1", name: "weather_now", description: "查天氣", enabled: true, method: "GET", url: "http://tool.test/w", parameterSchema: "{}", headers: [], createdAt: "", updatedAt: "" } as never]);
    assert.ok(getEnabledTools("chat").length > 0);
    takeSavedMessageCount(id, true);
    chats = []; sums = []; sumStatus = 200; chatReply = () => ({ content: "好" });
    return { id, sid };
}
const say = (sid: string, n: number, role = "user") => { for (let i = 0; i < n; i += 1) pushChatMessage({ sessionId: sid, role, content: `第${i}句` } as never); };
const replyOnce = async (id: string, sid: string) => { const result = await requestBackgroundChatReply(sid); await settle(id); return result; };

for (const native of [true, false]) test(`一問一答，原生工具${native ? "開" : "關"}：20、50、100 則滿的那一輪就整理，不早也不晚`, async () => {
    for (const every of [20, 50, 100]) {
        const { id, sid } = room(every, native);
        for (let round = 1; round <= every / 2; round += 1) {
            say(sid, 1);
            assert.equal((await replyOnce(id, sid)).ok, true);
            assert.equal(sums.length, round === every / 2 ? 1 : 0, `每 ${every} 則，第 ${round} 輪`);
        }
        assert.ok(chats.every(call => call.tools === native), "走的是要測的那條路");
        assert.equal(countPendingEvents(id), 0);
    }
});

for (const native of [true, false]) test(`連傳 47 則才回一次，原生工具${native ? "開" : "關"}：滿 50 的那一輪就整理`, async () => {
    const { id, sid } = room(50, native);
    say(sid, 1); await replyOnce(id, sid);
    say(sid, 47); assert.equal(sums.length, 0, "他還沒回，不整理");
    await replyOnce(id, sid);
    assert.equal(sums.length, 1);
    assert.equal(countPendingEvents(id), 0);
});

test("用到工具的一輪也只算一次、只看一次", async () => {
    const { id, sid } = room(20, true);
    let step = 0;
    chatReply = () => (step += 1) % 2 === 1
        ? { content: "我看一下", tool_calls: [{ id: `c${step}`, type: "function", function: { name: JSON.stringify(chats.at(-1)) && "weather_now", arguments: "{}" } }] }
        : { content: "外面在下雨" };
    let rounds = 0;
    while (sums.length === 0 && rounds < 12) { say(sid, 1); await replyOnce(id, sid); rounds += 1; }
    assert.ok(chats.length > rounds, "真的多跑了工具那一趟");
    assert.equal(sums.length, 1);
    assert.equal(countPendingEvents(id), 0);
    assert.ok(rounds <= 10);
});

test("已經積了 300 則：下一次回覆分批補，一批等一批，補完就停", async () => {
    const { id, sid } = room(100, true);
    say(sid, 4); setLastSummarizedTimestamp(id, loadChatMessages(sid).at(-1)!.createdAt);
    const base = Date.now() - 86_400_000;
    setLastSummarizedTimestamp(id, new Date(base).toISOString());
    for (let i = 0; i < 300; i += 1) pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content: `舊的${i}`, createdAt: new Date(base + (i + 1) * 1000).toISOString() } as never);
    takeSavedMessageCount(id, true); // 像重開過一樣
    let now = 0, most = 0;
    const plain = globalThis.fetch;
    (globalThis as { fetch: unknown }).fetch = async (url: string, init: { body: string }) => {
        if (!init.body.includes("事件記錄")) return plain(url, init as never);
        now += 1; most = Math.max(most, now);
        await new Promise(r => setTimeout(r, 2));
        now -= 1;
        return plain(url, init as never);
    };
    say(sid, 1); await replyOnce(id, sid);
    (globalThis as { fetch: unknown }).fetch = plain;
    process.stdout.write(`# 積 300 則：${sums.length} 次\n`);
    assert.ok(sums.length >= 2 && sums.length <= 4, String(sums.length));
    assert.equal(most, 1, "一次只送一個");
    assert.equal(countPendingEvents(id), 0);
    const used = sums.length;
    say(sid, 1); await replyOnce(id, sid);
    assert.equal(sums.length, used, "補完不再多打");
});

test("回覆失敗、空白時不算也不整理；下一次成功才一起算，不重複", async () => {
    const { id, sid } = room(20, true);
    say(sid, 25);
    const plain = globalThis.fetch;
    (globalThis as { fetch: unknown }).fetch = async () => new Response("err", { status: 400 });
    await replyOnce(id, sid);
    (globalThis as { fetch: unknown }).fetch = plain;
    assert.equal(sums.length, 0); assert.equal(getEventCounter(id), 0);
    chatReply = () => ({ content: "" });
    await replyOnce(id, sid);
    assert.equal(sums.length, 0); assert.equal(getEventCounter(id), 0);
    chatReply = () => ({ content: "好" });
    await replyOnce(id, sid);
    assert.equal(sums.length, 1);
    settleChatMemory(id); await settle(id);
    assert.equal(sums.length, 1, "收過尾再叫一次什麼都不做");
});

test("自動整理關著不打；整理失敗後冷卻中不再打", async () => {
    const off = room(20, true, false);
    say(off.sid, 40); await replyOnce(off.id, off.sid);
    assert.equal(sums.length, 0);
    const { id, sid } = room(20, true);
    sumStatus = 402;
    say(sid, 30); await replyOnce(id, sid);
    assert.equal(sums.length, 1);
    assert.equal(loadBackoff(SUMMARY_BACKOFF_KEY, id)!.failures, 1);
    for (let i = 0; i < 3; i += 1) { say(sid, 1); await replyOnce(id, sid); }
    assert.equal(sums.length, 1);
});

test("線下一輪算兩則，不用先有聊天回覆", async () => {
    const { id } = room(20, true);
    settleChatMemory(id, 2); await settle(id);
    assert.equal(getEventCounter(id), 2);
});

test("每個會存私聊回覆的地方都有收尾，引擎自己不再加", () => {
    const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
    assert.doesNotMatch(read("lib/chat-engine.ts"), /incrementEventCounter|maybeRunSummarization/);
    const room = read("components/chat/chat-room.tsx");
    assert.equal(room.match(/settleChatMemory\(session\.contactId\)/g)?.length, 2, "一般回覆、事件觸發的回覆");
    assert.equal(room.match(/settleChatMemory\(session\.contactId, 2\)/g)?.length, 2, "線下送出、線下重試");
    for (const path of ["components/chat/voice-call-screen.tsx", "components/chat/video-call-screen.tsx", "components/desktop-shell.tsx", "components/story/story-app-base.tsx",
        "lib/line-bridge.ts", "lib/weixin-bridge.ts", "lib/weixin-cloud-sync.ts", "lib/push-outbox-client.ts", "lib/generation-recovery.ts", "lib/custom-app-host-api.ts"]) {
        assert.match(read(path), /settle(?:Chat|Session)Memory\([^)]/, path);
    }
});
