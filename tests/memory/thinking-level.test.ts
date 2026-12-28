// 推理強度：自動＝一個字都不多送；低中高照各家官方欄位；被拒不重送；想的字不擠掉正文
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { simpleLLMCall } from "../../lib/api-helpers";
import { buildProviderRequest, parseProviderResponse } from "../../lib/llm-provider-adapter";
import { explainProviderError, isStreamRejection } from "../../lib/provider-error-text";
import { loadApiConfigs, saveApiConfigs } from "../../lib/settings-storage";
import type { ApiConfig, ThinkingLevel } from "../../lib/settings-types";
import { isThinkingRejection, thinkingLevelProblem } from "../../lib/thinking-level";

const api = (provider: string, defaultModel: string, thinkingLevel?: ThinkingLevel, baseUrl?: string): ApiConfig => ({ id: "a", provider, apiKey: "k", defaultModel, enableImageRecognition: false, enableImageGeneration: false, ...(baseUrl ? { baseUrl } : {}), ...(thinkingLevel ? { thinkingLevel } : {}) });
type Body = Record<string, any>;
const chat = (config: ApiConfig, maxTokens?: number): Body => buildProviderRequest(config, null, [{ role: "user", content: "在嗎" }], maxTokens ? { maxTokens } : {}).body;
/** 記憶整理、朋友圈那條路 */
async function simple(config: ApiConfig, max_tokens?: number, reply: () => Response = () => new Response("{}", { status: 200 })) {
  const sent: Body[] = [], real = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: { body: string }) => { sent.push(JSON.parse(init.body)); return reply(); }) as never;
  try { return { sent, result: await simpleLLMCall(config, [{ role: "user", content: "在嗎" }], { temperature: 0.3, ...(max_tokens ? { max_tokens } : {}) }) }; } finally { globalThis.fetch = real; }
}
const CASES = [["Google", "gemini-3.8-flash"], ["Google", "gemini-2.5-pro"], ["OpenAI", "gpt-5.5"], ["Anthropic", "claude-opus-5-5"], ["OpenRouter", "google/gemini-3.8-flash"], ["DeepSeek", "deepseek-flash"], ["Custom", "gemini-3.8-flash"]] as const;
const urlOf = (provider: string) => provider === "Custom" ? "https://relay.test/v1" : undefined;

test("自動：兩條路送出去的都沒有多任何欄位，讀寫舊設定也不會多", async () => {
  for (const [provider, model] of CASES) {
    const config = api(provider, model, undefined, urlOf(provider));
    for (const body of [chat(config, 500), (await simple(config, 500)).sent[0]]) assert.doesNotMatch(JSON.stringify(body), /thinking|effort|reasoning/i, provider);
  }
  saveApiConfigs([api("Google", "gemini-3.8-flash")]);
  assert.ok(!("thinkingLevel" in loadApiConfigs()[0]));
  saveApiConfigs([api("Google", "gemini-3.8-flash", "high")]);
  assert.equal(loadApiConfigs()[0].thinkingLevel, "high");
});

test("低中高：各家官方的欄位，聊天和背景整理都一樣", async () => {
  const both = async (config: ApiConfig, pick: (body: Body) => unknown, want: unknown) => {
    assert.deepEqual(pick(chat(config)), want, `${config.provider} 聊天`);
    assert.deepEqual(pick((await simple(config)).sent[0]), want, `${config.provider} 整理`);
  };
  await both(api("Google", "gemini-3.8-flash", "high"), b => b.generationConfig.thinkingConfig, { thinkingLevel: "HIGH" });
  for (const [level, budget] of [["low", 1024], ["medium", 8192], ["high", 24576]] as const) await both(api("Google", "gemini-2.5-pro", level), b => b.generationConfig.thinkingConfig, { thinkingBudget: budget });
  await both(api("OpenAI", "gpt-5.5", "low"), b => [b.reasoning_effort, b.temperature], ["low", undefined]);
  await both(api("Anthropic", "claude-opus-5-5", "medium"), b => b.output_config, { effort: "medium" });
  await both(api("OpenRouter", "google/gemini-3.8-flash", "high"), b => [b.reasoning, b.reasoning_effort], [{ effort: "high" }, undefined]);
  await both(api("DeepSeek", "deepseek-flash", "high"), b => b.reasoning_effort, "high");
  await both(api("Custom", "[官]gemini-3.8-flash", "low", "https://relay.test/v1"), b => b.reasoning_effort, "low");
});

