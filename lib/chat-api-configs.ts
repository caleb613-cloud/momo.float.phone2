// lib/chat-api-configs.ts
// 哪幾組 API 能拿來聊天。向量和重排序的跟聊天的存在同一份清單，選聊天 API 的地方、
// 還有「沒選就拿清單裡第一組」的地方都要先經過這裡。純函式，不讀也不改設定。

import type { ApiConfig, BindingConfig } from "./settings-types";
import { isApiConfigShared } from "./memory-api-slots";
import { resolveEmbeddingModel } from "./memory-embedding";

export type NonChatApiKind = "vector" | "rerank";
type SearchBinding = Pick<BindingConfig, "embeddingApiConfigId" | "rerankApiConfigId">;

export const NON_CHAT_API_NOTES: Record<NonChatApiKind, string> = {
    vector: "這是向量模型，不能聊天",
    rerank: "這是重排序模型，不能聊天",
};

/**
 * 不能聊天的就說是哪一種，能聊天回 null。
 * resolveEmbeddingModel 對一般聊天設定也會照服務商給一個向量模型，所以要「填的那個模型就是向量模型」才算；
 * 同一組聊天和向量一起用、填的是聊天模型的，照樣能聊天。
 */
export function nonChatApiKind(config: Pick<ApiConfig, "id" | "provider" | "defaultModel">, binding: SearchBinding): NonChatApiKind | null {
    const model = config.defaultModel?.trim() ?? "";
    if (/rerank/i.test(model)) return "rerank";
    const vectorModel = resolveEmbeddingModel(config);
    if (model && vectorModel === model) return "vector";
    // 沒填模型、綁在向量：用的是服務商內建的向量模型
    if (!model && vectorModel && binding.embeddingApiConfigId === config.id) return "vector";
    // 名字看不出來，但只有重排序在用
    if (binding.rerankApiConfigId === config.id
        && !isApiConfigShared({ ...binding, embeddingApiConfigId: undefined } as BindingConfig, "rerankApiConfigId", config.id)) return "rerank";
    return null;
}

/** 名字後面要不要補一句「不能聊天」：已經選到向量或重排序的，照樣顯示，讓人看得出來。 */
export function withNonChatNote(name: string, config: Pick<ApiConfig, "id" | "provider" | "defaultModel"> | undefined, binding: SearchBinding): string {
    const note = nonChatNote(config, binding);
    return note ? `${name}（${note}）` : name;
}

/** 選到不能聊天的那組時要補的一句；能聊天就沒有 */
export function nonChatNote(config: Pick<ApiConfig, "id" | "provider" | "defaultModel"> | undefined, binding: SearchBinding): string | undefined {
    const kind = config ? nonChatApiKind(config, binding) : null;
    return kind ? NON_CHAT_API_NOTES[kind] : undefined;
}

/** 選聊天 API 時要列的。keepId＝現在選的那組：就算選到不能聊天的也留著，讓人看得到。 */
export function chatApiConfigs<T extends ApiConfig>(configs: T[], binding: SearchBinding, keepId?: string): T[] {
    return configs.filter(config => config.id === keepId || !nonChatApiKind(config, binding));
}

/** 沒選、或選的不在了，要從清單拿一組來用時：只拿能聊天的，有金鑰的優先。 */
export function firstChatApi(configs: ApiConfig[], binding: SearchBinding): ApiConfig | undefined {
    const usable = chatApiConfigs(configs, binding);
    return usable.find(config => config.apiKey) ?? usable[0];
}
