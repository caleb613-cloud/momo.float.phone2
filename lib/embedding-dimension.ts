// lib/embedding-dimension.ts
// 現在的向量模型算出來有多長。每次算向量時順手記（只記在這台裝置，不進備份），
// 補舊記憶的向量時才知道哪些是以前別的模型算的，不用為了問長度另外多打一次。

import { kvGet, kvSet } from "./kv-db";

export const EMBEDDING_DIMENSION_KV_KEY = "float_embedding_dimension_v1";
/** 換來換去也只留最近幾組 */
const KEEP = 5;

function read(): Record<string, number> {
    try {
        const parsed = JSON.parse(kvGet(EMBEDDING_DIMENSION_KV_KEY) ?? "null");
        return parsed && typeof parsed === "object" ? parsed as Record<string, number> : {};
    } catch {
        return {};
    }
}

export function embeddingDimensionOf(key: string): number | null {
    return read()[key] ?? null;
}

export function rememberEmbeddingDimension(key: string, length: number): void {
    try {
        const state = read();
        if (state[key] === length) return;
        delete state[key];
        const next = Object.fromEntries([...Object.entries(state), [key, length]].slice(-KEEP));
        kvSet(EMBEDDING_DIMENSION_KV_KEY, JSON.stringify(next));
    } catch { /* 記不住就等補的時候第一批算出來再看 */ }
}
