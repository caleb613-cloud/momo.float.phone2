// 查錯複驗：寫到一半的內容不能蓋掉、寄出或當成寫好
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";

let reply: { content: string; finish?: string } = { content: "" };
let sent: { messages: { role: string; content: string }[] }[] = [];
globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body ?? "{}")));
    return Response.json({ choices: [{ message: { role: "assistant", content: reply.content }, finish_reason: reply.finish ?? "stop" }] });
}) as typeof fetch;

const CHAR = "ck-zhou";
async function setup() {
    const { saveApiConfigs, saveBindingConfig, loadBindingConfig } = await import("../../lib/settings-storage");
    const { saveCharacters } = await import("../../lib/character-storage");
    saveApiConfigs([{ id: "a", name: "假", provider: "openai", apiKey: "x", baseUrl: "https://fake.local/v1", defaultModel: "m", preventEmptyGenerateRambling: true } as never]);
    const binding = loadBindingConfig();
    saveBindingConfig({ ...binding, globalDefaults: { ...binding.globalDefaults, apiConfigId: "a" } } as never);
    saveCharacters([{ id: CHAR, name: "周遠", persona: "工程師", personality: "" } as never]);
    sent = [];
}

test("現實橋：寫到一半只留讀得懂的部分，不交給後面的動作", async () => {
    await setup();
    const { saveBridgeRules, saveBridgeSettings, loadBridgeSettings } = await import("../../lib/reality-bridge/storage");
    const { processBridgeItem } = await import("../../lib/reality-bridge/engine");
    saveBridgeRules([{ id: "r1", name: "記帳", enabled: true, matchType: "*", process: { mode: "ai", prompt: "只留金額" }, actions: { broadcast: true } } as never]);
    saveBridgeSettings({ ...loadBridgeSettings(), broadcastToApps: true });
    const events: { processed?: string }[] = [];
    const listen = (event: Event) => events.push((event as CustomEvent).detail);
    window.addEventListener("reality-bridge-data", listen);
    reply = { content: "金額 50【備", finish: "length" };
    const entry = await processBridgeItem({ id: "i1", type: "刷卡", payload: "河堤咖啡 50 元", createdAt: new Date().toISOString() });
    window.removeEventListener("reality-bridge-data", listen);
    assert.equal(entry.processed, "金額 50");
    assert.match(entry.error ?? "", /沒寫完，後面的動作都沒有做/);
    assert.ok(events.every(event => !event.processed));
});

