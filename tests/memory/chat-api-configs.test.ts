// 哪幾組 API 能拿來聊天：向量、重排序的不能被當成聊天的送出去，也不能把能聊天的藏掉
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { chatApiConfigs, firstChatApi, nonChatApiKind } from "../../lib/chat-api-configs";
import { isChatApiConfigReady, pickGlobalApiConfigId, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import { resolveMixApiConfig } from "../../lib/mixology/engine";
import { resolveQaApiConfig } from "../../lib/qa-agent-engine";
import type { ApiConfig, BindingConfig } from "../../lib/settings-types";

const api = (id: string, defaultModel: string, more: Partial<ApiConfig> = {}): ApiConfig => ({ id, name: id, provider: "Custom", apiKey: "k", baseUrl: "https://api.example.com/v1", defaultModel, enableImageRecognition: false, enableImageGeneration: false, ...more });
const binding = (more: Partial<BindingConfig> = {}): BindingConfig => ({ globalDefaults: {}, characterBindings: [], ...more }) as BindingConfig;

test("看得出是向量或重排序的不能聊天，一般聊天模型可以", () => {
    const b = binding();
    for (const model of ["text-embedding-3-small", "BAAI/bge-m3", "embedding-3"]) assert.equal(nonChatApiKind(api("a", model), b), "vector", model);
    for (const model of ["rerank-v3.5", "bge-reranker-v2-m3"]) assert.equal(nonChatApiKind(api("a", model), b), "rerank", model);
    for (const provider of ["Custom", "OpenAI", "Zhipu", "SiliconFlow"]) assert.equal(nonChatApiKind(api("a", "chat-model", { provider }), b), null, provider);
});

test("同一組聊天和向量一起用、填的是聊天模型：不藏", () => {
    const both = api("both", "gpt-4o", { provider: "OpenAI" });
    assert.equal(nonChatApiKind(both, binding({ globalDefaults: { apiConfigId: "both" }, embeddingApiConfigId: "both" })), null);
    assert.equal(nonChatApiKind(both, binding({ embeddingApiConfigId: "both" })), null, "只綁在向量，填的仍是聊天模型");
    assert.equal(nonChatApiKind({ ...both, defaultModel: "" }, binding({ embeddingApiConfigId: "both" })), "vector", "沒填模型，用的是內建向量模型");
});

test("名字看不出來的重排序：只有重排序在用才算；別的地方也在用就不藏", () => {
    const c = api("c", "order-v1");
    assert.equal(nonChatApiKind(c, binding({ rerankApiConfigId: "c" })), "rerank");
    assert.equal(nonChatApiKind(c, binding({ rerankApiConfigId: "c", embeddingApiConfigId: "c" })), "rerank");
    assert.equal(nonChatApiKind(c, binding({ rerankApiConfigId: "c", characterBindings: [{ characterId: "周遠", defaults: { apiConfigId: "c" }, appOverrides: {} }] })), null);
});

test("清單略過不能聊天的，現在選的那組留著", () => {
    const list = [api("v", "bge-m3"), api("a", "chat-a"), api("r", "rerank-1")];
    assert.deepEqual(chatApiConfigs(list, binding()).map(c => c.id), ["a"]);
    assert.deepEqual(chatApiConfigs(list, binding(), "v").map(c => c.id), ["v", "a"]);
});

test("沒選時拿清單第一組：跳過向量的，有金鑰的優先；一組都沒有就不拿", () => {
    const list = [api("v", "bge-m3"), api("blank", "chat-0", { apiKey: "" }), api("a", "chat-a")];
    assert.equal(firstChatApi(list, binding())?.id, "a");
    assert.equal(firstChatApi(list.slice(0, 2), binding())?.id, "blank");
    assert.equal(firstChatApi(list.slice(0, 1), binding()), undefined);
    assert.equal(isChatApiConfigReady(list[0]), false, "全域預設也不會自動選到 bge");
    assert.equal(pickGlobalApiConfigId(list), "a");
});

test("真的跑：清單第一組是向量時，特調和工坊拿的是後面的聊天模型；自己選的不改", () => {
    saveApiConfigs([api("v", "bge-m3"), api("a", "chat-a")]);
    saveBindingConfig(binding());
    assert.equal(resolveMixApiConfig()?.id, "a");
    assert.equal(resolveQaApiConfig()?.id, "a");
    saveBindingConfig(binding({ globalDefaults: { apiConfigId: "v" } }));
    assert.equal(resolveQaApiConfig()?.id, "v");
});

test("沒有人再直接拿清單第一組", () => {
    const files = ["lib", "components"].flatMap(dir => (readdirSync(dir, { recursive: true }) as string[]).filter(f => /\.tsx?$/.test(f)).map(f => join(dir, f)));
    const bad = files.filter(f => !/chat-api-configs\.ts$/.test(f) && /loadApiConfigs\(\)(\[0\]|\.find\(c => c\.apiKey\))|apiConfigs(\[0\]|\.find\(c => c\.apiKey\))/.test(readFileSync(f, "utf8")));
    assert.deepEqual(bad, []);
});
