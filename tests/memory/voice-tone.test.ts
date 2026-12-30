// 語音條怎麼唸：標記不外露、標壞當沒標、換成服務真的有的選項；長短規則和舊文字換新。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { asksForTone, buildToneRule, readToneMarks, stripVoiceTone, speakableText, takeToneMarks, toneFor, voiceDelivery, withVoiceTone } from "../../lib/voice-tone";
import { parseAIResponse } from "../../lib/rich-message-parser";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { adaptPresetFactoryText, GROUP_VOICE_FORMAT, PRIVATE_VOICE_FORMAT } from "../../lib/preset-factory-compat";
import { buildPaceHint } from "../../lib/chat-rhythm";
import { synthesizeSpeech } from "../../lib/tts-service";

const voice = (over = {}): any => ({ id: "v", provider: "Minimax", apiKey: "k", baseUrl: "http://tts.test/v1", model: "speech-2.8-hd", defaultVoice: "someone", speechSpeed: 1, enableTTS: true, ...over });

test("規則：只有開了語音的 MiniMax 才帶；模型沒有的聲音不列", () => {
    assert.equal(buildToneRule(null), ""); assert.equal(buildToneRule(voice({ provider: "OpenAI" })), ""); assert.equal(buildToneRule(voice({ enableTTS: false })), "");
    const v28 = buildToneRule(voice()), v26 = buildToneRule(voice({ model: "speech-2.6-hd" })), v02 = buildToneRule(voice({ model: "speech-02-hd" }));
    assert.ok(v28.includes("咳嗽") && !v28.includes("悄悄話")); assert.ok(!v26.includes("咳嗽") && v26.includes("悄悄話")); assert.ok(!v02.includes("咳嗽") && !v02.includes("悄悄話") && v02.includes("停久一點"));
    assert.doesNotMatch(v28, /例如|比如/); assert.ok(asksForTone([{ content: `前文\n\n${v28}` }])); assert.ok(!asksForTone([{ content: "語音怎麼唸" }]));
    if (process.env.SHOW) process.stdout.write(`${v28}\n`);
});

test("標記不外露：語音條的字、原文、解析結果都乾淨；她自己寫的大括號不動", () => {
    const raw = "等我一下\n\n[語音條:{難過，慢}我今天{停}有點累{嘆氣}{緩緩地}先睡了]\n\n{她的筆記}";
    const { text } = readToneMarks(raw, { asked: true });
    assert.equal(text, "等我一下\n\n[語音條:我今天有點累先睡了]\n\n{她的筆記}");
    assert.equal(parseAIResponse(raw, []).parts.find(p => p.mediaType === "audio")!.mediaData!.label, "我今天有點累先睡了");
    assert.equal(readToneMarks("[語音條:{嘆氣}]好", { asked: true }).text, "好");
    assert.equal(stripVoiceTone("{難過我累了"), "我累了"); assert.equal(readToneMarks("普通{停}的話").text, "普通{停}的話");
});

test("標過的那份只跟著那條語音，拿過就沒了；整段就是語音時也認", () => {
    assert.equal(takeToneMarks("[語音條:{開心}到了][語音條:晚安]", { debugSessionId: "s1", appId: "chat" }, true), "[語音條:到了][語音條:晚安]");
    assert.deepEqual(withVoiceTone("s1", "audio", { label: "晚安" }), { label: "晚安" });
    assert.deepEqual(withVoiceTone("s2", "audio", { label: "到了" }), { label: "到了" });
    assert.deepEqual(withVoiceTone("s1", "audio", { label: "到了" }), { label: "到了", voiceTone: "{開心}到了" });
    assert.deepEqual(withVoiceTone("s1", "audio", { label: "到了" }), { label: "到了" });
    assert.equal(takeToneMarks("{沒力氣}我沒事{停}睡一下就好", { debugSessionId: "s3", appId: "chat", appTags: ["chat", "voice"] }, true), "我沒事睡一下就好");
    assert.equal((withVoiceTone("s3", "audio", { label: "我沒事睡一下就好" }) as { voiceTone?: string }).voiceTone, "{沒力氣}我沒事{停}睡一下就好");
});

