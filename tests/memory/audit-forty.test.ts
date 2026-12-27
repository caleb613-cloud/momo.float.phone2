// 總查錯：模型回空白、包程式碼框、沒照格式、寫到一半時，不能把不對的東西當成結果
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";

let reply: { content: string; finish?: string } = { content: "" };
let sent: { messages: { role: string; content: string }[] }[] = [];
globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body ?? "{}")));
    return Response.json({ choices: [{ message: { role: "assistant", content: reply.content }, finish_reason: reply.finish ?? "stop" }] });
}) as typeof fetch;

const PAYLOAD = "河堤咖啡 刷卡 180 元 末四碼 0000";

async function setup(withApi = true) {
    const { saveApiConfigs, saveBindingConfig, loadBindingConfig } = await import("../../lib/settings-storage");
    saveApiConfigs(withApi ? [{ id: "a", name: "假", provider: "openai", apiKey: "x", baseUrl: "https://fake.local/v1", defaultModel: "m", enableImageRecognition: false, enableImageGeneration: false } as never] : []);
    const binding = loadBindingConfig();
    saveBindingConfig({ ...binding, globalDefaults: { ...binding.globalDefaults, apiConfigId: withApi ? "a" : undefined } } as never);
    sent = [];
}

async function runBridge(prompt = "只留金額") {
    const { saveBridgeRules, saveBridgeSettings, loadBridgeSettings } = await import("../../lib/reality-bridge/storage");
    const { processBridgeItem } = await import("../../lib/reality-bridge/engine");
    saveBridgeRules([{ id: `r${Math.random()}`, name: "記帳", enabled: true, matchType: "*", process: { mode: "ai", prompt }, actions: { broadcast: true } } as never]);
    saveBridgeSettings({ ...loadBridgeSettings(), broadcastToApps: true });
    const events: { processed?: string }[] = [];
    const listen = (event: Event) => events.push((event as CustomEvent).detail);
    window.addEventListener("reality-bridge-data", listen);
    const entry = await processBridgeItem({ id: `i${Math.random()}`, type: "刷卡", payload: PAYLOAD, createdAt: new Date().toISOString() });
    window.removeEventListener("reality-bridge-data", listen);
    return { entry, events };
}

test("現實橋：AI 回空白或沒有 API 就停下來，不把原文當成加工結果", async () => {
    for (const api of [true, false]) {
        await setup(api);
        reply = { content: "   " };
        const { entry, events } = await runBridge();
        assert.ok(entry.error?.includes("後面的動作都沒有做"), entry.error);
        assert.equal(entry.processed, undefined);
        assert.ok(events.every(event => !event.processed), "原文不能放進 processed");
    }
});

test("現實橋：去掉外層程式碼框、寫到一半有標示、{payload} 不重複附資料", async () => {
    await setup();
    reply = { content: "```\n180 元\n```" };
    assert.equal((await runBridge()).entry.processed, "180 元");
    reply = { content: "180", finish: "length" };
    assert.ok((await runBridge("從 {payload} 留下金額")).entry.actions.includes("加工結果沒寫完"));
    const user = sent.at(-1)!.messages.at(-1)!.content;
    assert.equal(user.split(PAYLOAD).length - 1, 1);
});

test("好友申請：明確寫 [新增好友] 才建立", async () => {
    const { parseAddFriendResponse } = await import("../../lib/friend-request-engine");
    assert.deepEqual(parseAddFriendResponse("[新增好友]能再和你聊聊嗎？"), { action: "add", message: "能再和你聊聊嗎？" });
    assert.equal(parseAddFriendResponse("```\n[新增好友]再聊聊？\n```").message, "再聊聊？");
    for (const text of ["現在在碼頭。", "放棄", "[新增好友]", "我不會放棄的，等妳消氣。"]) assert.equal(parseAddFriendResponse(text).action, "abandon", text);
});

test("思考翻譯：要台灣繁體；寫到一半的不進快取，再按一次會重翻", async () => {
    await setup();
    const { translateReasoningText } = await import("../../lib/reasoning-translate");
    reply = { content: "外面下雨，記得帶那", finish: "length" };
    assert.deepEqual(await translateReasoningText("It rains."), { content: "外面下雨，記得帶那", cut: true });
    reply = { content: "外面下雨，記得帶那把傘。" };
    assert.deepEqual(await translateReasoningText("It rains."), { content: "外面下雨，記得帶那把傘。" });
    await translateReasoningText("It rains.");
    assert.equal(sent.length, 2, "寫完整的才用快取");
    const prompt = sent[0].messages[0].content;
    assert.ok(prompt.includes("台灣繁體中文") && !prompt.includes("簡體中文"));
});

test("簡量人設：外層程式碼框拆掉、要求台灣繁體", async () => {
    await setup();
    const { generateBriefPersonaText } = await import("../../lib/brief-persona");
    reply = { content: "```\n說話簡短，個性冷靜。\n```" };
    assert.equal(await generateBriefPersonaText({ id: "c", name: "周遠", persona: "工程師" } as never), "說話簡短，個性冷靜。");
    assert.ok(sent[0].messages[0].content.includes("台灣繁體中文"));
});

test("在場：存著舊出廠提示詞的換成修正過的，自己改過的不動", async () => {
    const types = await import("../../lib/interview-magazine-types");
    const store = await import("../../lib/interview-magazine-storage");
    assert.ok(types.INTERVIEW_MAGAZINE_MISCONVERTED_HOST_PROMPT.includes("採訪物件") && types.INTERVIEW_MAGAZINE_DEFAULT_HOST_PROMPT.includes("採訪對象"));
    store.saveInterviewHostPrompt(types.INTERVIEW_MAGAZINE_MISCONVERTED_HOST_PROMPT);
    store.saveInterviewMemoryPrompt(types.INTERVIEW_MAGAZINE_MISCONVERTED_MEMORY_PROMPT);
    assert.equal(store.loadInterviewHostPrompt(), types.INTERVIEW_MAGAZINE_DEFAULT_HOST_PROMPT);
    assert.equal(store.loadInterviewMemoryPrompt(), types.INTERVIEW_MAGAZINE_DEFAULT_MEMORY_PROMPT);
    store.saveInterviewHostPrompt("我自己寫的，採訪物件是大家");
    assert.equal(store.loadInterviewHostPrompt(), "我自己寫的，採訪物件是大家");
});
