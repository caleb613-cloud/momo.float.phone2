// 語音：語音條跟電話送的一樣、舊語音不重做；劇情同一段同一個人連著說的一起唸；提示詞各只加一次。
import "./helpers/env";
import { mountFile } from "./helpers/mount-file";
import test from "node:test";
import assert from "node:assert/strict";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StoryHtmlRenderer } from "../../components/ui/story-html-renderer";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { adaptPresetFactoryText, GROUP_VOICE_FORMAT, PRIVATE_VOICE_FORMAT, STORY_DIALOGUE_LINE, VN_DIALOGUE_LINE } from "../../lib/preset-factory-compat";
import { splitBilingualText } from "../../lib/bilingual-text";
import { groupVoiceQuotes, storySpeechText, STORY_VOICE_GROUP_MAX } from "../../lib/story-voice-groups";
import { joinSpeechPieces, synthesizeSpeech } from "../../lib/tts-service";
import { stripVoiceTone, voiceDelivery } from "../../lib/voice-tone";

(globalThis as { React?: unknown }).React = React;
const sent: any[] = [];
globalThis.fetch = (async (url: string, init: { body: string }) => { sent.push({ url, ...JSON.parse(init.body) }); return url.includes("audio/speech") ? new Response(new Blob(["a"])) : Response.json({ data: { audio: "00ff" } }); }) as never;
const config = (over = {}): any => ({ id: "v", provider: "Minimax", apiKey: "k", baseUrl: "http://tts.test/v1", model: "speech-02-hd", defaultVoice: "someone", speechSpeed: 1.1, speechPitch: -1, languageBoost: "auto", enableTTS: true, ...over });
const tick = () => new Promise(resolve => setTimeout(resolve, 20));

// ── 語音條 ──
(globalThis as any).FileReader = class { result = ""; onload = () => {}; readAsDataURL() { this.result = "data:audio/mpeg;base64,AP8="; queueMicrotask(() => this.onload()); } };
async function tapVoice(mediaData: Record<string, unknown>, mediaUrl?: string) {
    const played: string[] = [], saved: unknown[][] = [];
    const audio = class { onended: any; constructor(public src: string) { played.push(src); } play() { return Promise.resolve(); } pause() {} removeAttribute() {} load() {} };
    const view = mountFile("components/chat/message-bubble.tsx", "VoiceMessageBubble", {
        "@/lib/bilingual-text": { splitBilingualText }, "@/lib/voice-tone": { voiceDelivery, stripVoiceTone }, "@/lib/tts-service": { resolveVoiceConfig: () => config(), synthesizeSpeech },
        "@/lib/chat-storage": { persistMessageVoiceAudio: async (...args: unknown[]) => { saved.push(args); } },
    }, { Audio: audio });
    const msg = { id: `m${Math.random()}`, role: "assistant", mediaUrl, mediaData };
    view.render({ msg, characterId: "c" }).find(node => node.props.className === "voice-msg-bubble")!.props.onClick();
    await tick();
    return { played, saved };
}

test("語音條和電話：同一句送給 MiniMax 的每個欄位都一樣，不帶情緒", async () => {
    sent.length = 0;
    await tapVoice({ label: "妳到家了沒，我剛下班" });
    // 電話：synthesizeSpeech(speechText, voiceConfig)
    await synthesizeSpeech("妳到家了沒，我剛下班", config());
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[0], sent[1]);
    assert.deepEqual(sent[0].voice_setting, { voice_id: "someone", speed: 1.1, vol: 1, pitch: -1 });
    if (process.env.SHOW) process.stdout.write(JSON.stringify(sent[0], null, 1) + "\n");
});

test("neutral 一律不送；自訂 App 指定的其他情緒照舊", async () => {
    for (const [emotion, want] of [["neutral", undefined], [" Neutral ", undefined], ["happy", "happy"], ["Sad", "sad"], ["fluent", "fluent"], ["亂寫", undefined], ["", undefined]] as const) {
        sent.length = 0; await synthesizeSpeech("好", config(), { emotion });
        assert.equal(sent[0].voice_setting.emotion, want, emotion);
    }
});

test("已經合成好的舊語音條：記著哪種情緒都直接放，不發請求；文字改過才重做", async () => {
    for (const synthesizedEmotion of ["neutral", "happy", "calm", undefined]) {
        sent.length = 0;
        const { played } = await tapVoice({ label: "晚安", synthesizedFromText: "晚安", ...(synthesizedEmotion ? { synthesizedEmotion } : {}) }, "data:old");
        assert.equal(sent.length, 0, String(synthesizedEmotion)); assert.deepEqual(played, ["data:old"]);
    }
    sent.length = 0;
    const { saved } = await tapVoice({ label: "晚安，早點睡", synthesizedFromText: "晚安", synthesizedEmotion: "neutral" }, "data:old");
    assert.equal(sent.length, 1); assert.equal(saved[0][2], "晚安，早點睡"); assert.equal(saved[0].length, 3, "不再存情緒");
});

