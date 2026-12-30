// 他偶爾自己傳語音條：設好語音的私聊才帶；最近幾輪傳過就不帶；主動、群聊、線下、通話都沒有。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { buildVoiceSometimesRule, isVoiceSometimesRule, sentVoiceLately } from "../../lib/voice-sometimes";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import { createOrGetSession } from "../../lib/chat-storage";
import { loadBindingConfig, saveApiConfigs, saveBindingConfig, saveVoiceConfigs } from "../../lib/settings-storage";

const her = { role: "user", content: "嗯" }, text = { role: "assistant", content: "好" }, voice = { role: "assistant", content: "", mediaType: "audio" };

test("最近四次回覆裡傳過就不帶；更早的不算", () => {
  assert.equal(sentVoiceLately([her, voice, text, her]), true); assert.equal(buildVoiceSometimesRule([her, voice, her]), "");
  assert.equal(sentVoiceLately([her, voice, her, text, her, text, text, her, text, her]), true);
  assert.equal(sentVoiceLately([her, voice, her, text, her, text, her, text, her, text, her]), false);
  assert.equal(sentVoiceLately([]), false);
});

test("字：看個性和情境、大多數時候打字；沒有例句和次數；本體不說在路上", () => {
  const rule = buildVoiceSometimesRule([]);
  for (const part of ["偶爾", "大多數時候還是打字", "禁止為了傳而傳", "禁止傳完語音又打字講同一件事"]) assert.ok(rule.includes(part), part);
  assert.doesNotMatch(rule, /例如|比如|「|\d|機率|撒嬌/); assert.doesNotMatch(buildVoiceSometimesRule([], true), /路上|手上有事/); assert.ok(isVoiceSometimesRule({ content: rule }));
  if (process.env.SHOW) process.stdout.write(`${rule}\n`);
});

test("真的組出來的：只有設好語音、在回她的私聊帶一份", async () => {
  const character = createCharacter({ name: "周遠", persona: "寡言" } as never); saveCharacters([character]);
  saveApiConfigs([{ id: "p", name: "p", provider: "Custom", apiKey: "x", baseUrl: "https://fake.local/v1", defaultModel: "m" }] as never);
  const session = createOrGetSession(character.id), history = [{ id: "1", sessionId: session.id, role: "user", content: "在嗎", status: "sent", createdAt: new Date().toISOString() }];
  const count = async (enableTTS: boolean | null, options: object, past: object[] = history) => {
    saveVoiceConfigs(enableTTS === null ? [] : [{ id: "v", name: "v", provider: "Minimax", apiKey: "k", enableTTS }] as never);
    const binding = loadBindingConfig(); saveBindingConfig({ ...binding, globalDefaults: { ...binding.globalDefaults, apiConfigId: "p", voiceConfigId: "v" } });
    return (await buildChatPromptMessages(session, past as never, options as never)).llmMessages.filter(message => isVoiceSometimesRule(message)).length;
  };
  const reply = { appTags: ["chat", "text"], paceMarks: true };
  assert.equal(await count(true, reply), 1); assert.equal(await count(false, reply), 0); assert.equal(await count(null, reply), 0);
  assert.equal(await count(true, { appTags: ["chat", "text", "followup"], paceMarks: true, followUpAuto: true, followUpCount: 1 }), 0, "他主動找她");
  assert.equal(await count(true, { appTags: ["chat", "voice"], paceMarks: true }), 0); assert.equal(await count(true, { appTags: ["chat", "offline"], paceMarks: true }), 0);
  assert.equal(await count(true, { appTags: ["chat", "text"] }), 0, "LINE、微信照舊");
  assert.equal(await count(true, reply, [{ ...history[0], id: "0", role: "assistant", content: "", mediaType: "audio", mediaData: { label: "晚安" } }, ...history]), 0, "剛傳過");
});