test("換成服務的選項：情緒、語速、停頓、聲音；不支援的不送也不唸", () => {
    const tone = "{難過，慢}我今天{停}有點累{嘆氣}先睡了", said = "我今天有點累先睡了";
    assert.deepEqual(voiceDelivery(said, tone, voice()), { text: "我今天<#0.7#>有點累(sighs)先睡了", emotion: "sad", speed: 0.92 });
    assert.deepEqual(voiceDelivery(said, tone, voice({ model: "speech-02-hd" })), { text: "我今天<#0.7#>有點累先睡了", emotion: "sad", speed: 0.92 });
    assert.deepEqual(voiceDelivery(said, tone, voice({ provider: "OpenAI" })), { text: said });
    assert.deepEqual(voiceDelivery("改過的字", tone, voice()), { text: "改過的字" }); assert.deepEqual(voiceDelivery(said, undefined, voice()), { text: said });
    assert.equal(voiceDelivery("好", "{停}{停}好{停}", voice()).text, "好"); assert.equal(voiceDelivery("好……走", "好……{停}{停久一點}走", voice()).text, "好……<#1#>走");
    assert.deepEqual(voiceDelivery("晚安", "{悄悄話}晚安", voice()), { text: "晚安" }); assert.equal(voiceDelivery("晚安", "{悄悄話}晚安", voice({ model: "speech-2.6-hd" })).emotion, "whisper");
    assert.deepEqual(voiceDelivery("晚安", "{亂寫}晚安", voice()), { text: "晚安" });
});

test("心情換算：溫柔、煩躁不指定情緒；自己寫了快慢就照寫的", () => {
    assert.deepEqual(voiceDelivery("過來", "{溫柔}過來", voice()), { text: "過來", speed: 0.92 });
    assert.deepEqual(voiceDelivery("煩死了", "{煩躁}煩死了{哼一聲}", voice()), { text: "煩死了(snorts)" });
    assert.deepEqual(voiceDelivery("我知道", "{難過}我知道", voice()), { text: "我知道", emotion: "sad", speed: 0.94 });
    assert.equal(voiceDelivery("我知道", "{難過，快}我知道", voice()).speed, 1.08);
});

test("每個聲音都是官方的拼法", () => {
    const official = "laughs chuckle coughs clear-throat groans breath pant inhale exhale gasps sniffs sighs snorts burps lip-smacking humming hissing emm sneezes".split(" ");
    const words = buildToneRule(voice()).match(/停久一點、([^。]+)。一條/)![1].split("、");
    assert.equal(words.length, 14);
    for (const word of words) assert.ok(official.includes(voiceDelivery("好", `好{${word}}`, voice()).text.slice(2, -1)), word);
    for (const tag of official) assert.equal(voiceDelivery("好", `好(${tag})`, voice()).text, `好(${tag})`);
});

test("語音世界書寫的英文標記：2.8 照送、其他拿掉，字裡看不到；一般括號不動", () => {
    const raw = "[語音條:（Sighs）我好累<#0.8#>先睡(gasp)了（真的）(ok)]";
    assert.equal(takeToneMarks(raw, { debugSessionId: "w1", appId: "chat" }, false), "[語音條:我好累先睡了（真的）(ok)]");
    const { label, voiceTone } = withVoiceTone("w1", "audio", { label: "我好累先睡了（真的）(ok)" }) as { label: string; voiceTone?: string };
    assert.equal(voiceDelivery(label, voiceTone, voice()).text, "(sighs)我好累<#0.8#>先睡了（真的）(ok)");
    assert.equal(voiceDelivery(label, voiceTone, voice({ model: "speech-02-hd" })).text, "我好累<#0.8#>先睡了（真的）(ok)");
    assert.equal(voiceDelivery(label, voiceTone, voice({ provider: "OpenAI" })).text, label);
    assert.equal(parseAIResponse(raw, []).parts[0].mediaData!.label, label);
    assert.equal(speakableText("（gasp）好(真的)<#1#>走", voice()), "(gasps)好(真的)<#1#>走");
    assert.equal(speakableText("(sighs)好<#1#>走", voice({ provider: "OpenAI" })), "好走");
});