// ── 劇情 ──
const NAMES = { character: "周遠", user: "小滿", userPronoun: "她" };
const groups = (text: string, names = NAMES) => {
    const quotes = [...text.matchAll(/「([^」]+)」/g)].map(match => ({ start: match.index, end: match.index + match[0].length, text: match[1] }));
    const ids = groupVoiceQuotes(text, quotes, names);
    return ids.reduce<string[][]>((out, id, i) => { (out[id] ??= []).push(quotes[i].text); return out; }, []);
};

test("劇情分組：同一段同一個人連著說的一組，中間的旁白不唸", () => {
    assert.deepEqual(groups("「冷嗎。」他把外套遞過去，「先穿著。」停了停，又說：「別逞強。」"), [["冷嗎。", "先穿著。", "別逞強。"]]);
    assert.deepEqual(groups("周遠抬起頭。「來了？」他低聲說。「坐。」"), [["來了？", "坐。"]]);
    assert.deepEqual(groups("「好。」「走吧。」"), [["好。", "走吧。"]]);
    assert.deepEqual(groups("「我不知道。」他沒有看她，「真的。」"), [["我不知道。", "真的。"]]);
});

test("劇情分組：換段、換行、換人、中間有別人說話就分開", () => {
    assert.deepEqual(groups("「冷嗎。」\n\n「先穿著。」"), [["冷嗎。"], ["先穿著。"]]);
    assert.deepEqual(groups("「冷嗎。」\n「先穿著。」"), [["冷嗎。"], ["先穿著。"]]);
    assert.deepEqual(groups("「冷嗎？」他問。「不冷。」她說。"), [["冷嗎？"], ["不冷。"]]);
    assert.deepEqual(groups("「冷嗎？」她搖頭。「那就好。」"), [["冷嗎？"], ["那就好。"]], "看不出誰在說就分開");
    assert.deepEqual(groups("「冷嗎？」他問。「不冷。」小滿說。「真的？」他笑了。"), [["冷嗎？"], ["不冷。"], ["真的？"]]);
    assert.deepEqual(groups("「兩碗。」老闆說道，「馬上來。」"), [["兩碗。"], ["馬上來。"]]);
    assert.deepEqual(groups("「我來。」她說，把袖子捲起來。「你坐著。」"), [["我來。", "你坐著。"]], "她自己連著說的也算一組");
    assert.deepEqual(groups("「再等等。」他說。「好咧。」老闆喊。"), [["再等等。"], ["好咧。"]]);
});

test("劇情分組：太長就分組，一個字都沒少", () => {
    const line = "話".repeat(90), text = Array.from({ length: 5 }, () => `「${line}」`).join("他頓了頓，");
    const list = groups(text);
    assert.deepEqual(list.map(item => item.length), [3, 2]);
    assert.ok(list.every(item => item.join("").length <= STORY_VOICE_GROUP_MAX));
    assert.equal(list.flat().join("").length, 450);
    assert.deepEqual(groups(`「${"長".repeat(400)}」「好。」`).map(item => item.length), [1, 1]);
});

test("停頓標記只給 MiniMax，只放在兩段有字的中間；其他用換行", async () => {
    assert.equal(joinSpeechPieces(["冷嗎。", "先穿著。"], "Minimax"), "冷嗎。<#0.5#>先穿著。");
    assert.equal(joinSpeechPieces(["……", "先穿著。", "……", "走。"], "Minimax"), "……先穿著。……<#0.5#>走。");
    assert.equal(joinSpeechPieces(["只有一句。"], "Minimax"), "只有一句。");
    sent.length = 0;
    await synthesizeSpeech(["冷嗎。", "先穿著。"], config());
    await synthesizeSpeech(["冷嗎。", "先穿著。"], config({ provider: "OpenAI" }));
    assert.equal(sent[0].text, "冷嗎。<#0.5#>先穿著。"); assert.equal(sent[1].input, "冷嗎。\n先穿著。");
    if (process.env.SHOW) process.stdout.write(JSON.stringify(sent[0], null, 1) + "\n");
});

test("送去唸的字：不唸畫面用的標記和譯文", () => {
    assert.equal(storySpeechText("**別**走，~真的~<b>不</b>行"), "別走，真的不行");
    assert.equal(storySpeechText("好啦~"), "好啦~");
    assert.equal(storySpeechText("Stay here.|留下來。"), "Stay here.");
});