test("配角回覆：加框的 [評論] 留得住字", async () => {
    const { cleanNpcReply } = await import("../../lib/moments-engine");
    const { parseActionTags } = await import("../../lib/action-parser");
    const { unwrapModelFence } = await import("../../lib/model-wrap");
    const read = (raw: string) => cleanNpcReply(parseActionTags(unwrapModelFence(raw), { ignoreHeader: /^(?:評論|回覆\s+[^"\s].*)$/ }).cleanText);
    assert.equal(read("```\n[評論]快到了。[/評論]\n```"), "快到了。");
    assert.equal(read("[評論]快到了。"), "快到了。");
    assert.equal(read("[回覆 小晴]快到了。[/回覆]"), "快到了。");
    assert.equal(read("船剛靠岸，來吧。"), "船剛靠岸，來吧。");
});

test("好友申請：不接「繼續回覆一句」；一般續寫照舊", async () => {
    const { appendEmptyGenerateGuardMessage } = await import("../../lib/chat-engine");
    const config = { preventEmptyGenerateRambling: true } as never;
    const history = [{ role: "user", content: "嗨" }, { role: "system", content: "這是你第1次做出反應" }] as never;
    const add: never[] = [], normal: never[] = [];
    appendEmptyGenerateGuardMessage(add, config, history, ["chat", "add_friend"]);
    appendEmptyGenerateGuardMessage(normal, config, history, ["chat"]);
    assert.deepEqual([add.length, normal.length], [0, 1]);
});

test("思考翻譯：正常結束但停在半句的不存；完整的用存著的", async () => {
    await setup();
    const { translateReasoningText } = await import("../../lib/reasoning-translate");
    const source = "It rains outside, take that umbrella.";
    reply = { content: "外面下雨，記得帶那" };
    assert.equal((await translateReasoningText(source)).cut, true);
    reply = { content: "外面下雨，記得帶那把傘。" };
    assert.deepEqual(await translateReasoningText(source), { content: "外面下雨，記得帶那把傘。" });
    await translateReasoningText(source);
    assert.equal(sent.length, 2);
    reply = { content: "要帶傘" };
    assert.equal((await translateReasoningText("take umbrella")).cut, undefined, "原文沒有句尾標點就不判斷");
    reply = { content: "他說：「**好。**」" };
    assert.equal((await translateReasoningText("He said \"ok.\"")).cut, undefined);
});

test("在場：主持人追問的純文字拆掉外框", async () => {
    const { parseHostQuestion } = await import("../../lib/interview-magazine-engine");
    assert.equal(parseHostQuestion("```\n你最想念的是哪個港口？\n```")?.question, "你最想念的是哪個港口？");
    assert.equal(parseHostQuestion("```json\n{\"question\":\"哪裡？\"}\n```")?.question, "哪裡？");
});

test("手記：正文寫到一半標成沒寫完，存讀都留著；正文收好就不算", async () => {
    const { parseDiaryEntryContent } = await import("../../lib/diary-entry-utils");
    const { createDiaryEntry, loadDiaryEntries } = await import("../../lib/diary-entry-storage");
    const half = "{\"title\":\"回程\",\"body\":\"船出發了，我本來想跟他說";
    for (const known of [true, false]) assert.equal(parseDiaryEntryContent(half, known).cut, true);
    assert.equal(parseDiaryEntryContent("{\"title\":\"回程\",\"body\":\"船出發了。\",\"blocks\":[{\"type\":\"para", true).cut, undefined);
    assert.equal(parseDiaryEntryContent("{\"title\":\"回程\",\"body\":\"船出發了。\"}").cut, undefined);
    assert.equal(parseDiaryEntryContent("今天船出發了，我", true).cut, true);
    const draft = parseDiaryEntryContent(half, true);
    createDiaryEntry({ characterId: CHAR, characterName: "周遠", ...draft });
    assert.equal(loadDiaryEntries()[0].cut, true);
});

test("時光信：只有欄位名稱不寄出", async () => {
    const { parseLetterOutput } = await import("../../lib/future-letters");
    for (const tail of ["標題", "標", "【標題】", "寄達日"]) assert.equal(parseLetterOutput(`寄達日：2027-03-10\n${tail}`), null, tail);
    assert.equal(parseLetterOutput("寄達日：2027-03-10\n標題：港口\n我到了。")?.body, "我到了。");
});

test("查手機：每一頁重整只收到一半時保留原本的；原本是空的照收", async () => {
    await setup();
    const engine = await import("../../lib/checkphone-engine") as unknown as Record<string, (id: string, old: unknown) => Promise<{ payload: unknown; error?: string }>>;
    const names = Object.keys(engine).filter(name => /^generateCheckPhone(?!Manifest|AppBatch)/.test(name));
    assert.equal(names.length, 23);
    reply = { content: "半份內容", finish: "length" };
    for (const name of names) {
        const kept = await engine[name](CHAR, {});
        assert.equal(kept.payload, null, name);
        assert.match(kept.error ?? "", /先留著原本的內容/, name);
        assert.doesNotMatch((await engine[name](CHAR, null)).error ?? "", /先留著原本的內容/, name);
    }
    assert.equal(sent.length, names.length * 2, "沒有多送請求");
});

test("日曆：只排今天寫到一半，帶回沒排完的日期，不多送請求", async (t) => {
    await setup();
    const { generateTodayCalendarSchedule } = await import("../../lib/calendar-engine");
    // 固定在清晨：過了的時段不收，白天跑會跟著時鐘變
    const now = new Date(); now.setHours(5, 30, 0, 0);
    t.mock.timers.enable({ apis: ["Date"], now });
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const { getWeekdayLabel } = await import("../../lib/calendar-utils");
    reply = { content: `${date}|${getWeekdayLabel(date)}|08:00|08:30|家裡|🍞|吃早餐|有空|吐司\n${date}|${getWeekdayLabel(date)}|09:0`, finish: "length" };
    const result = await generateTodayCalendarSchedule("character", CHAR);
    assert.equal(result.success, true);
    assert.deepEqual(result.missingDates, [date]);
    assert.equal(result.items?.at(-1)?.endTime, "08:30");
    assert.equal(sent.length, 1);
});
