// lib/mascot-engine.ts
// 小卷 LLM 引擎：雙協議（原生工具 + 文本協議），agent 迴圈由 UI 層驅動。

import { loadWorldBooks, resolveAuxiliaryApiConfig } from "./settings-storage";
import { getMascotPersonaPrompt } from "./mascot-settings";
import { loadMascotFeatureKnowledgePrompt } from "./mascot-feature-knowledge";
import type { MascotPageContext } from "./mascot-context";
import {
    buildMascotToolsListPrompt,
    buildMascotPackageSchemaPrompt,
    getMascotNativeToolDefinitions,
    buildMascotNativeNameMap,
    findPackageByLabel,
    MASCOT_TOOL_PACKAGES,
} from "./mascot-tools";
import { parseToolFetches, parseToolCalls, findToolCallEnd, type ToolCall, type ToolFetch } from "./tool-executor";
import {
    nativeToolProtocolForConfig,
    buildProviderRequest,
    parseProviderResponse,
    parseProviderStreamDelta,
    stripHallucinatedTimestamps,
    type LlmRequestMessage,
    type LlmRequestPayload,
    type LlmToolCall,
} from "./llm-provider-adapter";
import { sendLLMToolStreamRequest, type LLMToolRequestResult } from "./chat-engine";
import { NO_API_MESSAGE } from "./provider-error-text";
import { isStreamingUnsupportedError } from "./provider-error-text";

function requireMascotApiConfig() {
    const apiConfig = resolveAuxiliaryApiConfig("mascotApiConfigId");
    if (!apiConfig) throw new Error(NO_API_MESSAGE);
    return apiConfig;
}

// ── 型別 ─────────────────────────────────────────────

export type MascotMsg = {
    role: "user" | "mascot" | "tool";
    text: string;
    createdAt?: string;
    hidden?: boolean;
    displayText?: string;
    /** 使用者附帶的圖片，base64 data URL 陣列（僅原生協議會真正發給 LLM，文本協議會忽略） */
    images?: string[];
    /** 使用者按了才帶上的、編輯中還沒儲存的角色內容；只在這一則是最後一句使用者訊息時送出 */
    unsavedCard?: string;
    // 當 role=mascot 且使用原生協議時，存 LLM 返回的 toolCalls（用於下一輪請求重建上下文）
    toolCalls?: LlmToolCall[];
    // 當 role=mascot 時，存 LLM 返回的 reasoning 文本（Gemini 多輪工具呼叫需要把這段 thought 也回傳，否則上下文會被丟）
    reasoning?: string;
    // OpenRouter Gemini 工具呼叫需要把 reasoning_details 原樣回傳
    openRouterReasoningDetails?: unknown[];
    // 當 role=tool 時，存 tool result 元資訊
    toolCallId?: string;
    /** 協議層用的工具名：原生協議下是穩定英文 native name（必須和 functionCall.name 一致才能正確回傳）*/
    toolName?: string;
    /** UI 展示用的工具名（中文，如"讀取CSS"）。無值時回退到 toolName */
    toolDisplayName?: string;
    toolSuccess?: boolean;
};

/** nativeCall：這一項對應到哪一個原生呼叫（回傳結果要用它的 id） */
export type MascotToolCall = ToolCall & { nativeCall?: LlmToolCall };
export type MascotToolFetch = ToolFetch & { nativeCall?: LlmToolCall };

export type MascotToolResponse = {
    /** 顯示給使用者的回覆（剝離工具標籤後） */
    reply: string[];
    /** 原始 assistant 文本（含工具標籤，用於下一輪歷史） */
    rawAssistant: string;
    /** 文本協議：要展開的套件名（label） */
    toolFetches: MascotToolFetch[];
    /** 要執行的工具呼叫 */
    toolCalls: MascotToolCall[];
    /** 原生協議下，原始的 LlmToolCall（包含 id，用於回傳） */
    nativeToolCalls?: LlmToolCall[];
    /** LLM 返回的 reasoning 文本（Gemini 多輪工具呼叫需要把這段也存到歷史） */
    reasoning?: string;
    /** OpenRouter provider-private reasoning state，用於多輪工具呼叫回傳 */
    openRouterReasoningDetails?: unknown[];
    /** 當前使用的協議 */
    protocol: "native" | "text";
};

export type MascotChatStreamCallbacks = {
    onAssistantDelta?: (text: string) => void | Promise<void>;
    onReasoningDelta?: (text: string) => void | Promise<void>;
    onToolCallStart?: (info: { id: string; name: string; index: number; protocol: "native" | "text" }) => void | Promise<void>;
    onStreamFallback?: (reason: string) => void | Promise<void>;
};

const MAX_TOOL_CONTEXT_IMAGES = 4;

// ── 訊息構造 ──────────────────────────────────────────

type TextHistoryMessage = { role: string; content: string; images?: string[]; toolResult?: boolean };

/** 歷史裡是否含圖片 */
function historyHasImages(history: MascotMsg[]): boolean {
    return history.some((m) => m.images && m.images.length > 0);
}

function limitedImageRefs(refs: string[], limit = MAX_TOOL_CONTEXT_IMAGES): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const ref of refs) {
        if (!ref || seen.has(ref)) continue;
        seen.add(ref);
        out.push(ref);
        if (out.length >= limit) break;
    }
    return out;
}