test("劇情畫面：每句都有自己的按鈕，同一組記同一個編號；沒開語音時跟以前一樣", () => {
    const html = (voice: boolean) => renderToStaticMarkup(createElement(StoryHtmlRenderer, { content: "「冷嗎。」他把外套遞過去，「先穿著。」\n\n「不冷。」她說。\n\n⌈老闆：來一碗？⌋", messageId: "m", ...(voice ? { onVoicePlay() {}, voiceCharacter: "周遠", voiceUser: "小滿", voiceUserPronoun: "她" } : {}) }));
    const ids = (name: string) => [...html(true).matchAll(new RegExp(`data-story-voice-${name}="([^"]+)"`, "g"))].map(match => match[1]);
    assert.deepEqual(ids("group"), ["m:md:0:0", "m:md:0:0", "m:md:0:2", "m:md:0:3"]);
    assert.deepEqual(ids("segment"), ids("play")); assert.equal(new Set(ids("segment")).size, 4);
    assert.ok(!html(false).includes("data-story-voice"));
});

// ── 提示詞 ──
const entry = (id: string) => createBuiltinPreset().prompts.find((item: { identifier: string }) => item.identifier === id)!.content as string;
const count = (text: string, part: string) => text.split(part).length - 1;

test("提示詞：語音條、劇情、漫卷的新規則各只有一次；存著舊原文的也換得到，改過的不動", () => {
    for (const [id, line, legacyEnd] of [["chat_output_format", PRIVATE_VOICE_FORMAT, "動作描寫）"], ["group_chat_format", GROUP_VOICE_FORMAT, "動作描寫）"], ["story_output_format", STORY_DIALOGUE_LINE, "自然流暢"], ["vn_output_format", VN_DIALOGUE_LINE, "旁白幀"]]) {
        const fresh = entry(id), legacyLine = line.slice(0, line.indexOf(legacyEnd) + legacyEnd.length), added = line.slice(legacyLine.length);
        assert.ok(added.includes("禁止")); assert.doesNotMatch(added, /例如|像是|比如/);
        assert.equal(count(adaptPresetFactoryText(fresh), added), 1, id);
        const old = fresh.replace(line, legacyLine);
        assert.equal(adaptPresetFactoryText(old), adaptPresetFactoryText(fresh), `${id} 舊副本`);
        const mine = old.replace(legacyLine, `${legacyLine}（我自己加的）`);
        assert.equal(count(adaptPresetFactoryText(mine), added), 0, `${id} 改過的不動`);
        if (process.env.SHOW) process.stdout.write(`${id}\n${line}\n`);
    }
});

test("真的組出來的提示詞：線上、劇情、漫卷各只有一次；電話不帶語音條那句", async () => {
    const { assemblePromptPayload } = await import("../../lib/llm-prompt-assembler");
    const { createCharacter } = await import("../../lib/character-storage");
    const character = { ...createCharacter({ name: "周遠", persona: "寡言", avatar: null, tags: [] } as never), id: "vn1" };
    const whole = (appId: string, appTags: string[]) => assemblePromptPayload({ character, history: [], preset: createBuiltinPreset(), worldBooks: [], regexes: [], userIdentity: null, appId, appTags } as never)
        .map((item: { content: unknown }) => String(item.content)).join("\n");
    const voice = "照講電話的樣子說", talk = "對白要像真的說出口的話", keep = "只寫說出口的話，禁止任何形式的動作描寫";
    const chat = whole("chat", ["chat", "text"]);
    assert.deepEqual([count(chat, voice), count(chat, keep), count(chat, talk)], [1, 1, 0]);
    assert.ok(chat.includes("照周遠的個性和當下心情"));
    for (const app of ["story", "vn"]) { const text = whole(app, [app]); assert.deepEqual([count(text, talk), count(text, voice)], [1, 0], app); }
    assert.equal(count(whole("chat", ["chat", "voice"]), voice), 0);
});

test("點哪一句都拿到整組；播下一句照組走，每句只出現一次", async () => {
    const { readStoryVoiceSegments } = await import("../../lib/story-voice-groups");
    const span = (group: string, text: string, speaker?: string) => ({ dataset: { storyVoiceGroup: group, storyVoiceText: encodeURIComponent(text), ...(speaker ? { storyVoiceSpeaker: encodeURIComponent(speaker) } : {}) } });
    const root = { querySelectorAll: () => [span("g0", "冷嗎。"), span("g0", "先穿著。"), span("g2", "不冷。"), span("g3", "來一碗？", "老闆")] } as never;
    assert.deepEqual(readStoryVoiceSegments(root, "g0"), [{ id: "g0", pieces: ["冷嗎。", "先穿著。"] }]);
    assert.deepEqual(readStoryVoiceSegments(root).map(item => [item.id, item.pieces.length, item.speaker]), [["g0", 2, undefined], ["g2", 1, undefined], ["g3", 1, "老闆"]]);
});
