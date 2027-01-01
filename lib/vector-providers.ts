// lib/vector-providers.ts
// 設向量記憶時先選一家：網址、模型都填好，只要貼金鑰。每一家都照官方文件查過（2026-12-30）：
// Jina https://jina.ai/models/jina-embeddings-v3/ ／ Google https://aistudio.google.com/docs/openai
// OpenAI https://developers.openai.com/api/reference/resources/embeddings/methods/create
// SiliconFlow https://docs.siliconflow.com/en/api-reference/embeddings/create-embeddings

import { missingInMemoryApiForm, type MemoryApiForm, type MemoryApiSlot } from "./memory-api-slots";

export type VectorProviderId = "jina" | "google" | "openai" | "siliconflow";
export type VectorProvider = { id: VectorProviderId; name: string; baseUrl: string; model: string; keyUrl: string };

export const VECTOR_PROVIDERS: VectorProvider[] = [
    { id: "jina", name: "Jina", baseUrl: "https://api.jina.ai/v1", model: "jina-embeddings-v3", keyUrl: "https://jina.ai/api-key" },
    { id: "google", name: "Google", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-embedding-001", keyUrl: "https://aistudio.google.com/apikey" },
    { id: "openai", name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "text-embedding-3-small", keyUrl: "https://platform.openai.com/api-keys" },
    { id: "siliconflow", name: "SiliconFlow", baseUrl: "https://api.siliconflow.com/v1", model: "Qwen/Qwen3-Embedding-0.6B", keyUrl: "https://cloud.siliconflow.com/account/ak" },
];

const parse = (url: string): URL | null => { try { return new URL(/^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`); } catch { return null; } };

/** 已經存好的網址是哪一家；認不出來就是「其他」 */
export function vectorProviderOf(baseUrl: string): VectorProvider | null {
    const host = parse(baseUrl)?.hostname;
    return host ? VECTOR_PROVIDERS.find(item => parse(item.baseUrl)!.hostname === host) ?? null : null;
}

/** 這幾家的網頁（不是 API）。有些人會把看說明、拿金鑰的那一頁貼進來。 */
const WEB_HOSTS: Array<[RegExp, VectorProviderId]> = [
    [/^(?:www\.|docs\.|mcp\.)?jina\.ai$/, "jina"],
    [/^(?:aistudio\.google\.com|ai\.google\.dev)$/, "google"],
    [/^(?:(?:www|platform|developers|help)\.)?openai\.com$/, "openai"],
    [/^(?:(?:www|cloud|docs)\.)?siliconflow\.com$/, "siliconflow"],
];
const WEB_PATH = /\/(?:docs?|mcp|api-?keys?|apikey|dashboard|login|pricing|playground)(?:\/|$)/i;

export type ApiUrlProblem = { text: string; fix?: { baseUrl: string; model?: string } };

/** 網址看起來是網頁、不是 API 時，說出該填哪個；看不出問題回 null。 */
export function apiUrlProblem(slot: MemoryApiSlot, form: Pick<MemoryApiForm, "baseUrl" | "model">): ApiUrlProblem | null {
    const url = parse(form.baseUrl);
    if (!url || !form.baseUrl.trim()) return null;
    const host = url.hostname.toLowerCase(), vector = slot === "embeddingApiConfigId";
    const web = WEB_HOSTS.find(([pattern]) => pattern.test(host));
    // api.jina.ai 這種主機對了、但沒寫到 /v1 的也一起補
    const known = VECTOR_PROVIDERS.find(item => item.id === web?.[1]) ?? VECTOR_PROVIDERS.find(item =>
        parse(item.baseUrl)!.hostname === host && (/^\/?$/.test(url.pathname) || WEB_PATH.test(url.pathname)
            || (vector && item.id === "google" && /^\/v1(?:beta)?\/?$/.test(url.pathname))));
    if (known) {
        if (!vector && known.id === "jina") return { text: "Jina 只做向量，不能整理記憶。這裡要填聊天模型那家的網址" };
        return {
            text: `${web ? `這是 ${known.name} 的網頁，不是 API 網址` : "網址少了一段"}。要填 ${known.baseUrl}`,
            fix: { baseUrl: known.baseUrl, ...(vector && !form.model.trim() ? { model: known.model } : {}) },
        };
    }
    return WEB_PATH.test(url.pathname) ? { text: "這看起來是網頁，不是 API 網址。到服務商的說明找「API 網址」或「Base URL」，結尾通常是 /v1" } : null;
}

/** 送出測試之前先檢查。網頁網址先說，因為改好網址時會一起把模型填上。 */
export function checkMemoryApiForm(...args: Parameters<typeof missingInMemoryApiForm>): ApiUrlProblem | null {
    const [slot, form] = args;
    const problem = apiUrlProblem(slot, form);
    if (problem) return problem;
    const missing = missingInMemoryApiForm(...args);
    return missing ? { text: missing } : null;
}