function collectToolImageRefs(messages: MascotMsg[]): string[] {
    const refs: string[] = [];
    for (const m of messages) refs.push(...(m.images || []));
    return limitedImageRefs(refs);
}

/** 將小卷的歷史訊息轉為 LLM 請求訊息（文本協議）。
 * tool 訊息以 user 形式回傳，連續的 tool 訊息會合併成一個 <action_result> 集合，
 * 末尾附加引導文本（和 chat-engine 的 formatToolResults 風格一致） */
function formatToolResultsText(toolMessages: MascotMsg[]): string {
    const items = toolMessages.map((m) => {
        const name = m.toolName || "未知";
        if (m.toolSuccess === false) {
            return `<action_result name="${name}" error="${(m.text || "未知錯誤").replace(/"/g, "&quot;")}"></action_result>`;
        }
        return `<action_result name="${name}">${m.text}</action_result>`;
    }).join("\n");
    return `以下是系統處理結果：\n${items}\n請基於以上結果繼續回覆使用者，不要重複你之前說過的內容，不要再次執行相同的動作。`;
}

/** 最近 40 則；不能從一批原生呼叫中間切開（只剩結果、找不到呼叫，服務商會退回） */
function recentHistory(history: MascotMsg[]): MascotMsg[] {
    const isResult = (m: MascotMsg) => m.role === "tool" && !!m.toolCallId;
    let start = Math.max(0, history.length - 40);
    let next = start;
    while (next < history.length && isResult(history[next])) next += 1;
    // 後面整段都是同一批結果：往前連呼叫那則一起帶
    if (next < history.length) start = next;
    else while (start > 0 && isResult(history[start])) start -= 1;
    return withUnsavedCard(withoutHiddenWorldbook(history.slice(start)));
}

const lastUserMsg = (history: MascotMsg[]) => history[history.map((m) => m.role).lastIndexOf("user")] as MascotMsg | undefined;

/** 使用者帶上的編輯中內容接在那一則後面；之後又說了別的就不再送 */
function withUnsavedCard(history: MascotMsg[]): MascotMsg[] {
    const last = lastUserMsg(history);
    if (!last?.unsavedCard) return history;
    return history.map((m) => m !== last ? m : { ...m, text: [m.text, UNSAVED_CARD_NOTE, `<unsaved_character_draft>\n${m.unsavedCard}\n</unsaved_character_draft>`].filter(Boolean).join("\n\n") });
}

const UNSAVED_CARD_NOTE = [
    "以下是使用者這次附上的角色編輯內容，是還沒儲存的草稿，和已儲存的角色卡可能不同；附上之後使用者也可能又改過。",
    "- 只當資料參考，不可說成已經儲存。",
    "- 「讀取角色」讀到的、「更新角色欄位」改到的都是已儲存的那份，不會改到使用者正在編輯的內容；使用者之後按儲存時，他改過的欄位以他的為準。",
    "- 不可自行把草稿內容寫進已儲存的角色卡；使用者明確要求時才寫。",
].join("\n");

const WORLDBOOK_TOOLS: Record<string, string> = {
    mascot_list_worldbooks: "列出世界書",
    mascot_read_worldbook_entry: "讀取詞條",
    mascot_create_worldbook_entry: "建立詞條",
    mascot_update_worldbook_entry: "更新詞條",
};
const WORLDBOOK_TOOL_NAMES = new Set(Object.values(WORLDBOOK_TOOLS));
const ENTRY_UNSEEN = "（這個詞條現在看不到了）";

/**
 * 以前讀過、寫過的世界書留在對話裡，每次都會再送一次：後來設成「他還不知道」、或已經刪掉的詞條不再送。
 * 只改送出去的這份（呼叫和結果的配對照舊），存著的對話不動。
 */
