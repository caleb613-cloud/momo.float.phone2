// 語音語氣：旁白寫明了才帶情緒，看不準就不指定；聲音設定跟電話同一份；語音條照講電話的樣子重寫
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StoryHtmlRenderer } from "../../components/ui/story-html-renderer";
import { synthesizeCustomAppSpeech } from "../../lib/custom-app-host-api";
import { loadBindingConfig, saveBindingConfig, saveVoiceConfigs } from "../../lib/settings-storage";
import { groupVoiceQuotes, readStoryVoiceSegments } from "../../lib/story-voice-groups";
import { resolveVoiceConfig, synthesizeSpeech } from "../../lib/tts-service";
import { buildToneRule, takeSpokenTone } from "../../lib/voice-tone";
import { frameVoiceEmotion, quoteVoiceEmotions } from "../../lib/voice-emotion";
import { parseVnResponse } from "../../lib/vn-parser";
import { loadChatMessages, loadChatSessions } from "../../lib/chat-storage";
import { localFn } from "./helpers/local-fn";

(globalThis as any).React = React;
const said = (text: string) => {
    const quotes = [...text.matchAll(/「([^」]+)」/g)].map(match => ({ start: match.index, end: match.index + match[0].length, text: match[1] }));
    return quoteVoiceEmotions(text, quotes, groupVoiceQuotes(text, quotes, { character: "周遠", user: "小滿", userPronoun: "她" })).map(item => item ?? "-").join();
};

test("劇情：緊貼著對白、寫明怎麼說的才帶", () => {
    for (const [text, want] of [
        ["「出去！」他生氣地說。", "angry"], ["他怒吼：「出去！」", "angry"], ["「出去。」他的聲音裡帶著怒意。", "angry"], ["「別走。」周遠哽咽著說。", "sad"],
        ["他害怕地問：「誰？」", "fearful"], ["「你怎麼來了？」他驚訝地問。", "surprised"], ["他大笑著說：「贏了！」", "happy"], ["他壓低聲音說：「別動。」", "whisper"], ["「別動。」他湊到她耳邊說。", "whisper"],
        ["他沉默了很久。他怒聲說：「出去。」", "angry"],
    ]) assert.equal(said(text), want, text);
});

test("劇情：看不準的都不指定", () => {
    for (const text of [
        "「好啦。」他笑著說。", "「過來。」他低聲說。", "「早點睡。」他輕聲說。", "「早。」他平靜地說。", "「嗯。」他說。", "「嗯。」",
        "「沒事。」他沒有生氣，只是說。", "「哼。」他假裝生氣地說。", "「我很好。」他忍著哽咽說。", "「好。」他像是很高興地說。", "「你贏了。」他開玩笑，生氣地說。",
        "「走吧。」他生氣地摔了門。", "「妳生氣了？」他問。", "「好。」他知道她生氣，她說過的。", "「好。」\n他生氣地說起昨天的事。", "「好。」他走到窗邊。他生氣地說了什麼，聽不清楚。",
        "「出去。」他怒聲說，聲音哽咽。",
    ]) assert.match(said(text), /^[-,]+$/, text);
    assert.equal(said("「好。」她說。周遠怒聲說：「出去。」"), "-,angry", "用冒號帶出來的是下一句");
});

test("劇情：一組只唸一次，第一句寫明、其他沒寫別的才整組帶；分組不變", () => {
    assert.equal(said("「出去。」他怒聲說，「別再來了。」"), "angry,angry");
    assert.equal(said("「早。」他說，「出去！」他怒吼。"), "-,-");
    assert.equal(said("「出去！」他怒吼，「我……」他哽咽著說。"), "-,-");
    assert.equal(said("「出去！」他怒吼。\n\n「好。」"), "angry,-");
});

test("劇情畫面：記在那一組上，播的時候拿得到；沒寫明的跟以前一字不差", () => {
    const html = (content: string) => renderToStaticMarkup(createElement(StoryHtmlRenderer as any, { content, messageId: "m", onVoicePlay() {}, voiceCharacter: "周遠", voiceUser: "小滿", voiceUserPronoun: "她" }));
    const read = (content: string) => readStoryVoiceSegments({ querySelectorAll: () => [...html(content).matchAll(/<span class="story-voice-segment[^>]*>/g)].map(tag => ({ dataset: Object.fromEntries([...tag[0].matchAll(/data-story-voice-(\w)(\w*)="([^"]*)"/g)].map(m => [`storyVoice${m[1].toUpperCase()}${m[2]}`, m[3]])) })) } as never);
    assert.deepEqual(read("「出去。」他怒聲說，「別再來了。」").map(item => [item.pieces, item.emotion]), [[["出去。", "別再來了。"], "angry"]]);
    assert.equal(read("「嗯。」他笑著說。")[0].emotion, undefined);
    assert.ok(!html("「嗯。」他笑著說。").includes("voice-emotion"));
});