test("不收的模型不送，畫面說得出原因", async () => {
  for (const [provider, model, level] of [["Google", "gemini-2.0-flash", "high"], ["Google", "gemini-3-pro-preview", "medium"], ["OpenAI", "gpt-4o", "low"], ["Anthropic", "claude-haiku-4-5", "high"], ["Groq", "llama-4", "high"], ["Custom", "gpt-4o-mini", "high"]] as const) {
    const config = api(provider, model, level, urlOf(provider));
    assert.ok(thinkingLevelProblem(config, level), model);
    assert.deepEqual(chat(config), chat({ ...config, thinkingLevel: undefined }), model);
    assert.deepEqual((await simple(config)).sent[0], (await simple({ ...config, thinkingLevel: undefined })).sent[0], model);
  }
  for (const model of ["claude-opus-4-5-20251101", "anthropic/claude-sonnet-4.6", "claude-fable-5-2", "o3", "openai/gpt-6.3-astra"]) assert.equal(thinkingLevelProblem(api("Custom", model), "high"), null, model);
});

test("選高時正文的位置還在：有設輸出上限就加上想的份，沒設的不加", async () => {
  assert.equal(chat(api("Google", "gemini-3.8-flash", "high"), 500).generationConfig.maxOutputTokens, 500 + 24576);
  assert.equal(chat(api("Google", "gemini-3.8-flash", "high")).generationConfig?.maxOutputTokens, undefined);
  assert.equal(chat(api("OpenAI", "gpt-5.5", "high"), 500).max_completion_tokens, 500 + 24576);
  assert.equal(chat(api("OpenAI", "gpt-5.5", "high"), 500).max_tokens, undefined);
  const router = chat(api("OpenRouter", "google/gemini-3.8-flash", "high"), 10_000);
  assert.ok(router.max_tokens * 0.2 >= 10_000 * 0.99, "八成拿去想，剩下的還夠寫");
  assert.equal(chat(api("Google", "gemini-3.8-flash", "high"), 60_000).generationConfig.maxOutputTokens, 64_000);
  assert.equal((await simple(api("Google", "gemini-3.8-flash", "high"), 80)).sent[0].generationConfig.maxOutputTokens, 80 + 24576);
});

test("服務商拒絕：說怎麼改回自動，只送一次，也不當成串流的問題", async () => {
  const errors = ['Unsupported value: \'reasoning_effort\' does not support "high" with this model.', "Thinking level MEDIUM is not supported for this model. thinking_level", "Unknown name \"thinkingConfig\"", "output_config: Extra inputs are not permitted", "Unrecognized request argument supplied: reasoning_effort"];
  for (const text of errors) {
    assert.equal(isThinkingRejection(400, text), true, text);
    assert.equal(isStreamRejection(400, text), false, text);
    assert.match(explainProviderError(`API 錯誤 400: ${text}`)!, /推理強度改回自動/);
  }
  assert.equal(isThinkingRejection(400, "stream is not supported"), false); assert.equal(isThinkingRejection(429, "reasoning_effort"), false);
  const { sent, result } = await simple(api("Custom", "relay-model", "high", "https://relay.test/v1"), undefined, () => new Response(JSON.stringify({ error: { message: errors[0] } }), { status: 400 }));
  assert.equal(sent.length, 1); assert.match(result.error!, /推理強度改回自動/);
});

test("想的內容不混進正文", () => {
  assert.equal(parseProviderResponse("gemini", { candidates: [{ content: { parts: [{ text: "先想想她怎麼了", thought: true }, { text: "在。" }] } }] }).content, "在。");
  assert.equal(parseProviderResponse("openai-compatible", { choices: [{ message: { content: "在。", reasoning_content: "先想想" } }] }).content, "在。");
});