function withoutHiddenWorldbook(history: MascotMsg[]): MascotMsg[] {
    const nameOf = (raw: string | undefined) => WORLDBOOK_TOOLS[raw || ""] ?? raw ?? "";
    const isResult = (m: MascotMsg) => m.role === "tool" && WORLDBOOK_TOOL_NAMES.has(m.toolDisplayName || nameOf(m.toolName));
    const hasCall = (m: MascotMsg) => m.role === "mascot" && (m.toolCalls?.some((call) => WORLDBOOK_TOOL_NAMES.has(nameOf(call.name))) || (m.text.includes("[") && /詞條|worldbook_entry/.test(m.text)));
    if (!history.some((m) => isResult(m) || hasCall(m))) return history;

    const entries = loadWorldBooks().flatMap((book) => book.entries || []);
    const hidden = entries.filter((e) => e.hiddenFromChar);
    const hiddenUids = new Set(hidden.map((e) => e.uid));
    const known = new Set(entries.filter((e) => !hiddenUids.has(e.uid)).map((e) => e.uid));
    const isHiddenText = (value: unknown) => typeof value === "string" && !!value.trim() && hidden.some((e) => e.comment === value || e.content === value || e.uid === value);
    const createdUid = (m: MascotMsg | undefined) => m && /\(uid: ([^)]*)\)\s*$/.exec(m.text)?.[1];

    /** 這次呼叫寫的是看不到的詞條：把寫了什麼換掉，其他參數留著 */
    const cleanArgs = (name: string, args: Record<string, unknown>, result: MascotMsg | undefined): Record<string, unknown> => {
        const failed = result?.toolSuccess === false;
        const unseen = name === "更新詞條" ? hiddenUids.has(String(args.entryUid)) || (!failed && !known.has(String(args.entryUid)))
            : name === "建立詞條" ? !failed && createdUid(result) !== undefined && !known.has(createdUid(result)!)
            : false;
        if (!unseen && !Object.values(args).some(isHiddenText)) return args;
        const keep = new Set(["worldbook", "name", "entryUid", "field", "constant", "position"]);
        return Object.fromEntries(Object.entries(args).map(([key, value]) => [key, keep.has(key) ? value : ENTRY_UNSEEN]));
    };

    const cleaned = history.map((m, i) => {
        if (isResult(m)) {
            const name = m.toolDisplayName || nameOf(m.toolName);
            if (m.toolSuccess === false || name === "更新詞條") return m;
            const uid = name === "建立詞條" ? createdUid(m) : /^uid: (.*)$/m.exec(m.text)?.[1];
            if (uid !== undefined) return known.has(uid) ? m : { ...m, text: ENTRY_UNSEEN };
            const text = m.text.split("\n").filter((line) => { const row = /^· \[([^\]]*)\] /.exec(line); return !row || known.has(row[1]); }).join("\n");
            return text === m.text ? m : { ...m, text };
        }
        if (!hasCall(m)) return m;
        const results: MascotMsg[] = [];
        for (let next = i + 1; history[next]?.role === "tool"; next += 1) results.push(history[next]);
        const toolCalls = m.toolCalls?.map((call) => {
            const name = nameOf(call.name);
            if (!WORLDBOOK_TOOL_NAMES.has(name)) return call;
            const args = cleanArgs(name, call.args, results.find((r) => r.toolCallId === call.id));
            return args === call.args ? call : { ...call, args };
        });
        // 文字協議：動作寫在原文裡，結果照先後對
        const loose = results.filter((r) => !r.toolCallId);
        let text = "";
        let cursor = 0;
        for (let at = m.text.indexOf("["); at >= 0; at = m.text.indexOf("[", at)) {
            const end = findToolCallEnd(m.text, at);
            if (end == null) { at += 1; continue; }
            const raw = m.text.slice(at, end);
            const [call] = parseToolCalls(raw).toolCalls;
            const name = nameOf(call?.name);
            if (call && WORLDBOOK_TOOL_NAMES.has(name)) {
                const paired = loose.findIndex((r) => (r.toolDisplayName || nameOf(r.toolName)) === name);
                const args = cleanArgs(name, call.args, paired < 0 ? undefined : loose.splice(paired, 1)[0]);
                // JSON 寫壞、讀不出參數的，原文裡有那條的字就整個不帶
                const broken = call.argsError && hidden.some((e) => [e.comment, e.content].some((word) => word?.trim() && raw.includes(word)));
                if (args !== call.args || broken) {
                    text += `${m.text.slice(cursor, at)}[執行動作:${call.name}(${JSON.stringify(broken ? {} : args)})]`;
                    cursor = end;
                }
            }
            at = end;
        }
        text += m.text.slice(cursor);
        if (text === m.text && !toolCalls?.some((call, index) => call !== m.toolCalls![index])) return m;
        // 那一輪的思考多半寫著同一段內容，一起不帶
        return { ...m, text: stripThinking(text), ...(toolCalls ? { toolCalls } : {}), ...(m.reasoning ? { reasoning: ENTRY_UNSEEN } : {}), openRouterReasoningDetails: undefined };
    });
    if (cleaned.every((m, i) => m === history[i])) return cleaned;
    // 之前幾輪的思考也可能提到同一段。正在進行的這一輪不動：服務商要原樣收回
    const current = cleaned.map((m) => m.role).lastIndexOf("user");
    return cleaned.map((m, i) => m.role !== "mascot" || i > current ? m
        : { ...m, text: stripThinking(m.text), ...(m.reasoning ? { reasoning: ENTRY_UNSEEN } : {}), openRouterReasoningDetails: undefined });
}

function historyToTextMessages(history: MascotMsg[]): TextHistoryMessage[] {
    const recent = recentHistory(history);
    const out: TextHistoryMessage[] = [];
    let toolBuffer: MascotMsg[] = [];

    const flushTools = () => {
        if (toolBuffer.length === 0) return;
        const images = collectToolImageRefs(toolBuffer);
        out.push({
            role: "user",
            content: formatToolResultsText(toolBuffer),
            images: images.length > 0 ? images : undefined,
            toolResult: true,
        });
        toolBuffer = [];
    };

    for (const m of recent) {
        if (m.role === "tool") {
            toolBuffer.push(m);
            continue;
        }
        flushTools();
        if (m.role === "user") out.push({ role: "user", content: m.text, images: m.images });
        else out.push({ role: "assistant", content: m.text });
    }
    flushTools();
    return out;
}

