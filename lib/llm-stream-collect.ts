// 「一次收完」的模型請求改成邊收邊等：iPhone 的 Safari 大約 60 秒收不到任何資料就會切斷連線，
// 長的劇情、遊戲、自訂 App 整段等完才收就會斷。這裡只換傳輸方式：請求打開串流，把收到的片段拼回
// 跟非串流一模一樣的一份 JSON，後面怎麼取字、看結束原因、記錄、存檔都不用改。
//
// 她的 API 按次計費，所以這裡一律不自動再送一次：
// - 中轉站不理會串流、照樣回一整份 JSON：直接讀那一份。
// - 中轉站拒收串流（4xx）：這次照實報錯並記住，下一次改用原本的方式。
// - 收到一半斷線：報錯，由她自己按重試。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { LlmProviderKind } from "./llm-provider-adapter";
import { parseProviderStreamDelta } from "./llm-provider-adapter";
import { isThoughtPart } from "./api-helpers";
import { isStreamRejection } from "./provider-error-text";
import { createSseJsonParser } from "./sse-json";

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};

export const STREAM_BROKEN_MESSAGE = "寫到一半連線斷了，這次的內容沒有收完，再試一次";
/** 已經開始收、還沒收完就斷了 */
export class LlmStreamBrokenError extends Error {
    constructor() { super(STREAM_BROKEN_MESSAGE); this.name = "LlmStreamBrokenError"; }
}

// ── 哪些服務不收串流 ──

const NO_STREAM_KEY = "float_llm_no_stream_v1";
registerKvMigration(NO_STREAM_KEY);
/** 剛被拒收、還不確定是不是因為串流：下一次先用原本的方式試 */
const rejected = new Map<string, boolean>();
/** 連續幾次沒有任何收尾記號就結束了 */
const unfinished = new Map<string, number>();
const plainThisSession = new Set<string>();
/** 錯誤沒提到串流、但換回原本的方式就成功：兩次才算數，免得把內容太長之類的錯當成不收串流 */
const doubted = new Set<string>();

function savedPlain(): string[] {
    try {
        const list: unknown = JSON.parse(kvGet(NO_STREAM_KEY) ?? "[]");
        return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
    } catch { return []; }
}

/** 同一個服務、同一個模型一起看。網址裡的金鑰不記 */
export function streamKey(url: string, model: string): string {
    return `${url.split("?")[0].replace(/\/(?:chat\/completions|messages|models\/.*)$/, "")}|${model}`;
}

export function canStream(key: string): boolean {
    return !plainThisSession.has(key) && !rejected.has(key) && !savedPlain().includes(key);
}

function rememberPlain(key: string): void {
    const list = savedPlain();
    if (!list.includes(key)) kvSet(NO_STREAM_KEY, JSON.stringify([...list, key].slice(-20)));
}

/** 串流請求被拒收。429、5xx、金鑰錯這些跟串流無關，不記 */
export function noteStreamRejected(key: string, status: number, errorText: string): void {
    if (!isStreamRejection(status, errorText)) return;
    const aboutStream = /stream|sse/i.test(errorText);
    rejected.set(key, status === 404 || status === 405 || status === 501 || aboutStream);
}

/** 用原本的方式送完：成功就確定是串流的問題，之後都照原本的；失敗就跟串流無關，忘掉 */
export function notePlainResult(key: string, ok: boolean): void {
    const sure = rejected.get(key);
    if (sure === undefined) return;
    rejected.delete(key);
    if (!ok) return;
    if (sure) rememberPlain(key);
    else if (doubted.delete(key)) plainThisSession.add(key);
    else doubted.add(key);
}

// ── 收 ──

/** 串流中途那一段是不是在說「出錯了」；是就回它說的原因 */
export function streamErrorOf(chunk: unknown): string | null {
    const { error, type, message } = obj(chunk);
    const detail = obj(error);
    // 有的中轉站每一段都帶一個空的 error，不算
    if (type !== "error" && (typeof error === "string" ? !error : !Object.values(detail).some(Boolean))) return null;
    return [detail.code ?? detail.status, (typeof error === "string" ? error : detail.message) ?? message].filter(Boolean).join(" ") || "服務商中途回報錯誤";
}

async function readAll(response: Response, signal?: AbortSignal | null): Promise<string> {
    const reader = response.body?.getReader();
    if (!reader) return response.text();
    const decoder = new TextDecoder();
    let text = "";
    while (true) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
            chunk = await reader.read();
        } catch (error) {
            // 自己取消或等到上限的，照原本的錯誤往外丟
            if (signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) throw error;
            if (/^data:/m.test(text)) throw new LlmStreamBrokenError();
            throw error;
        }
        if (chunk.done) return text + decoder.decode();
        text += decoder.decode(chunk.value, { stream: true });
    }
}

function foldOpenAI(chunks: Json[]): Json {
    let base: Json = {};
    let content = "", reasoning = "";
    let finish: unknown, usage: unknown, whole: unknown;
    const details: unknown[] = [];
    for (const chunk of chunks) {
        base = { ...base, ...chunk };
        usage = chunk.usage ?? usage;
        const choice = obj((chunk.choices as unknown[] | undefined)?.[0]);
        finish = choice.finish_reason ?? finish;
        whole = choice.message ?? whole;
        const delta = parseProviderStreamDelta("openai-compatible", chunk);
        content += delta.content;
        reasoning += delta.reasoning;
        const more = obj(choice.delta).reasoning_details;
        if (Array.isArray(more)) details.push(...more);
    }
    const message = content || reasoning || !whole
        ? { role: "assistant", content, ...(reasoning ? { reasoning_content: reasoning } : {}), ...(details.length ? { reasoning_details: details } : {}) }
        : whole;
    return { ...base, choices: [{ index: 0, message, finish_reason: finish }], usage: usage ?? undefined };
}

