// 語音條直接用他這次寫的字：聊天 API 只叫一次；「只限語音」的世界書、怎麼唸，回她那次就帶，各一份
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { newChar } from "./helpers/memory-kit";
import { localFn } from "./helpers/local-fn";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { isVoiceBookNote } from "../../lib/voice-books";
import { loadChatSessions, pushChatMessage, loadChatMessages, getChatMessagePreview, type ChatMessage } from "../../lib/chat-storage";
import { loadBindingConfig, saveBindingConfig, saveVoiceConfigs, saveWorldBooks } from "../../lib/settings-storage";
import { asksForTone, takeToneMarks, voiceDelivery, withVoiceTone, stripVoiceTone } from "../../lib/voice-tone";
import { cleanStreamText } from "../../lib/stream-preview";
import { parseAIResponse } from "../../lib/rich-message-parser";

const reply = { appTags: ["chat", "text"], paceMarks: true };
function setup(enableTTS: boolean | null) {
    const { id, sid } = newChar();
    saveVoiceConfigs(enableTTS === null ? [] : [{ id: "v", name: "v", provider: "Minimax", model: "speech-2.8-hd", apiKey: "k", enableTTS }] as never);
    saveWorldBooks([{ id: "wv", name: "聲音", createdAt: "", updatedAt: "", entries: [{ uid: "1", key: "", content: "講話尾音輕一點。", comment: "", constant: true, disable: false, position: "after_char", insertion_order: 50, scenes: ["voice"] }] }] as never);
    const binding = loadBindingConfig(); saveBindingConfig({ ...binding, characterBindings: [], globalDefaults: { ...binding.globalDefaults, voiceConfigId: "v", worldBookIds: ["wv"] } });
    const history = [{ id: "1", sessionId: sid, role: "user", content: "在嗎", status: "sent", createdAt: new Date().toISOString() }];
    return { id, sid, sent: async (options: object) => (await buildChatPromptMessages(loadChatSessions().find(s => s.id === sid)!, history as never, options as never)).llmMessages };
}
const count = (messages: { content: unknown }[], part: string) => messages.map(m => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n").split(part).length - 1;

test("開了語音、回她那次：語音世界書和怎麼唸各只有一份，寫明不影響打字", async () => {
    const messages = await setup(true).sent(reply);
    assert.equal(count(messages, "講話尾音輕一點。"), 1); assert.equal(messages.filter(isVoiceBookNote).length, 1);
    assert.equal(count(messages, "### 語音怎麼唸"), 1); assert.ok(asksForTone(messages));
    assert.ok(messages.some(m => isVoiceBookNote(m) && String(m.content).includes("禁止因此改變打字訊息的用字、語氣和則數")));
});

test("沒開語音：一個字都沒多；線下、通話、LINE 沒有這兩段", async () => {
    for (const enable of [false, null]) {
        const { sent } = setup(enable), messages = await sent(reply);
        assert.deepEqual([count(messages, "講話尾音輕一點。"), count(messages, "### 語音怎麼唸")], [0, 0]);
    }
    for (const tags of [["chat", "offline"], ["chat", "voice"]]) { const m = await setup(true).sent({ ...reply, appTags: tags }); assert.deepEqual([m.filter(isVoiceBookNote).length, count(m, "### 語音怎麼唸")], [0, 0], tags.join()); }
    const line = await setup(true).sent({ appTags: ["chat", "text"] }); assert.equal(count(line, "### 語音怎麼唸"), 0);
    const auto = await setup(true).sent({ appTags: ["chat", "text", "followup"], paceMarks: true, followUpAuto: true, followUpCount: 1 }); assert.equal(auto.filter(isVoiceBookNote).length, 1, "他主動傳的照舊一份");
});

test("送雲端的那份：兩段都拿掉", () => {
    const code = readFileSync("lib/chat-engine.ts", "utf8").split("\n").find(line => line.startsWith("const withoutLetterOffer"))!;
    assert.ok(code.includes("isVoiceBookNote") && code.includes("isToneRule"));
});

test("真的跑聊天室存回覆那段：聊天 API 不再多叫，語音條就是他寫的字；標記不在畫面、通知、清單、給模型的歷史", async () => {
    const { sid } = setup(true), calls: unknown[] = [], notices: string[] = [], onScreen: ChatMessage[] = [];
    const raw = "到家了\n\n[語音條:{溫柔、慢}外面風好大{停}你早點睡(sighs)]\n\n{溫柔}我先去洗澡";
    const text = takeToneMarks(raw, { debugSessionId: sid, appId: "chat", appTags: ["chat", "text"] }, true);
    const code = readFileSync("components/chat/chat-room.tsx", "utf8"), names = new Set(code.match(/\b[A-Za-z_$][\w$]*\b/g));
    const session = loadChatSessions().find(s => s.id === sid);
    const known: Record<string, unknown> = {
        session, parseAIResponse, withVoiceTone, pushChatMessage, loadChatMessages, character: { name: "周遠" }, userIdentity: null, customStatusActive: false,
        generateChatCompletion: async (...args: unknown[]) => { calls.push(args); return "x"; }, throwIfGenerationStopped() { }, createResponseBatchId: () => "b", stripInvalidStickerParts: (p: unknown) => p,
        buildAssistantMessageDraft: (_: unknown, draft: unknown) => draft, isPendingChatGeneratedImageMessage: () => false, canCarryFoldedPanel: () => true, isCallPart: () => false, mayRing: () => false, rawWithoutCall: (t: string) => t,
        getLatestCharacterStateValues: () => [], isRepeatedInnerThought: () => false, requestAutoScheduleSoon() { }, noticeText: (t: string) => t, tellReopenedRoom() { }, setMessages: (f: (l: ChatMessage[]) => ChatMessage[]) => onScreen.splice(0, onScreen.length, ...f([...onScreen])),
        dispatchChatMessageNotice: (n: { body: string }) => notices.push(n.body), sendBrowserNotification: (_: string, n: { body: string }) => notices.push(n.body), startReveal: () => ({ wait: async () => { }, skip: new AbortController().signal, batch() { }, end() { } }),
    };
    const run = localFn("components/chat/chat-room.tsx", "splitAndSaveAIMessages", Object.fromEntries([...names].filter(n => n in known).map(n => [n, known[n]])));
    await run(text);
    const saved = loadChatMessages(sid).filter(m => m.role === "assistant"), voice = saved.find(m => m.mediaType === "audio")!;
    assert.equal(calls.length, 0); assert.deepEqual(saved.map(m => m.mediaType ?? m.content), ["到家了", "audio", "我先去洗澡"]);
    assert.equal(voice.mediaData!.label, "外面風好大你早點睡"); assert.equal(stripVoiceTone(voice.mediaData!.voiceTone!), voice.mediaData!.label);
    assert.match(voiceDelivery(voice.mediaData!.label!, voice.mediaData!.voiceTone, { provider: "Minimax", model: "speech-2.8-hd" } as never).text, /sighs/, "合成時還是照標的唸");
    for (const seen of [...notices, ...onScreen.map(m => `${m.content}${m.mediaData?.label ?? ""}${m.rawResponseText}`), ...saved.map(getChatMessagePreview)]) assert.doesNotMatch(seen, /[{}]|sighs/);
    const { llmMessages } = await buildChatPromptMessages(session!, loadChatMessages(sid), { appTags: ["chat", "text"] } as never); assert.doesNotMatch(JSON.stringify(llmMessages.slice(1)), /\{溫柔|\(sighs\)/);
});

test("邊收邊顯示：寫到一半的標記也不露出來", () => {
    for (const text of ["{溫柔}好啊", "好啊{溫", "好啊{溫柔、慢}", "[語音條:{溫柔}外面"]) assert.doesNotMatch(cleanStreamText(text), /[{}]|溫/, text);
});

test("第二次生成的程式都拿掉了", () => {
    assert.doesNotMatch(readFileSync("components/chat/chat-room.tsx", "utf8"), /regenerateVoiceMessageLabel|voiceRegenTasks|extractVoiceSpokenText|VOICE_REGEN_TIMEOUT_MS|publishVoiceRegenerated/);
});