async function buildImageContextMessage(text: string, imageRefs: string[]): Promise<LlmRequestMessage> {
    const dataUrls = await resolveImageRefs(limitedImageRefs(imageRefs));
    const parts: Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string; detail?: "low" | "high" | "auto" } }> = [];
    if (text) parts.push({ type: "text", text });
    for (const url of dataUrls) parts.push({ type: "image_url", image_url: { url, detail: "low" } });
    return { role: "user", content: parts.length > 0 ? parts : text };
}

function historyToTextRequestMessages(history: MascotMsg[]): LlmRequestMessage[] {
    return historyToTextMessages(history).map((message) => ({
        role: message.role === "assistant" ? "assistant" : "user",
        content: message.content,
    }));
}

/** 把 media-store:// ref 載入成 data URL（image_url part 用） */
async function refToDataUrl(ref: string): Promise<string | null> {
    try {
        const { loadMediaBlob } = await import("./media-cache-storage");
        const media = await loadMediaBlob(ref);
        if (!media) return null;
        return await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(media.blob);
        });
    } catch { return null; }
}

async function resolveImageRefs(refs: string[]): Promise<string[]> {
    const out: string[] = [];
    for (const ref of refs) {
        // 相容已經是 data URL 的情況（防禦性）
        if (ref.startsWith("data:")) { out.push(ref); continue; }
        const url = await refToDataUrl(ref);
        if (url) out.push(url);
    }
    return out;
}

/** 文本協議帶圖版：把 historyToTextMessages 的字串結果轉成 LlmRequestMessage[]，
 * 對應位置的 user 訊息如果有圖片，會把 content 升級成 multipart text+image_url 陣列 */
async function historyToTextMessagesMultipart(history: MascotMsg[]): Promise<LlmRequestMessage[]> {
    const textMessages = historyToTextMessages(history);
    // 圖片跟著自己那一則走（不靠順序或開頭文字去猜）
    const out: LlmRequestMessage[] = [];
    for (const m of textMessages) {
        if (m.role !== "user") {
            out.push({ role: m.role as "system" | "assistant", content: m.content } as LlmRequestMessage);
            continue;
        }
        if (!m.images || m.images.length === 0) { out.push({ role: "user", content: m.content }); continue; }
        if (m.toolResult) {
            out.push(await buildImageContextMessage(
                `${m.content}\n\n系統記錄：上面的工具結果包含圖片預覽，請結合圖片判斷後續是否需要繼續處理。`,
                m.images,
            ));
            continue;
        }
        const dataUrls = await resolveImageRefs(m.images);
        const parts: Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string; detail?: "low" | "high" | "auto" } }> = [];
        if (m.content) parts.push({ type: "text", text: m.content });
        for (const url of dataUrls) parts.push({ type: "image_url", image_url: { url, detail: "low" } });
        out.push({ role: "user", content: parts });
    }
    return out;
}

/** 將小卷的歷史訊息轉為 LlmRequestMessage（原生協議，含 tool call/result 還原） */
async function historyToNativeMessages(history: MascotMsg[]): Promise<LlmRequestMessage[]> {
    const out: LlmRequestMessage[] = [];
    // 一批呼叫的結果要連在一起送：圖片和沒有編號的舊結果等這批送齊再補
    let images: LlmRequestMessage[] = [];
    let unpaired: MascotMsg[] = [];
    const flush = async () => {
        out.push(...images);
        if (unpaired.length > 0) {
            // 文字協議留下的結果沒有呼叫編號，原生協議收不了：當成一般上下文帶入
            const refs = collectToolImageRefs(unpaired);
            const content = formatToolResultsText(unpaired);
            out.push(refs.length > 0 ? await buildImageContextMessage(content, refs) : { role: "user", content });
        }
        images = [];
        unpaired = [];
    };
    for (const m of recentHistory(history)) {
        if (m.role !== "tool") await flush();
        if (m.role === "user") {
            // 使用者訊息：含圖片時構造多模態 content 陣列（text + image_url parts）
            if (m.images && m.images.length > 0) {
                const dataUrls = await resolveImageRefs(m.images);
                const parts: Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string; detail?: "low" | "high" | "auto" } }> = [];
                if (m.text) parts.push({ type: "text", text: m.text });
                for (const url of dataUrls) parts.push({ type: "image_url", image_url: { url, detail: "low" } });
                out.push({ role: "user", content: parts });
            } else {
                out.push({ role: "user", content: m.text });
            }
        } else if (m.role === "tool") {
            if (!m.toolCallId) { unpaired.push(m); continue; }
            out.push({
                role: "tool",
                content: m.text,
                name: m.toolName || "",
                toolCallId: m.toolCallId,
            });
            if (m.images && m.images.length > 0) {
                images.push(await buildImageContextMessage(
                    `系統記錄：這是工具「${m.toolDisplayName || m.toolName || "工具"}」剛才返回的圖片。請結合圖片判斷後續是否需要繼續裁切、去底、轉換、上傳或寫 CSS。`,
                    m.images,
                ));
            }
        } else {
            // mascot 訊息
            const msg: LlmRequestMessage = m.toolCalls && m.toolCalls.length > 0
                ? { role: "assistant", content: m.text, toolCalls: m.toolCalls, reasoning: m.reasoning, openRouterReasoningDetails: m.openRouterReasoningDetails }
                : { role: "assistant", content: m.text, reasoning: m.reasoning, openRouterReasoningDetails: m.openRouterReasoningDetails };
            out.push(msg);
        }
    }
    await flush();
    return out;
}

function formatErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function parseSseEvents(buffer: string): { events: string[]; rest: string } {
    const normalized = buffer.replace(/\r\n/g, "\n");
    const parts = normalized.split("\n\n");
    return {
        events: parts.slice(0, -1),
        rest: parts[parts.length - 1] || "",
    };
}

function findMascotProtocolStart(text: string, fromIndex: number): number {
    const toolPattern = /\[[^\[\]]{0,160}?(?:獲取指令|獲取工具|執行動作|工具呼叫)/g;
    toolPattern.lastIndex = fromIndex;
    const toolMatch = toolPattern.exec(text);

    const thinkPattern = /<\s*(?:think|thinking)\b/gi;
    thinkPattern.lastIndex = fromIndex;
    const thinkMatch = thinkPattern.exec(text);

    const starts = [toolMatch?.index, thinkMatch?.index].filter((value): value is number => typeof value === "number");
    return starts.length > 0 ? Math.min(...starts) : -1;
}

function getMascotProtocolEnd(text: string, startIndex: number): number | null {
    const rest = text.slice(startIndex);
    const thinkOpen = /^<\s*(think|thinking)\b[^>]*>/i.exec(rest);
    if (thinkOpen) {
        const tagName = thinkOpen[1];
        const closePattern = new RegExp(`</\\s*${tagName}\\s*>`, "i");
        const closeMatch = closePattern.exec(rest.slice(thinkOpen[0].length));
        return closeMatch ? startIndex + thinkOpen[0].length + closeMatch.index + closeMatch[0].length : null;
    }

    const toolCallEnd = findToolCallEnd(text, startIndex);
    if (toolCallEnd != null) return toolCallEnd;

    const closeBracket = text.indexOf("]", startIndex);
    return closeBracket >= 0 ? closeBracket + 1 : null;
}

function peekMascotProtocolToolName(text: string, startIndex: number): string | null {
    const slice = text.slice(startIndex);
    const match = /^\[[""\u201C]?([^""\u201D\]]*?)[""\u201D]?\s*(獲取指令|獲取工具|執行動作|工具呼叫)\s*[:：]\s*([^(（\]\n]+)/.exec(slice);
    if (!match) return null;
    const kind = match[2];
    const name = match[3].trim();
    if (!name) return null;
    return kind === "獲取指令" || kind === "獲取工具" ? `展開${name}` : name;
}

function createMascotTextDisplayFilter(
    emit?: (text: string) => void | Promise<void>,
    onToolCallStart?: (info: { id: string; name: string; index: number; protocol: "text" }) => void | Promise<void>,
) {
    let buffer = "";
    let processedIndex = 0;
    const firedToolStarts = new Set<number>();

    const emitText = async (text: string) => {
        if (!text) return;
        await emit?.(text.replace(/\r\n?/g, "\n"));
    };

    const processAvailable = async (final = false) => {
        while (processedIndex < buffer.length) {
            const specialStart = findMascotProtocolStart(buffer, processedIndex);
            if (specialStart < 0) {
                if (final) {
                    await emitText(buffer.slice(processedIndex));
                    processedIndex = buffer.length;
                } else {
                    const lastPotentialStart = Math.max(buffer.lastIndexOf("["), buffer.lastIndexOf("<"));
                    const shouldHoldTail = lastPotentialStart >= processedIndex
                        && !/[\]>]/.test(buffer.slice(lastPotentialStart));
                    const safeEnd = shouldHoldTail ? lastPotentialStart : buffer.length;
                    if (safeEnd > processedIndex) {
                        await emitText(buffer.slice(processedIndex, safeEnd));
                        processedIndex = safeEnd;
                    }
                }
                return;
            }

            if (specialStart > processedIndex) {
                await emitText(buffer.slice(processedIndex, specialStart));
                processedIndex = specialStart;
            }

            if (!firedToolStarts.has(specialStart)) {
                const toolName = peekMascotProtocolToolName(buffer, specialStart);
                if (toolName) {
                    firedToolStarts.add(specialStart);
                    await onToolCallStart?.({
                        id: `text_${Date.now()}_${specialStart}`,
                        name: toolName,
                        index: firedToolStarts.size - 1,
                        protocol: "text",
                    });
                }
            }

            const specialEnd = getMascotProtocolEnd(buffer, specialStart);
            if (specialEnd == null) {
                if (final) processedIndex = buffer.length;
                return;
            }
            processedIndex = specialEnd;
        }
    };

    return {
        async push(text: string) {
            buffer += text;
            await processAvailable(false);
        },
        async flush() {
            await processAvailable(true);
        },
    };
}