test("語速在她設定的上面小幅調", async () => {
    const bodies: any[] = [], before = globalThis.fetch;
    globalThis.fetch = (async (_: string, init: any) => { bodies.push(JSON.parse(init.body)); return Response.json({ data: { audio: "00ff" } }); }) as never;
    try { await synthesizeSpeech("好", voice({ speechSpeed: 1.2 }), { speed: 0.92 }); await synthesizeSpeech("好", voice({ speechSpeed: 0.5 }), { speed: 0.86 }); } finally { globalThis.fetch = before; }
    assert.deepEqual(bodies.map(b => b.voice_setting.speed), [1.1, 0.5]);
});

test("長短：存著上一版原文的換成新版，改過的不動", () => {
    for (const [id, line] of [["chat_output_format", PRIVATE_VOICE_FORMAT], ["group_chat_format", GROUP_VOICE_FORMAT]] as const) {
        const fresh = createBuiltinPreset().prompts.find((item: { identifier: string }) => item.identifier === id)!.content as string;
        const who = id === "chat_output_format" ? "{{user}}" : "群裡的人", self = id === "chat_output_format" ? "{{char}}" : "這個角色";
        const prev = `${line.slice(0, line.indexOf("動作描寫）") + 5)}這段會直接唸出聲音給${who}聽，照講電話的樣子說：一口氣連著講的純口語，想到哪說到哪，句子之間接得上，語氣詞、口頭禪、停頓照${self}的個性。長短照${self}的個性和當下心情，沒什麼好說就短，有話要說就連著說幾句；禁止每則都一樣長，禁止為了湊長度重複。禁止寫成打字聊天的短句或書面句子，禁止表情符號和換行。`;
        assert.equal(adaptPresetFactoryText(fresh.replace(line, prev)), adaptPresetFactoryText(fresh), id);
        assert.ok(adaptPresetFactoryText(fresh.replace(line, `${prev}我加的`)).includes(`${prev}我加的`), id);
        if (process.env.SHOW) process.stdout.write(`${line}\n`);
    }
});

test("通話、重說語音條：字幕乾淨，唸的時候一行一行放回去；兩種停頓碰在一起只停一次", () => {
    const call = { debugSessionId: "c1", appId: "chat", appTags: ["chat", "voice"] };
    assert.equal(takeToneMarks("[周遠]: (sighs)今天好累\n\n妳先睡{停}<#0.8#>吧\n\n晚安", call, false), "[周遠]: 今天好累\n\n妳先睡{停}吧\n\n晚安", "沒請他標大括號就不動大括號");
    assert.equal(toneFor("c1", "今天好累\n晚安"), "(sighs)今天好累\n晚安"); assert.equal(toneFor("c1", "今天好累"), undefined);
    assert.equal(voiceDelivery("妳先睡吧", "妳先睡{停}<#0.8#>吧", voice()).text, "妳先睡<#0.8#>吧");
    assert.equal(takeToneMarks("(sighs)Stay.|留下來。", { ...call, debugSessionId: "c2" }, false), "Stay.|留下來。"); assert.equal(toneFor("c2", "Stay."), "(sighs)Stay.");
    for (const appId of ["chat", "group_chat", "story", "vn"]) assert.equal(takeToneMarks("他說（breath）好（真的）", { appId }, false), "他說好（真的）", appId);
    assert.equal(takeToneMarks("他說(breath)好", { appId: "diary" }, false), "他說(breath)好");
});

test("語音長短：都偏長、都很短、都差不多長各提醒一種；認真的時候不提醒", () => {
    const say = (n: number, id = "a") => [{ role: "user", content: "嗯" }, { role: "assistant", content: "", mediaType: "audio", senderCharacterId: id, mediaData: { label: "話".repeat(n) } }];
    const now = (text: string) => ({ role: "user", content: text });
    assert.match(buildPaceHint([...say(50), ...say(60), ...say(45), now("好")] as never), /語音都偏長/);
    assert.equal(buildPaceHint([...say(50), ...say(10), ...say(45), now("好")] as never), "");
    assert.match(buildPaceHint([...say(3), ...say(5), ...say(6), now("好")] as never), /語音都很短/);
    assert.match(buildPaceHint([...say(20), ...say(22), ...say(19), now("好")] as never), /語音都差不多長/);
    assert.equal(buildPaceHint([...say(50), ...say(60), ...say(45), now("為什麼會這樣")] as never), "");
    assert.equal(buildPaceHint([...say(50), ...say(60, "b"), ...say(45), now("好")] as never, { speaker: "a", who: "周遠" }), "");
});
