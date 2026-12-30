// 私聊中低：送出請求那一段——停止不說成逾時、工具串流也套輸出規則、續寫判斷、不多花一次請求；語音、提示音、關推送失敗要說（假的網路，不打真的模型）
import { newChar } from "./helpers/memory-kit";
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as chat from "../../lib/chat-storage";
import { appendEmptyGenerateGuardMessage, generateOfflineChatCompletion, previewPromptPayload, sendLLMRequest, sendLLMToolRequest, sendLLMToolStreamRequest } from "../../lib/chat-engine";
import { installChatSoundListener } from "../../lib/chat-sound";
import { saveApiConfigs } from "../../lib/settings-storage";
import { playAudioBlobViaMediaElement, synthesizeSpeech } from "../../lib/tts-service";
import { localFn } from "./helpers/local-fn";

const cfg = () => ({ provider: "Custom", baseUrl: "https://private.test/v1", apiKey: "test-fixture", defaultModel: "test", id: "api1" }) as never;
const req = [{ role: "user" as const, content: "早" }];
const full = (content: string) => JSON.stringify({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] });
const net = (t: TestContext, ...bodies: string[]) => { let n = 0; t.mock.method(globalThis, "fetch", async () => new Response(bodies[Math.min(n++, bodies.length - 1)])); return () => n; };
const tick = () => new Promise(resolve => setImmediate(resolve));

test("她自己按停止：是停止，不說成等太久", async t => {
    const stop = new AbortController();
    t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => { stop.abort(); init.signal!.throwIfAborted(); });
    await assert.rejects(sendLLMRequest(cfg(), null, req, [], undefined, { signal: stop.signal }), { name: "AbortError" });
});

test("帶工具的串流也照她的輸出規則換字，跟一次收完的一樣", async t => {
    const rules = [{ rules: [{ placement: [2], findRegex: "草稿", replaceString: "晚安" }] }] as never;
    const tools = [{ name: "local", description: "test", parameters: { type: "object" } }] as never;
    net(t, full("草稿"), `data: ${JSON.stringify({ choices: [{ delta: { content: "草稿" } }] })}\n\ndata: [DONE]\n\n`);
    const plain = await sendLLMToolRequest(cfg(), null, req, tools, rules);
    assert.deepEqual([plain.content, (await sendLLMToolStreamRequest(cfg(), null, req, tools, rules)).content], ["晚安", "晚安"]);
});

test("她收回打錯的那句：前一句還在等回答，不當成要他自己往下講", () => {
    const { sid } = newChar();
    for (const content of ["明天幾點？", "打錯了"]) chat.pushChatMessage({ sessionId: sid, role: "user", content });
    chat.retractChatMessage(chat.loadChatMessages(sid)[1].id);
    const messages: never[] = [];
    appendEmptyGenerateGuardMessage(messages, { preventEmptyGenerateRambling: true } as never, chat.loadChatMessages(sid));
    assert.equal(messages.length, 0);
});

function rounds() {
    const { sid } = newChar();
    saveApiConfigs([cfg()]);
    for (const [i, content] of ["第一次", "追問一", "第二次", "追問二"].entries()) chat.pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content, followUpIndex: i % 2 ? 1 : undefined, createdAt: new Date(Date.now() - (4 - i) * 60_000).toISOString() } as never);
    return { session: chat.loadChatSessions()[0], history: chat.loadChatMessages(sid) };
}

test("追問的提示：安靜的秒數不是負的", async t => {
    net(t, full("晚安"));
    const { session, history } = rounds();
    const marks = JSON.stringify((await previewPromptPayload(session, history, { followUpCount: 2, noLiveLocation: true } as never)).messages).match(/距上次回覆已過約-?\d+秒/g) ?? [];
    assert.ok(marks.length > 0 && !marks.some(text => text.includes("-")), marks.join("、"));
});

test("線下正文是空的：不為了補摘要再多花一次請求", async t => {
    const count = net(t, full("<content></content>"));
    const { session, history } = rounds();
    await generateOfflineChatCompletion({ ...session, offlineSummaryRetry: true } as never, history).catch(() => undefined);
    assert.equal(count(), 1);
});

test("語音：回了空白或壞掉的音訊不算成功；換下一段時前一段會收尾", async t => {
    const speak = async (provider: string, payload: Response) => { t.mock.method(globalThis, "fetch", async () => payload); return synthesizeSpeech("好", { provider, apiKey: "local" } as never).catch(() => null); };
    assert.equal(await speak("OpenAI", new Response("")), null);
    assert.equal(await speak("Minimax", Response.json({ data: { audio: "ZZZZ" } })), null);
    assert.equal((await speak("Minimax", Response.json({ data: { audio: "00ff" } })))?.size, 2);
    const g = globalThis as { Audio?: unknown }, before = g.Audio;
    g.Audio = class { src = ""; setAttribute() {} removeAttribute() {} load() {} pause() {} async play() {} };
    const a = playAudioBlobViaMediaElement(new Blob(["A"])); await tick();
    const b = playAudioBlobViaMediaElement(new Blob(["B"])); b.abort(); await b.promise;
    try { assert.equal(await Promise.race([a.promise.then(() => true), tick().then(() => false)]), true); } finally { a.abort(); g.Audio = before; }
});

test("提示音第一則沒播出來：下一則還要響；播出來了同一段就只響一次", async () => {
    const g = globalThis as { Audio?: unknown }, before = g.Audio;
    for (const [works, expected] of [[false, 2], [true, 1]] as const) {
        const { sid } = newChar(), sessions = chat.loadChatSessions();
        sessions[0].sounds = { newMessage: { enabled: true, sourceType: "url", value: "https://example.invalid/a", notifyOncePerBurst: true } } as never;
        chat.saveChatSessions(sessions);
        let tries = 0;
        g.Audio = class { async play() { tries += 1; if (!works) throw new Error("被擋"); } };
        const off = installChatSoundListener();
        try { for (let i = 0; i < 2; i += 1) { chat.pushChatMessage({ sessionId: sid, role: "assistant", content: `回覆${i}` }); await tick(); await tick(); } } finally { off(); g.Audio = before; }
        assert.equal(tries, expected);
    }
});

test("關掉離線推送：兩邊都沒關成要說；有一邊成功就算關了", async () => {
    const off = (left: boolean, server: boolean) => {
        const subscription = { endpoint: "test", unsubscribe: async () => left };
        const registration = { pushManager: { getSubscription: async () => subscription } };
        return localFn("lib/push-client.ts", "disableOfflinePush", { getReadyRegistration: async () => registration, getPersonalPushRegistration: async () => null, isPersonalPushCloudActive: () => false, markAccountPushSubscribed() {}, fetch: async () => { if (!server) throw new Error("offline"); return new Response("{}"); } })();
    };
    assert.equal((await off(false, false)).ok, false);
    assert.equal((await off(true, false)).ok, true);
    assert.equal((await off(false, true)).ok, true);
});