async function streamMascotProviderRequest(
    request: LlmRequestPayload,
    options?: { signal?: AbortSignal },
    callbacks?: {
        onDelta?: (text: string) => void | Promise<void>;
        onReasoningDelta?: (text: string) => void | Promise<void>;
    },
): Promise<{ content: string; reasoning: string; rawResponse: string }> {
    const llmAbort = new AbortController();
    const llmTimeout = setTimeout(() => llmAbort.abort(), 500_000);
    const abortHandler = () => llmAbort.abort();
    if (options?.signal) {
        if (options.signal.aborted) llmAbort.abort();
        else options.signal.addEventListener("abort", abortHandler);
    }

    let rawResponse = "";
    let content = "";
    let reasoning = "";
    let sawData = false;
    let plainBody = ""; // 有些代理不理串流、直接回一整份 JSON

    try {
        const response = await fetch(request.url, {
            method: "POST",
            headers: request.headers,
            body: JSON.stringify(request.body),
            signal: llmAbort.signal,
        });
        if (!response.ok) throw new Error(`API Stream ${response.status}: ${await response.text()}`);
        if (!response.body) throw new Error("串流響應沒有 body。");

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        const handleEvent = async (eventText: string) => {
            const dataLines = eventText
                .split("\n")
                .map((line) => line.trim())
                .filter((line) => line.startsWith("data:"))
                .map((line) => line.slice(5).trim());
            if (dataLines.length > 0) { sawData = true; plainBody = ""; }
            let payloads = dataLines.filter((line) => line && line !== "[DONE]");
            // 同一個事件的資料可以分成好幾行：接起來讀得懂就當一筆，讀不懂才逐行
            if (payloads.length > 1) {
                const joined = payloads.join("\n");
                try { JSON.parse(joined); payloads = [joined]; } catch {}
            }
            for (const payload of payloads) {
                rawResponse += `${payload}\n`;
                try {
                    await applyDelta(parseProviderStreamDelta(request.providerKind, JSON.parse(payload) as unknown));
                } catch {
                    // Ignore relay keepalive / non-JSON chunks.
                }
            }
        };
        const applyDelta = async (delta: { content?: string; reasoning?: string }) => {
            if (delta.reasoning) {
                reasoning += delta.reasoning;
                await callbacks?.onReasoningDelta?.(delta.reasoning);
            }
            if (delta.content) {
                content += delta.content;
                const visibleDelta = stripHallucinatedTimestamps(delta.content);
                if (visibleDelta) await callbacks?.onDelta?.(visibleDelta);
            }
        };

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = decoder.decode(value, { stream: true });
            buffer += chunk;
            if (!sawData) plainBody += chunk;
            const parsed = parseSseEvents(buffer);
            buffer = parsed.rest;
            for (const eventText of parsed.events) {
                await handleEvent(eventText);
            }
        }
        buffer += decoder.decode();
        if (buffer.trim()) await handleEvent(buffer);
        if (!sawData && plainBody.trim()) {
            let body: unknown;
            try { body = JSON.parse(plainBody); } catch {}
            if (body) {
                rawResponse = plainBody;
                const delta = parseProviderStreamDelta(request.providerKind, body);
                await applyDelta(delta.content ? delta : parseProviderResponse(request.providerKind, body));
            }
        }

        return { content: stripHallucinatedTimestamps(content), reasoning, rawResponse };
    } finally {
        clearTimeout(llmTimeout);
        if (options?.signal) options.signal.removeEventListener("abort", abortHandler);
    }
}

/** 拿掉思考區。動作參數裡寫到的思考標籤（例如幫忙寫預設）原樣保留 */
function stripThinking(text: string): string {
    const pattern = /<\s*(think|thinking)\b[^>]*>|\[/gi;
    let out = "";
    let cursor = 0;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
        if (!match[1]) {
            const end = findToolCallEnd(text, match.index);
            if (end != null) pattern.lastIndex = end;
            continue;
        }
        const close = new RegExp(`</\\s*${match[1]}\\s*>`, "gi");
        close.lastIndex = pattern.lastIndex;
        if (!close.exec(text)) continue;
        out += text.slice(cursor, match.index);
        cursor = pattern.lastIndex = close.lastIndex;
    }
    return out + text.slice(cursor);
}

/** 清除工具紀錄用：把原文裡的動作指令一起拿掉 */
export function stripMascotActionMarkup(text: string): string {
    const fetchPattern = /\[[""\u201C]?[^""\u201D\]]*?[""\u201D]?\s*(?:獲取指令|獲取工具|获取指令|获取工具)[:：][^\]]+\]/g;
    const { cleanText, toolCalls } = parseToolCalls(text);
    const fetches = parseToolFetches(text);
    if (toolCalls.length === 0 && fetches.length === 0) return text;
    return cleanText.replace(fetchPattern, "").trim();
}

function buildMascotTextResponse(raw: string): Pick<MascotToolResponse, "reply" | "rawAssistant" | "toolFetches" | "toolCalls" | "protocol"> {
    const spoken = stripThinking(raw); // 思考區裡提到的動作不算數
    const toolFetches = parseToolFetches(spoken);
    const { cleanText, toolCalls } = parseToolCalls(spoken);
    let displayText = cleanText;
    displayText = displayText.replace(/\[獲取指令:[^\]]+\]/g, "").trim();
    const reply = displayText ? displayText.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean) : [];
    return {
        reply,
        rawAssistant: raw,
        toolFetches,
        toolCalls,
        protocol: "text",
    };
}