test("漫卷：看前面緊接的那幕旁白，要是在說這個人；別人、她、隔了一幕的都不算", () => {
    const run = (lines: string, pronoun = "她") => {
        const frames = parseVnResponse(`<content><scene bg="家" sprite="周遠/生氣">\n${lines}\n</scene></content>`).frames.map((frame, i) => ({ ...frame, sourceMessageId: "m", sourceFrameIndex: i }));
        return frames.filter(frame => frame.speaker).map(frame => frameVoiceEmotion(frames, frame, pronoun) ?? "-").join();
    };
    assert.equal(run('門開了。周遠的聲音裡帶著怒意。\n周遠|"出去。"\n周遠|"現在。"'), "angry,-");
    assert.equal(run('他壓低聲音。\n周遠|"別動。"'), "whisper");
    for (const lines of ['她哽咽著說不要。\n周遠|"好。"', '老闆怒吼。\n周遠|"走吧。"', '周遠笑了笑。\n周遠|"好。"', '周遠怒吼。他停了很久。\n周遠|"算了。"', '周遠|"好。"\n他怒吼。', '周遠|"好。"'])
        assert.match(run(lines), /^[-,]+$/, lines);
    assert.equal(run('他怒吼。\n周遠|"出去。"', "他"), "-", "旁白的「他」是使用者時");
});

const sent: any[] = [];
const realFetch = globalThis.fetch;
const voice = (id: string, over = {}): any => ({ id, name: id, provider: "Minimax", apiKey: "k", baseUrl: "http://tts.test/v1", model: "speech-2.6-hd", defaultVoice: `${id}音`, speechSpeed: 0.9, speechPitch: 2, languageBoost: "Chinese", enableTTS: true, enableSTT: true, ...over });
const listen = async (run: () => Promise<unknown>) => {
    sent.length = 0;
    globalThis.fetch = (async (_: string, init: { body: string }) => { sent.push(JSON.parse(init.body)); return Response.json({ data: { audio: "00ff" } }); }) as never;
    try { await run(); } finally { globalThis.fetch = realFetch; }
    return sent;
};

test("悄悄話只送給支援的模型", async () => {
    for (const [model, want] of [["speech-2.6-hd", "whisper"], ["speech-2.6-turbo", "whisper"], ["speech-2.8-hd", undefined], ["speech-02-hd", undefined]] as const)
        assert.equal((await listen(() => synthesizeSpeech("別動", voice("v", { model }), { emotion: "whisper" })))[0].voice_setting.emotion, want, model);
});

test("選哪一組：電話、劇情、漫卷、小應用都是同一組；沒選或刪掉了，小應用不再自己拿別組來用", async () => {
    const { id } = newChar(); saveVoiceConfigs([voice("別組"), voice("她選的")]);
    const app = { id: "x" } as never, speak = () => synthesizeCustomAppSpeech(app, { characterId: id, text: "好" });
    const choose = (voiceConfigId?: string) => { const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, voiceConfigId }, characterBindings: [] }); };
    choose("她選的");
    assert.deepEqual([undefined, "story", "vn"].map(appId => resolveVoiceConfig(id, appId as never)?.id), ["她選的", "她選的", "她選的"]);
    (globalThis as any).FileReader = class { result = ""; onload = () => {}; readAsDataURL() { this.result = "data:,"; queueMicrotask(() => this.onload()); } };
    const [mine] = [...await listen(speak)], [phone] = [...await listen(() => synthesizeSpeech("好", resolveVoiceConfig(id)!))];
    assert.deepEqual(mine, phone);
    for (const gone of [undefined, "刪掉的"]) { choose(gone); assert.equal(resolveVoiceConfig(id), null); await assert.rejects(speak(), /未找到可用語音設定/); }
});

test("語音條重寫：一條一次，照講電話的樣子，帶著原本要說的話；沒寫出來就用原本的", async () => {
    const { sid } = newChar(), calls: any[][] = [];
    const run = (reply: unknown) => localFn("components/chat/chat-room.tsx", "regenerateVoiceMessageLabel", {
        session: loadChatSessions().find(item => item.id === sid), loadChatMessages, buildToneRule, takeSpokenTone, resolveVoiceConfig, VOICE_REGEN_TIMEOUT_MS: 1000, isAbortLikeError: () => false,
        generateChatCompletion: async (...args: any[]) => { calls.push(args); return reply; }, extractVoiceSpokenText: (text: string) => text || null,
    })("到家了。");
    assert.equal(await run("我到家了啦，剛脫鞋。"), "我到家了啦，剛脫鞋。"); assert.equal(calls.length, 1);
    const note = calls[0][1].at(-1).content;
    assert.deepEqual(calls[0][2].appTags, ["chat", "voice"]);
    for (const part of ["「到家了。」", "照你講電話的樣子", "原本短就短短說完", "意思、人和事都不變"]) assert.ok(note.includes(part), part);
    assert.equal(await run(""), null);
});