function foldGemini(chunks: Json[]): Json {
    let base: Json = {}, candidate: Json = {};
    const parts: Json[] = [];
    for (const chunk of chunks) {
        base = { ...base, ...chunk };
        const next = obj((chunk.candidates as unknown[] | undefined)?.[0]);
        // 後面的片段沒帶結束原因時，不能把前面收到的蓋成空的
        candidate = { ...candidate, ...Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined && value !== null)) };
        for (const raw of (obj(next.content).parts as unknown[] | undefined) ?? []) {
            const part = obj(raw), last = parts[parts.length - 1];
            if (typeof part.text === "string" && last && typeof last.text === "string" && isThoughtPart(last) === isThoughtPart(part)) {
                parts[parts.length - 1] = { ...last, ...part, text: last.text + part.text };
            } else parts.push(part);
        }
    }
    const has = chunks.some(chunk => Array.isArray(chunk.candidates) && chunk.candidates.length > 0);
    return { ...base, ...(has ? { candidates: [{ ...candidate, content: { role: "model", ...obj(candidate.content), parts } }] } : {}) };
}

function foldAnthropic(chunks: Json[]): Json {
    let base: Json = {};
    const blocks: Json[] = [];
    for (const chunk of chunks) {
        const at = Number(chunk.index ?? 0);
        if (chunk.type === "message_start") base = { ...obj(chunk.message) };
        else if (chunk.type === "content_block_start") blocks[at] = { ...obj(chunk.content_block) };
        else if (chunk.type === "content_block_delta") {
            const delta = obj(chunk.delta), block = blocks[at] ?? { type: delta.type === "thinking_delta" ? "thinking" : "text" };
            if (typeof delta.text === "string") block.text = String(block.text ?? "") + delta.text;
            if (typeof delta.thinking === "string") block.thinking = String(block.thinking ?? "") + delta.thinking;
            blocks[at] = block;
        } else if (chunk.type === "message_delta") {
            base = { ...base, ...obj(chunk.delta), usage: { ...obj(base.usage), ...obj(chunk.usage) } };
        }
    }
    return { ...base, content: blocks.filter(Boolean) };
}

const hasEnd = (kind: LlmProviderKind, data: Json): boolean => kind === "gemini"
    // 提示詞整個被擋下時沒有候選，也算說完了
    ? Boolean(obj((data.candidates as unknown[] | undefined)?.[0]).finishReason || obj(data.promptFeedback).blockReason)
    : kind === "anthropic" ? Boolean(data.stop_reason)
        : Boolean(obj((data.choices as unknown[] | undefined)?.[0]).finish_reason);

/** 把回應讀成跟非串流一樣的一份 JSON。對方沒照串流回也讀得懂 */
export async function readLlmJson(response: Response, kind: LlmProviderKind, key: string, signal?: AbortSignal | null): Promise<Json> {
    // 測試或外掛給的簡化回應只有 json()
    if (typeof response.text !== "function") return obj(await (response as Response).json());
    const text = await readAll(response, signal);
    if (!/^data:/m.test(text)) {
        const whole: unknown = JSON.parse(text);
        return Array.isArray(whole) ? fold(kind, whole.map(obj)) : obj(whole);
    }
    const parser = createSseJsonParser();
    const chunks: Json[] = [];
    for (const event of text.replace(/\r\n/g, "\n").split("\n\n")) for (const item of parser.pushEvent(event)) chunks.push(obj(item));
    for (const item of parser.flush()) chunks.push(obj(item));
    const failed = chunks.find(chunk => streamErrorOf(chunk) !== null);
    const data = fold(kind, chunks.filter(chunk => streamErrorOf(chunk) === null));
    // 還沒寫就報錯：把錯誤原樣交出去；寫到一半才報錯：跟斷線一樣
    if (failed) {
        if (chunks.some(chunk => parseProviderStreamDelta(kind, chunk).content)) throw new LlmStreamBrokenError();
        return failed;
    }
    if (hasEnd(kind, data) || /^data:\s*\[DONE\]/m.test(text)) {
        unfinished.delete(key);
        return data;
    }
    // Gemini、Anthropic 官方一定會說為什麼結束；沒說就是被切斷了
    if (kind !== "openai-compatible") throw new LlmStreamBrokenError();
    // 中轉站沒給任何收尾記號：分不出寫完了還是斷了。先照「沒寫完」交出去，由各頁決定留不留；
    // 連兩次都這樣就是這個中轉站的習慣，之後改回原本的方式
    const times = (unfinished.get(key) ?? 0) + 1;
    unfinished.set(key, times);
    if (times >= 2) rememberPlain(key);
    const choice = obj((data.choices as unknown[])[0]);
    return { ...data, choices: [{ ...choice, finish_reason: "length" }] };
}

function fold(kind: LlmProviderKind, chunks: Json[]): Json {
    if (chunks.length === 0) return {};
    return kind === "gemini" ? foldGemini(chunks) : kind === "anthropic" ? foldAnthropic(chunks) : foldOpenAI(chunks);
}
