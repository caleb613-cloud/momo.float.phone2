// lib/voice-models.ts — 語音模型的清單：內建一份，她按「更新模型清單」才連線去問服務商。
// 問到的排在前面、內建的都留著；問不到就照原本的。選好的模型這裡不會動。
import type { VoiceApiConfig } from "./settings-types";

const BUILTIN: Record<string, ReadonlyArray<{ id: string; name: string }>> = {
    OpenAI: ["tts-1", "tts-1-hd"].map(id => ({ id, name: id })),
    Minimax: [
        ...["speech-2.8-hd", "speech-2.8-turbo", "speech-2.6-hd", "speech-2.6-turbo", "speech-02-hd", "speech-02-turbo", "speech-01-hd"].map(id => ({ id, name: id })),
        { id: "speech-01-turbo", name: "speech-01-turbo (速度快/價效比高)" },
    ],
};

export function voiceModelOptions(config: Pick<VoiceApiConfig, "provider" | "customModels">): Array<{ id: string; name: string }> {
    const builtin = BUILTIN[config.provider] ?? BUILTIN.Minimax;
    const extra = (config.customModels ?? []).filter(id => !builtin.some(model => model.id === id));
    return [...extra.map(id => ({ id, name: id })), ...builtin];
}

/** 服務商給的是全部模型：挑出會唸出聲音的，聽寫和即時對話的不要 */
export function pickVoiceModels(data: unknown): string[] {
    const list = (data as { data?: unknown } | null)?.data;
    if (!Array.isArray(list)) return [];
    const ids = list.map(item => (item as { id?: unknown } | null)?.id).filter((id): id is string => typeof id === "string" && Boolean(id.trim()));
    return [...new Set(ids.map(id => id.trim()))].filter(id => /tts|speech|voice|kokoro/i.test(id) && !/whisper|transcri|speech-to-text|stt|asr|realtime/i.test(id));
}

const TIMEOUT_MS = 15_000;

/** 去問一次；回認得出的語音模型，一個都沒有是空的。連不上、被拒絕就丟錯 */
export async function fetchVoiceModels(config: VoiceApiConfig): Promise<string[]> {
    const apiKey = config.apiKey.trim();
    if (!apiKey) throw new Error("先填 API Key 再更新");
    const abort = new AbortController(), timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    try {
        const response = config.provider === "Minimax"
            ? await fetch("/api/voice/minimax-models", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey, baseUrl: config.baseUrl }), signal: abort.signal })
            : await fetch(`${(config.baseUrl || "https://api.openai.com/v1").trim().replace(/\/+$/, "").replace(/\/(audio\/speech|models)$/i, "")}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: abort.signal });
        if (response.status === 401 || response.status === 403) throw new Error("API Key 不對或沒有權限");
        if (!response.ok) throw new Error(`服務商回了錯誤（${response.status}）`);
        return pickVoiceModels(await response.json().catch(() => null));
    } catch (error) {
        if (abort.signal.aborted) throw new Error("等太久沒有回應");
        // 瀏覽器自己的連線錯誤是英文的
        if (error instanceof TypeError) throw new Error("連不上服務商");
        throw error;
    } finally {
        clearTimeout(timer);
    }
}