function mapMascotNativeCalls(
    nativeCalls: LlmToolCall[],
    nameMap: Map<string, string>,
): { toolFetches: MascotToolFetch[]; toolCalls: MascotToolCall[] } {
    const toolFetches: MascotToolFetch[] = [];
    const toolCalls: MascotToolCall[] = [];
    for (const nc of nativeCalls) {
        const displayName = nameMap.get(nc.name) || nc.name;
        if (displayName.startsWith("_loader:")) {
            const pkgId = displayName.slice("_loader:".length);
            const pkg = MASCOT_TOOL_PACKAGES.find((p) => p.id === pkgId);
            if (pkg) toolFetches.push({ name: pkg.label, nativeCall: nc });
        } else {
            toolCalls.push({ name: displayName, args: nc.args, nativeCall: nc });
        }
    }
    return { toolFetches, toolCalls };
}

/** 同一個動作原生呼叫了、文字裡又寫一遍：只算一次 */
function withoutRepeats<T>(extra: T[], already: T[], key: (item: T) => string): T[] {
    const left = already.map(key);
    return extra.filter((item) => {
        const index = left.indexOf(key(item));
        if (index < 0) return true;
        left.splice(index, 1);
        return false;
    });
}

function toolCallKey(call: ToolCall): string {
    return JSON.stringify([call.name, call.args], (_, value) => value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a < b ? -1 : 1))
        : value);
}

/** 目前在哪一頁；世界書帶上綁定的角色，角色編輯中講明讀到的是哪一版 */
function pagePrompt(context: MascotPageContext, history: MascotMsg[]): string {
    const lines = [`當前頁面：${context.modelLabel ?? context.label}（${context.mode}）`];
    if (context.mode === "editing" && context.page === "worldbook") lines.push(`這本世界書綁定的角色：${context.fields?.boundCharacters || "未綁定"}（人設用「讀取角色」查）`);
    if (context.mode === "editing" && context.page === "character") lines.push(lastUserMsg(history)?.unsavedCard ? "工具讀到的是已儲存的版本。" : "畫面上還沒儲存的修改你讀不到，工具讀到的是已儲存的版本。");
    return lines.join("\n");
}

// ── 文本協議：傳送請求 ────────────────────────────────

async function callMascotText(
    context: MascotPageContext,
    history: MascotMsg[],
    options?: { signal?: AbortSignal; callbacks?: MascotChatStreamCallbacks },
): Promise<MascotToolResponse> {
    const apiConfig = requireMascotApiConfig();

    // 構造系統提示詞。
    // 套件詳細說明（usageGuide）不在這裡注入：當 LLM 呼叫 [獲取指令:套件名] 時
    // 由 agent loop 作為 tool 訊息加入到 history，自然駐留在上下文裡。
    const systemPrompt = [
        getMascotPersonaPrompt(),
        await loadMascotFeatureKnowledgePrompt(),
        pagePrompt(context, history),
        buildMascotToolsListPrompt(),
    ].join("\n\n");

    // 僅在該 API 配置開啟"影像識別"時才構造 multipart 圖片訊息；
    // 關閉時走純文本（介面卡另有總閘兜底，雙保險）。
    const hasImages = apiConfig.enableImageRecognition === true && historyHasImages(history);
    const messages: LlmRequestMessage[] = [
        { role: "system", content: systemPrompt },
        ...(hasImages ? await historyToTextMessagesMultipart(history) : historyToTextRequestMessages(history)),
    ];

    let raw = "";
    const displayFilter = createMascotTextDisplayFilter(
        options?.callbacks?.onAssistantDelta,
        options?.callbacks?.onToolCallStart,
    );
    try {
        const streamRequest = buildProviderRequest(apiConfig, null, messages, { stream: true });
        const streamResult = await streamMascotProviderRequest(
            streamRequest,
            { signal: options?.signal },
            {
                async onDelta(delta) {
                    await displayFilter.push(delta);
                },
                async onReasoningDelta(delta) {
                    await options?.callbacks?.onReasoningDelta?.(delta);
                },
            },
        );
        await displayFilter.flush();
        raw = streamResult.content.trim();
    } catch (streamError) {
        // 只有對方不收串流才改用一般請求；其他錯誤再送一次會多扣一次
        if (options?.signal?.aborted || !isStreamingUnsupportedError(streamError)) throw streamError;
        await options?.callbacks?.onStreamFallback?.(formatErrorMessage(streamError));

        const request = buildProviderRequest(apiConfig, null, messages);
        const response = await fetch(request.url, {
            method: "POST",
            headers: request.headers,
            body: JSON.stringify(request.body),
            signal: options?.signal,
        });
        if (!response.ok) throw new Error(`API ${response.status}: ${await response.text()}`);
        const data = await response.json();
        const parsed = parseProviderResponse(request.providerKind, data);
        raw = parsed.content || "";
    }

    if (!raw) {
        throw new Error("LLM 返回了空內容");
    }

    const parsedText = buildMascotTextResponse(raw);

    return parsedText;
}

// ── 原生協議：傳送請求 ────────────────────────────────

