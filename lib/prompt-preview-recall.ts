// lib/prompt-preview-recall.ts — 提示詞檢視器想起記憶用的那一份：規則照原本的，只是不花錢、不寫東西。
// 向量和重排序都要另外打一次 API，預覽不打；所以有開這兩個時，實際帶的幾條可能不一樣。
import { scheduleLinkBackfill } from "./memory-link-backfill";
import { isRerankReady } from "./memory-rerank";
import { retrieveMemoriesForPrompt } from "./memory-service";
import { loadMemoryConfig } from "./memory-storage";
import { resolveAuxiliaryApiConfig, resolveRerankApiConfig } from "./settings-storage";
import type { LLMMessage } from "./llm-prompt-assembler";

export type RecallMemories = typeof retrieveMemoriesForPrompt;

export type PromptPreview = { messages: LLMMessage[]; characterName: string; model: string; presetName: string; /** 跟實際可能不一樣的地方 */ note?: string };

/** 重排序是另一個收費服務，沒有它就排不出一樣的順序：不猜，這一段整個不放 */
export const recallForPreview: RecallMemories = async (characterId, context, config, options) => {
    if (isRerankReady(resolveRerankApiConfig())) return [];
    // 想起記憶時會順便排一次「補連結」：先用空清單檢查過，十五秒內就不會再排，預覽才不會寫東西
    scheduleLinkBackfill(characterId, [], { now: Date.now() + 5000 });
    return retrieveMemoriesForPrompt(characterId, context, { ...config, vectorRecallEnabled: false }, options);
};

/** 哪裡可能跟真的送出的不一樣；都一樣就是空的 */
export function recallPreviewNote(): string {
    const vector = loadMemoryConfig().vectorRecallEnabled && Boolean(resolveAuxiliaryApiConfig("embeddingApiConfigId"));
    const rerank = isRerankReady(resolveRerankApiConfig());
    // 重排序要連線才知道是哪幾條，那一段整個沒放，要講明
    return rerank ? "想起的記憶這裡先不放，會跟實際送出的略有不同" : vector ? "想起的記憶可能跟實際送出的略有不同" : "";
}
