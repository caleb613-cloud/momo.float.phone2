// 語音模型清單：按更新才連線；問不到照原本的；選好的不換。假服務商，不連外
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fetchVoiceModels, pickVoiceModels, voiceModelOptions } from "../../lib/voice-models";
import { loadVoiceConfigs, saveVoiceConfigs } from "../../lib/settings-storage";
import { POST } from "../../app/api/voice/minimax-models/route";

const base = { id: "v1", provider: "OpenAI", apiKey: "test-key", baseUrl: "https://voice.example/v1/", model: "tts-1", defaultVoice: "alloy", enableSTT: true, enableTTS: true };
async function answer<T>(reply: () => Response | Promise<Response>, run: (sent: Array<{ url: string; init?: RequestInit }>) => Promise<T>): Promise<T> {
  const real = globalThis.fetch, sent: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => { sent.push({ url: String(url), init }); return reply(); }) as typeof fetch;
  try { return await run(sent); } finally { globalThis.fetch = real; }
}

test("清單：內建的一個不少，問到的排前面、不重複；換一家不混在一起", () => {
  assert.deepEqual(voiceModelOptions({ provider: "OpenAI" }).map(m => m.id), ["tts-1", "tts-1-hd"]);
  assert.deepEqual(voiceModelOptions({ provider: "Minimax" }).map(m => m.id), ["speech-2.8-hd", "speech-2.8-turbo", "speech-2.6-hd", "speech-2.6-turbo", "speech-02-hd", "speech-02-turbo", "speech-01-hd", "speech-01-turbo"]);
  assert.deepEqual(voiceModelOptions({ provider: "OpenAI", customModels: ["tts-new", "tts-1"] }).map(m => m.id), ["tts-new", "tts-1", "tts-1-hd"]);
});

test("只挑會唸出聲音的；格式怪的不會壞", () => {
  const ids = ["gpt-4o", "tts-1", "gpt-4o-mini-tts", "whisper-1", "gpt-4o-transcribe", "gpt-realtime-voice", "speech-3.0-hd", "tts-1", "", 7, null];
  assert.deepEqual(pickVoiceModels({ data: ids.map(id => ({ id })) }), ["tts-1", "gpt-4o-mini-tts", "speech-3.0-hd"]);
  for (const odd of [null, {}, { data: "x" }, { data: [null, 1] }]) assert.deepEqual(pickVoiceModels(odd), []);
});

test("更新：只問一次、金鑰放在標頭；失敗說得清楚，不露金鑰", async () => {
  await answer(() => Response.json({ data: [{ id: "tts-9" }] }), async sent => {
    assert.deepEqual(await fetchVoiceModels(base), ["tts-9"]);
    assert.deepEqual(sent.map(s => s.url), ["https://voice.example/v1/models"]);
    await assert.rejects(fetchVoiceModels({ ...base, apiKey: " " }), /先填 API Key/); assert.equal(sent.length, 1);
  });
  await answer(() => Response.json({ data: [{ id: "MiniMax-M3" }] }), async sent => {
    assert.deepEqual(await fetchVoiceModels({ ...base, provider: "Minimax", baseUrl: "https://api.minimax.io/v1" }), []);
    assert.equal(sent[0].url, "/api/voice/minimax-models");
  });
  await answer(() => new Response("test-key bad", { status: 401 }), () => assert.rejects(fetchVoiceModels(base), { message: "API Key 不對或沒有權限" }));
  await answer(() => new Response("test-key", { status: 500 }), () => assert.rejects(fetchVoiceModels(base), { message: "服務商回了錯誤（500）" }));
  await answer(() => { throw new TypeError("Failed to fetch"); }, () => assert.rejects(fetchVoiceModels(base), { message: "連不上服務商" }));
});

test("代問 Minimax 只去它自己的網址；存起來再讀還在；只有按鈕會連線", async () => {
  const ask = (body: unknown) => POST(new Request("http://local.test", { method: "POST", body: JSON.stringify(body) }));
  assert.equal((await ask({ apiKey: "k", baseUrl: "https://evil.example/v1" })).status, 400);
  assert.equal((await ask({ baseUrl: "https://api.minimax.io/v1" })).status, 400);
  saveVoiceConfigs([{ ...base, model: "my-own-model", customModels: ["tts-9"] }]);
  assert.deepEqual([loadVoiceConfigs()[0].model, loadVoiceConfigs()[0].customModels], ["my-own-model", ["tts-9"]]);
  const page = readFileSync(new URL("../../components/settings/voice-settings.tsx", import.meta.url), "utf8");
  assert.equal(page.split("fetchVoiceModels(").length - 1, 1); assert.equal(page.split("updateModels(").length - 1, 1); assert.match(page, /onClick=\{\(\) => void updateModels\(config\)\}/);
});