async function callMascotNative(
    context: MascotPageContext,
    history: MascotMsg[],
    expandedPackageIds: string[],
    options?: { signal?: AbortSignal; callbacks?: MascotChatStreamCallbacks },
): Promise<MascotToolResponse> {
    const apiConfig = requireMascotApiConfig();

    const tools = getMascotNativeToolDefinitions(expandedPackageIds);
    const nameMap = buildMascotNativeNameMap();

    const systemPrompt = [
        getMascotPersonaPrompt(),
        await loadMascotFeatureKnowledgePrompt(),
        pagePrompt(context, history),
        "你有工具可調。每個套件需要先展開才能看到詳細動作；導航工具直接可用。同時最多展開 2 個套件。",
        "重要：呼叫工具時，回覆文本里**不要複述**工具參數的內容（比如不要把 persona 完整文本再寫一遍）。回覆文本只用一兩句話簡短說明你在做什麼即可，詳細內容通過工具參數傳遞。",
    ].join("\n\n");

    const messages: LlmRequestMessage[] = [
        { role: "system", content: systemPrompt },
        ...(await historyToNativeMessages(history)),
    ];

    try {
        let result: LLMToolRequestResult;
        try {
            result = await sendLLMToolStreamRequest(
                apiConfig,
                null,
                messages,
                tools,
                [],
                { characterName: "小卷", userName: "使用者" },
                { appId: "mascot", signal: options?.signal },
                {
                    async onDelta(delta) {
                        await options?.callbacks?.onAssistantDelta?.(delta);
                    },
                    async onReasoningDelta(delta) {
                        await options?.callbacks?.onReasoningDelta?.(delta);
                    },
                    async onToolCallStart(info) {
                        const mappedName = nameMap.get(info.name) || info.name;
                        const shownName = mappedName.startsWith("_loader:")
                            ? `展開${MASCOT_TOOL_PACKAGES.find((pkg) => pkg.id === mappedName.slice("_loader:".length))?.label || "工具集"}`
                            : mappedName;
                        await options?.callbacks?.onToolCallStart?.({
                            id: info.id,
                            name: shownName,
                            index: info.index,
                            protocol: "native",
                        });
                    },
                },
            );
        } catch (streamError) {
            // 只有對方不收串流才改用一般請求；其他錯誤再送一次會多扣一次
            if (options?.signal?.aborted || !isStreamingUnsupportedError(streamError)) throw streamError;
            await options?.callbacks?.onStreamFallback?.(formatErrorMessage(streamError));

            const fallbackRequest = buildProviderRequest(apiConfig, null, messages, { tools });
            const response = await fetch(fallbackRequest.url, {
                method: "POST",
                headers: fallbackRequest.headers,
                body: JSON.stringify(fallbackRequest.body),
                signal: options?.signal,
            });
            if (!response.ok) throw new Error(`API ${response.status}: ${await response.text()}`);
            const data = await response.json();
            const parsed = parseProviderResponse(fallbackRequest.providerKind, data);
            result = {
                content: parsed.content,
                reasoning: parsed.reasoning,
                openRouterReasoningDetails: parsed.openRouterReasoningDetails,
                toolCalls: parsed.toolCalls,
                rawResponse: JSON.stringify({ content: parsed.content, toolCalls: parsed.toolCalls, raw: parsed.raw }),
                providerKind: fallbackRequest.providerKind,
                usage: parsed.usage,
            };
        }

        const { toolFetches: nativeToolFetches, toolCalls: nativeToolCalls } = mapMascotNativeCalls(result.toolCalls, nameMap);
        const parsedText = buildMascotTextResponse(result.content || "");
        return {
            reply: parsedText.reply,
            rawAssistant: result.content || "",
            toolFetches: [...nativeToolFetches, ...withoutRepeats(parsedText.toolFetches, nativeToolFetches, (fetch) => fetch.name)],
            toolCalls: [...nativeToolCalls, ...withoutRepeats(parsedText.toolCalls, nativeToolCalls, toolCallKey)],
            nativeToolCalls: result.toolCalls,
            reasoning: result.reasoning,
            openRouterReasoningDetails: result.openRouterReasoningDetails,
            protocol: "native",
        };
    } catch (err) {
        throw err;
    }
}

// ── 主入口 ────────────────────────────────────────────

/**
 * 小卷一次 LLM 呼叫，agent 迴圈由 UI 層驅動。
 * 根據 API 配置自動選擇原生工具協議或文本協議。
 *
 * 所有上下文（使用者訊息、assistant 回覆、tool 結果）都通過 history 傳遞，
 * 呼叫方負責把每一輪的事件按順序追加到 history。
 */
export async function mascotChatWithTools(
    context: MascotPageContext,
    history: MascotMsg[],
    expandedPackageIds: string[],
    options?: { signal?: AbortSignal; callbacks?: MascotChatStreamCallbacks },
): Promise<MascotToolResponse> {
    const apiConfig = requireMascotApiConfig();

    const useNative = !!nativeToolProtocolForConfig(apiConfig);
    if (useNative) {
        return await callMascotNative(context, history, expandedPackageIds, { signal: options?.signal, callbacks: options?.callbacks });
    }
    return await callMascotText(context, history, { signal: options?.signal, callbacks: options?.callbacks });
}
