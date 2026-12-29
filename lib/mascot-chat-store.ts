import { clipText } from "./clip-text";
import { reportStorageFailure } from "./storage-health";
import { getMascotContext, type MascotPageContext } from "./mascot-context";
import { mascotFillField } from "./mascot-events";
import {
    mascotChatWithTools,
    stripMascotActionMarkup,
    type MascotMsg,
} from "./mascot-engine";
import { PAGE_GREETINGS } from "./mascot-prompts";
import {
    buildMascotPackageSchemaPrompt,
    characterCardText,
    clearExpandedPackages,
    executeMascotToolCall,
    findPackageByLabel,
    getMascotNativeLoaderName,
    loadExpandedPackages,
    saveExpandedPackages,
    touchExpandedPackage,
    type MascotCardFields,
    type MascotToolContext,
} from "./mascot-tools";
import { isMascotPanelOpen } from "./mascot-state";

/** 整輪沒有字也沒有做成任何事時顯示的一句 */
const MASCOT_BLANK_REPLY = "這次沒有收到回覆，再傳一次試試";

const MASCOT_DB_NAME = "AiPhoneMascotDB";
const MASCOT_DB_VERSION = 2;
const MASCOT_CHAT_STORE = "chat";
const MASCOT_MESSAGES_KEY = "messages"; // 舊版單會話鍵，僅用於遷移
const MASCOT_STATE_KEY = "state";
/** 每次寫入換一個記號：記號沒變代表沒有別的分頁寫過，不用把整份讀回來比對 */
const MASCOT_REV_KEY = "rev";
const MAX_STORED_MASCOT_MESSAGES = 50;
const MAX_MASCOT_SESSIONS = 30;

export type MascotSession = {
    id: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    messages: MascotMsg[];
    /** 標題是照第一句自動取的（清空對話時一起清掉） */
    autoTitled?: boolean;
    /** 這串展開過的工具集（切走時記下） */
    expandedPackageIds?: string[];
};

type PersistedMascotState = {
    sessions: MascotSession[];
    activeSessionId: string | null;
};

export type MascotChatSnapshot = {
    messages: MascotMsg[];
    sessions: MascotSession[];
    activeSessionId: string | null;
    hydrated: boolean;
    isThinking: boolean;
};

const listeners = new Set<() => void>();
let messages: MascotMsg[] = [];
let sessions: MascotSession[] = [];
let activeSessionId: string | null = null;
let hydrated = false;
let hydratePromise: Promise<void> | null = null;
/** 上次和資料庫對齊時的對話、記號；開機沒讀出來時 diskKnown 維持 false，存檔前先併回資料庫裡的 */
let synced = new Map<string, MascotSession>();
let diskRev: unknown;
let diskKnown = false;
const deletedIds = new Set<string>();
/** 清空對話時加一：還在跑的舊回覆看到號碼不對就整個放掉 */
let runId = 0;
let pendingSend = "";
let isThinking = false;
let abortRequested = false;
let abortController: AbortController | null = null;
let snapshot: MascotChatSnapshot = { messages, sessions, activeSessionId, hydrated, isThinking };

function openMascotDb(): IDBOpenDBRequest {
    const request = indexedDB.open(MASCOT_DB_NAME, MASCOT_DB_VERSION);
    request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(MASCOT_CHAT_STORE)) {
            request.result.createObjectStore(MASCOT_CHAT_STORE);
        }
    };
    return request;
}

function emit() {
    snapshot = { messages, sessions, activeSessionId, hydrated, isThinking };
    for (const listener of listeners) listener();
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("mascot-chat-updated", { detail: snapshot }));
    }
}

/** 併入資料庫裡的對話：這個分頁新增或改過的用自己的，沒動過的跟著資料庫（含被別的分頁刪掉） */
function mergeWithDisk(stored: MascotSession[]) {
    const mine = new Map(sessions.map((s) => [s.id, s]));
    const merged: MascotSession[] = [];
    for (const kept of stored) {
        if (!kept?.id || !Array.isArray(kept.messages) || deletedIds.has(kept.id)) continue;
        const local = mine.get(kept.id);
        merged.push(local && local !== synced.get(kept.id) ? local : { ...kept, messages: normalizeMessages(kept.messages) });
        mine.delete(kept.id);
    }
    for (const local of mine.values()) {
        if (synced.get(local.id) !== local) merged.push(local);
    }
    if (merged.length === 0) return;
    sessions = merged.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_MASCOT_SESSIONS);
    if (!sessions.some((s) => s.id === activeSessionId)) activeSessionId = sessions[0]?.id ?? null;
    messages = getActiveMascotSession()?.messages ?? [];
}

function persistState() {
    if (typeof indexedDB === "undefined") return;
    try {
        const req = openMascotDb();
        req.onsuccess = () => {
            try {
                if (!req.result.objectStoreNames.contains(MASCOT_CHAT_STORE)) return;
                const tx = req.result.transaction(MASCOT_CHAT_STORE, "readwrite");
                const store = tx.objectStore(MASCOT_CHAT_STORE);
                let written: MascotSession[] = [];
                let rev = "";
                const write = () => {
                    written = sessions;
                    rev = makeMascotSessionId();
                    store.put({ sessions, activeSessionId } satisfies PersistedMascotState, MASCOT_STATE_KEY);
                    store.put(rev, MASCOT_REV_KEY);
                };
                const stamp = store.get(MASCOT_REV_KEY);
                stamp.onsuccess = () => {
                    if (diskKnown && stamp.result === diskRev) return write();
                    const existing = store.get(MASCOT_STATE_KEY);
                    existing.onsuccess = () => {
                        const state = existing.result as PersistedMascotState | undefined;
                        if (state && Array.isArray(state.sessions)) mergeWithDisk(state.sessions);
                        write();
                        emit();
                    };
                };
                tx.oncomplete = () => {
                    synced = new Map(written.map((s) => [s.id, s]));
                    diskRev = rev;
                    diskKnown = true;
                    req.result.close();
                };
                tx.onabort = () => { reportStorageFailure(tx.error, "吉祥物對話"); req.result.close(); };
            } catch (err) {
                // Keep in-memory chat usable even if persistence fails.
                reportStorageFailure(err, "吉祥物對話");
            }
        };
    } catch {
        // Ignore IndexedDB availability issues.
    }
}

function withTimestamp(msg: MascotMsg): MascotMsg {
    return msg.createdAt ? msg : { ...msg, createdAt: new Date().toISOString() };
}

function normalizeMessages(nextMessages: MascotMsg[]): MascotMsg[] {
    const kept = nextMessages.map(withTimestamp).slice(-MAX_STORED_MASCOT_MESSAGES);
    if (nextMessages.length <= MAX_STORED_MASCOT_MESSAGES) return kept;
    // 剛好從一次呼叫中間切開：開頭只剩結果、找不到是誰呼叫的，下次送出會被服務商退回
    const isResult = (msg: MascotMsg) => msg.role === "tool" && !!msg.toolCallId;
    const start = kept.findIndex(msg => !isResult(msg));
    if (start >= 0) return kept.slice(start);
    // 整段都是同一批結果：往前連呼叫那則一起留
    let from = nextMessages.length - kept.length;
    while (from > 0 && isResult(nextMessages[from])) from -= 1;
    return nextMessages.slice(from).map(withTimestamp);
}

export type ClearMascotToolHistoryResult = {
    messages: MascotMsg[];
    deletedMessages: number;
    cleanedMessages: number;
};

export type DeleteMascotMessageWithLinkedToolsResult = {
    messages: MascotMsg[];
    deletedMessages: number;
    cleanedMessages: number;
};

export function isMascotToolHistoryMessage(msg: MascotMsg): boolean {
    return msg.role === "tool";
}

export function hasMascotNativeToolReplayMetadata(msg: MascotMsg): boolean {
    return msg.toolCalls !== undefined
        || msg.reasoning !== undefined
        || msg.openRouterReasoningDetails !== undefined;
}

function hasVisibleMascotPayload(msg: MascotMsg): boolean {
    const display = (msg.displayText || "").trim();
    return !!msg.text.trim()
        || (!!display && display !== "（呼叫工具中...）" && display !== "（無內容）")
        || !!msg.images?.length;
}

export function hasMascotToolHistoryMessages(nextMessages: MascotMsg[]): boolean {
    return nextMessages.some((msg) => (
        isMascotToolHistoryMessage(msg) || hasMascotNativeToolReplayMetadata(msg)
    ));
}

export function clearMascotToolHistoryMessages(nextMessages: MascotMsg[]): ClearMascotToolHistoryResult {
    let deletedMessages = 0;
    let cleanedMessages = 0;
    const cleanedMessagesList: MascotMsg[] = [];

    for (const msg of nextMessages) {
        if (isMascotToolHistoryMessage(msg)) {
            deletedMessages += 1;
            continue;
        }

        // 文字協議的動作指令寫在原文裡，也要拿掉
        const text = msg.role === "mascot" ? stripMascotActionMarkup(msg.text) : msg.text;
        if (!hasMascotNativeToolReplayMetadata(msg) && text === msg.text) {
            cleanedMessagesList.push(msg);
            continue;
        }

        const cleaned: MascotMsg = { ...msg, text };
        delete cleaned.toolCalls;
        delete cleaned.reasoning;
        delete cleaned.openRouterReasoningDetails;

        if (msg.role === "mascot" && !hasVisibleMascotPayload(cleaned)) {
            deletedMessages += 1;
            continue;
        }

        cleanedMessages += 1;
        cleanedMessagesList.push(cleaned);
    }

    return { messages: cleanedMessagesList, deletedMessages, cleanedMessages };
}

function collectMascotToolCallIds(msg: MascotMsg): Set<string> {
    const ids = new Set<string>();
    if (msg.toolCallId) ids.add(msg.toolCallId);
    for (const call of msg.toolCalls || []) {
        if (call.id) ids.add(call.id);
    }
    return ids;
}

function removeToolCallsFromMascotMessage(msg: MascotMsg, idsToRemove: Set<string>): {
    message: MascotMsg | null;
    cleaned: boolean;
} {
    if (!msg.toolCalls?.length) return { message: msg, cleaned: false };

    const keptToolCalls = msg.toolCalls.filter((call) => !idsToRemove.has(call.id));
    if (keptToolCalls.length === msg.toolCalls.length) return { message: msg, cleaned: false };

    const cleaned: MascotMsg = { ...msg };
    if (keptToolCalls.length > 0) {
        cleaned.toolCalls = keptToolCalls;
    } else {
        delete cleaned.toolCalls;
    }

    if (!hasVisibleMascotPayload(cleaned) && !cleaned.toolCalls?.length) {
        return { message: null, cleaned: true };
    }

    return { message: cleaned, cleaned: true };
}

export function deleteMascotMessageWithLinkedTools(
    nextMessages: MascotMsg[],
    rawIndex: number,
): DeleteMascotMessageWithLinkedToolsResult {
    const target = nextMessages[rawIndex];
    if (!target) return { messages: nextMessages, deletedMessages: 0, cleanedMessages: 0 };

    const idsToRemove = collectMascotToolCallIds(target);
    const indexesToDelete = new Set<number>([rawIndex]);
    const replacements = new Map<number, MascotMsg>();
    let cleanedMessages = 0;

    if (idsToRemove.size > 0) {
        // 有的服務商每一輪都從同一個編號算起：只動這一輪（從呼叫那則到下一次又用到同編號之前）
        const calls = (msg: MascotMsg) => Boolean(msg.toolCalls?.some(call => idsToRemove.has(call.id)));
        let from = rawIndex;
        while (from > 0 && !calls(nextMessages[from])) from -= 1;
        const next = nextMessages.findIndex((msg, index) => index > Math.max(from, rawIndex) && calls(msg));
        const to = next < 0 ? nextMessages.length : next;
        nextMessages.forEach((msg, index) => {
            if (index < from || index >= to) return;
            if (index !== rawIndex && msg.role === "tool" && msg.toolCallId && idsToRemove.has(msg.toolCallId)) {
                indexesToDelete.add(index);
                return;
            }

            if (index !== rawIndex && msg.role === "mascot" && msg.toolCalls?.length) {
                const result = removeToolCallsFromMascotMessage(msg, idsToRemove);
                if (!result.cleaned) return;
                cleanedMessages += 1;
                if (result.message) {
                    replacements.set(index, result.message);
                } else {
                    indexesToDelete.add(index);
                }
            }
        });
    } else if (target.role === "mascot") {
        for (let i = rawIndex + 1; i < nextMessages.length; i += 1) {
            const msg = nextMessages[i];
            if (msg.role !== "tool") break;
            if (msg.toolCallId) break;
            indexesToDelete.add(i);
        }
    } else if (target.role === "tool") {
        for (let i = rawIndex - 1; i >= 0; i -= 1) {
            const msg = nextMessages[i];
            if (msg.role === "tool") continue;
            if (msg.role === "mascot" && !hasVisibleMascotPayload(msg)) indexesToDelete.add(i);
            break;
        }
    }

    let deletedMessages = 0;
    const messagesAfterDelete: MascotMsg[] = [];
    nextMessages.forEach((msg, index) => {
        if (indexesToDelete.has(index)) {
            deletedMessages += 1;
            return;
        }
        messagesAfterDelete.push(replacements.get(index) || msg);
    });

    return { messages: messagesAfterDelete, deletedMessages, cleanedMessages };
}

function makeMascotSessionId(): string {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function autoMascotSessionTitle(text: string): string {
    const compact = text.replace(/\s+/g, " ").trim();
    return compact.length > 18 ? `${clipText(compact, 18)}…` : compact || "新對話";
}

function getActiveMascotSession(): MascotSession | null {
    return sessions.find((session) => session.id === activeSessionId) ?? null;
}

function publishMessages(nextMessages: MascotMsg[], options: { persist?: boolean } = {}) {
    messages = normalizeMessages(nextMessages);
    const active = getActiveMascotSession();
    if (active) {
        const now = Date.now();
        sessions = sessions
            .map((session) => session.id === active.id
                ? { ...session, messages, updatedAt: now }
                : session)
            .sort((a, b) => b.updatedAt - a.updatedAt);
    }
    if (options.persist !== false) persistState();
    emit();
}

function setThinking(next: boolean) {
    isThinking = next;
    emit();
}

export function subscribeMascotChat(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function getMascotChatSnapshot(): MascotChatSnapshot {
    return snapshot;
}

export function setMascotMessages(updater: MascotMsg[] | ((prev: MascotMsg[]) => MascotMsg[])) {
    const next = typeof updater === "function" ? updater(messages) : updater;
    publishMessages(next);
}

function rememberExpandedPackages() {
    const ids = loadExpandedPackages();
    sessions = sessions.map((session) => session.id === activeSessionId && (session.expandedPackageIds ?? []).join() !== ids.join()
        ? { ...session, expandedPackageIds: ids }
        : session);
}

function restoreExpandedPackages() {
    const ids = getActiveMascotSession()?.expandedPackageIds;
    if (ids?.length) saveExpandedPackages(ids);
    else clearExpandedPackages();
}

export function createMascotSession(): string | null {
    if (!hydrated || isThinking) return null;
    rememberExpandedPackages();
    clearExpandedPackages();
    const now = Date.now();
    const greeting = defaultGreetingMessage();
    const session: MascotSession = {
        id: makeMascotSessionId(),
        title: "新對話",
        createdAt: now,
        updatedAt: now,
        messages: greeting ? [greeting] : [],
    };
    sessions = [session, ...sessions].slice(0, MAX_MASCOT_SESSIONS);
    activeSessionId = session.id;
    messages = session.messages;
    persistState();
    emit();
    return session.id;
}

export function switchMascotSession(sessionId: string): boolean {
    if (!hydrated || isThinking) return false;
    const session = sessions.find((item) => item.id === sessionId);
    if (!session) return false;
    if (session.id !== activeSessionId) {
        rememberExpandedPackages();
        activeSessionId = session.id;
        restoreExpandedPackages();
    }
    messages = normalizeMessages(session.messages);
    persistState();
    emit();
    return true;
}

export function renameMascotSession(sessionId: string, title: string): boolean {
    const nextTitle = title.replace(/\s+/g, " ").trim();
    if (!nextTitle || !hydrated || isThinking || !sessions.some((session) => session.id === sessionId)) return false;
    sessions = sessions.map((session) => session.id === sessionId ? { ...session, title: nextTitle, autoTitled: false } : session);
    persistState();
    emit();
    return true;
}

export function deleteMascotSession(sessionId: string): boolean {
    if (!hydrated || isThinking || !sessions.some((session) => session.id === sessionId)) return false;
    sessions = sessions.filter((session) => session.id !== sessionId);
    deletedIds.add(sessionId);
    const wasActive = activeSessionId === sessionId;
    if (wasActive) {
        activeSessionId = sessions[0]?.id ?? null;
        messages = sessions[0]?.messages ?? [];
    }
    if (sessions.length === 0) {
        const now = Date.now();
        const greeting = defaultGreetingMessage();
        const replacement: MascotSession = {
            id: makeMascotSessionId(),
            title: "新對話",
            createdAt: now,
            updatedAt: now,
            messages: greeting ? [greeting] : [],
        };
        sessions = [replacement];
        activeSessionId = replacement.id;
        messages = replacement.messages;
    }
    if (wasActive) restoreExpandedPackages();
    persistState();
    emit();
    return true;
}

function defaultGreetingMessage(): MascotMsg | null {
    const greeting = PAGE_GREETINGS["desktop"];
    return greeting ? { role: "mascot", text: greeting, createdAt: new Date().toISOString() } : null;
}

export function resetMascotConversation(options: { withGreeting?: boolean } = {}) {
    const withGreeting = options.withGreeting !== false;
    // 還在跑的回覆作廢：不再寫回、不再呼叫模型
    runId += 1;
    abortController?.abort();
    abortController = null;
    isThinking = false;
    clearExpandedPackages();
    const active = getActiveMascotSession();
    if (active) {
        const first = messages.find((msg) => msg.role === "user");
        const auto = active.autoTitled || active.title === "之前的對話"
            || (!!first && active.title === autoMascotSessionTitle(first.text || "（圖片）"));
        sessions = sessions.map((session) => session.id === active.id
            ? { ...session, title: auto ? "新對話" : session.title, autoTitled: false, expandedPackageIds: [] }
            : session);
    }
    const greeting = withGreeting ? defaultGreetingMessage() : null;
    publishMessages(greeting ? [greeting] : []);
}

export async function hydrateMascotChat(): Promise<void> {
    if (hydrated) return;
    if (hydratePromise) return hydratePromise;
    hydratePromise = new Promise<void>((resolve) => {
        const finishWithMessages = (loaded: MascotMsg[], migrated: boolean) => {
            const greeting = loaded.length > 0 ? null : defaultGreetingMessage();
            messages = greeting ? [greeting] : loaded;
            const now = Date.now();
            const session: MascotSession = {
                id: makeMascotSessionId(),
                title: migrated && loaded.length > 0 ? "之前的對話" : "新對話",
                createdAt: now,
                updatedAt: now,
                messages,
            };
            sessions = [session];
            activeSessionId = session.id;
            hydrated = true;
            persistState();
            emit();
            resolve();
        };

        if (typeof indexedDB === "undefined") {
            finishWithMessages([], false);
            return;
        }
        let req: IDBOpenDBRequest;
        try {
            req = openMascotDb();
        } catch {
            // 和開庫失敗一樣處理；之後每次存檔都會再開一次，開得起來就把舊對話併回來
            finishWithMessages([], false);
            return;
        }
        req.onsuccess = () => {
            try {
                if (!req.result.objectStoreNames.contains(MASCOT_CHAT_STORE)) {
                    req.result.close();
                    finishWithMessages([], false);
                    return;
                }
                const tx = req.result.transaction(MASCOT_CHAT_STORE, "readonly");
                const store = tx.objectStore(MASCOT_CHAT_STORE);
                const stamp = store.get(MASCOT_REV_KEY);
                const stateGet = store.get(MASCOT_STATE_KEY);
                stateGet.onsuccess = () => {
                    const state = stateGet.result as PersistedMascotState | undefined;
                    if (state && Array.isArray(state.sessions) && state.sessions.length > 0) {
                        sessions = state.sessions
                            .filter((session) => session && typeof session.id === "string" && Array.isArray(session.messages))
                            .map((session) => ({ ...session, messages: normalizeMessages(session.messages) }))
                            .sort((a, b) => b.updatedAt - a.updatedAt)
                            .slice(0, MAX_MASCOT_SESSIONS);
                        activeSessionId = state.activeSessionId && sessions.some((session) => session.id === state.activeSessionId)
                            ? state.activeSessionId
                            : sessions[0]?.id ?? null;
                        messages = sessions.find((session) => session.id === activeSessionId)?.messages ?? [];
                        synced = new Map(sessions.map((session) => [session.id, session]));
                        diskRev = stamp.result;
                        diskKnown = true;
                        hydrated = true;
                        emit();
                        req.result.close();
                        resolve();
                        return;
                    }

                    // 首次升級：保留舊鍵，並將舊版單會話記錄複製進多會話 state。
                    const legacyGet = store.get(MASCOT_MESSAGES_KEY);
                    legacyGet.onsuccess = () => {
                        const loaded = Array.isArray(legacyGet.result) ? normalizeMessages(legacyGet.result) : [];
                        req.result.close();
                        finishWithMessages(loaded, loaded.length > 0);
                    };
                    legacyGet.onerror = () => {
                        req.result.close();
                        finishWithMessages([], false);
                    };
                };
                stateGet.onerror = () => {
                    req.result.close();
                    finishWithMessages([], false);
                };
            } catch {
                try { req.result.close(); } catch {}
                finishWithMessages([], false);
            }
        };
        req.onerror = () => finishWithMessages([], false);
    });
    return hydratePromise;
}

export function stopMascotGeneration() {
    abortRequested = true;
    abortController?.abort();
}

export async function appendMascotMessage({
    text,
    images = [],
    unsavedCard,
}: {
    text: string;
    images?: string[];
    unsavedCard?: MascotCardFields;
}): Promise<boolean> {
    // 讀好了就不等：等的空檔切到別串，這句會寫進別串
    if (!hydrated) await hydrateMascotChat();
    const trimmed = text.trim();
    if ((!trimmed && images.length === 0) || isThinking) return false;

    const userMsg: MascotMsg = images.length > 0
        ? { role: "user", text: trimmed, images, createdAt: new Date().toISOString() }
        : { role: "user", text: trimmed, createdAt: new Date().toISOString() };
    if (unsavedCard) userMsg.unsavedCard = characterCardText(unsavedCard);
    const shouldAutoTitle = !messages.some((msg) => msg.role === "user") && getActiveMascotSession()?.title === "新對話";
    const workingMessages = normalizeMessages([...messages.map((msg) => msg.unsavedCard ? { ...msg, unsavedCard: undefined } : msg), userMsg]); // 前幾則帶過的草稿用完了，不留著
    if (shouldAutoTitle && activeSessionId) {
        sessions = sessions.map((session) => session.id === activeSessionId
            ? { ...session, title: autoMascotSessionTitle(trimmed || "（圖片）"), autoTitled: true }
            : session);
    }
    publishMessages(workingMessages);
    return true;
}

export async function generateMascotReply({
    context = getMascotContext(),
}: {
    context?: MascotPageContext;
} = {}): Promise<void> {
    // 讀好了就不等：等的空檔會讓同一次送出跑兩遍
    if (!hydrated) await hydrateMascotChat();
    if (isThinking) return;
    const latestVisibleMessage = [...messages].reverse().find((msg) => !msg.hidden && msg.role !== "tool");
    if (latestVisibleMessage?.role !== "user") return;

    let workingMessages = normalizeMessages(messages);
    const run = ++runId;
    const stale = () => run !== runId;
    setThinking(true);

    const MAX_ROUNDS = 8;
    abortRequested = false;
    const controller = new AbortController();
    abortController = controller;
    let expandedPackageIds = loadExpandedPackages();
    // 每次使用者傳送訊息就是一次獨立任務；最多 8 輪工具呼叫共享同一備份集合。
    const toolCtx: MascotToolContext = {
        pageContext: context,
        history: workingMessages,
        characterBackupIds: new Set<string>(),
    };

    let gotSomething = false; // 有寫出字、或有工具做成，才算完成
    let done = 0;
    let failed = 0;
    let hitLimit = false;
    let unknownFetchRounds = 0; // 要過不存在工具集的輪數，一輪要幾個都算一次
    try {
        for (let round = 0; round < MAX_ROUNDS; round += 1) {
            if (abortRequested) break;

            let streamedDisplay = "";
            let lastStreamPaintAt = 0;
            let lastStreamPaintLength = 0;
            const streamToolIds = new Set<string>();
            const streamToolMessages: MascotMsg[] = [];
            const paintStream = async (force = false) => {
                if (stale()) return;
                const now = Date.now();
                if (!force && streamedDisplay.length - lastStreamPaintLength < 12 && now - lastStreamPaintAt < 50) return;
                lastStreamPaintAt = now;
                lastStreamPaintLength = streamedDisplay.length;
                const liveItems: MascotMsg[] = [];
                if (streamedDisplay.trim()) {
                    liveItems.push({
                        role: "mascot",
                        text: streamedDisplay,
                        displayText: streamedDisplay,
                        createdAt: new Date().toISOString(),
                    });
                }
                liveItems.push(...streamToolMessages.map(withTimestamp));
                publishMessages([...workingMessages, ...liveItems], { persist: false });
                await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            };

            const response = await mascotChatWithTools(
                context,
                workingMessages,
                expandedPackageIds,
                {
                    signal: controller.signal,
                    callbacks: {
                        async onAssistantDelta(delta) {
                            if (!delta) return;
                            streamedDisplay += delta;
                            await paintStream(false);
                        },
                        async onToolCallStart(info) {
                            if (streamToolIds.has(info.id)) return;
                            streamToolIds.add(info.id);
                            streamToolMessages.push({
                                role: "tool",
                                text: "",
                                hidden: false,
                                displayText: `正在呼叫 ${info.name}…`,
                                toolName: info.name,
                                toolDisplayName: info.name,
                                createdAt: new Date().toISOString(),
                            });
                            await paintStream(true);
                        },
                        async onStreamFallback(reason) {
                            console.warn("[Mascot] 串流輸出不可用，已切換普通生成:", reason);
                        },
                    },
                },
            );
            if (stale()) return;
            if (streamedDisplay) await paintStream(true);
            if (stale()) return;

            const displayReply = response.reply.join("\n").trim();
            if (displayReply) gotSomething = true;
            const blank = !displayReply && !gotSomething && response.toolCalls.length === 0 && response.toolFetches.length === 0;
            const assistantMsg: MascotMsg = {
                role: "mascot",
                text: response.rawAssistant,
                displayText: displayReply || (response.toolCalls.length > 0 || response.toolFetches.length > 0 ? "（呼叫工具中...）" : blank ? MASCOT_BLANK_REPLY : "（無內容）"),
                createdAt: new Date().toISOString(),
            };
            if (response.protocol === "native" && response.nativeToolCalls && response.nativeToolCalls.length > 0) {
                assistantMsg.toolCalls = response.nativeToolCalls;
            }
            if (response.protocol === "native" && response.reasoning) {
                assistantMsg.reasoning = response.reasoning;
            }
            if (response.protocol === "native" && response.openRouterReasoningDetails?.length) {
                assistantMsg.openRouterReasoningDetails = response.openRouterReasoningDetails;
            }
            workingMessages = normalizeMessages([...workingMessages, assistantMsg]);
            publishMessages(workingMessages);

            if (response.toolFetches.length > 0) {
                if (response.toolFetches.some((fetch) => !findPackageByLabel(fetch.name))) unknownFetchRounds += 1;
                for (const fetch of response.toolFetches) {
                    const pkg = findPackageByLabel(fetch.name);
                    if (!pkg) {
                        // 不留結果的話，下一輪會把同一份內容原樣再送一次
                        workingMessages = normalizeMessages([...workingMessages, {
                            role: "tool", text: `沒有「${fetch.name}」這個工具集`, hidden: false, displayText: `沒有「${fetch.name}」這個工具集`,
                            toolName: `展開${fetch.name}`, toolDisplayName: `展開${fetch.name}`, toolSuccess: false,
                            createdAt: new Date().toISOString(),
                        }]);
                        publishMessages(workingMessages);
                        continue;
                    }
                    expandedPackageIds = touchExpandedPackage(expandedPackageIds, pkg.id);
                    saveExpandedPackages(expandedPackageIds);

                    const guideContent = `「${pkg.label}」已展開，詳細動作如下：\n${buildMascotPackageSchemaPrompt(pkg.label, response.protocol)}`;

                    if (response.protocol === "native") {
                        workingMessages = normalizeMessages([...workingMessages, {
                            role: "tool",
                            text: guideContent,
                            hidden: false,
                            displayText: `展開「${pkg.label}」工具集`,
                            toolCallId: fetch.nativeCall?.id || "",
                            toolName: fetch.nativeCall?.name || getMascotNativeLoaderName(pkg.id),
                            toolDisplayName: `展開${pkg.label}`,
                            toolSuccess: true,
                            createdAt: new Date().toISOString(),
                        }]);
                    } else {
                        workingMessages = normalizeMessages([...workingMessages, {
                            role: "tool",
                            text: guideContent,
                            hidden: false,
                            displayText: `展開「${pkg.label}」工具集`,
                            toolName: `展開${pkg.label}`,
                            toolDisplayName: `展開${pkg.label}`,
                            toolSuccess: true,
                            createdAt: new Date().toISOString(),
                        }]);
                    }
                    publishMessages(workingMessages);
                }
            }

            // 同一輪又展開又做事：兩邊都要有結果，不然這次呼叫沒有下文
            if (response.toolCalls.length > 0) {
                for (const call of response.toolCalls) {
                    const nativeCall = response.protocol === "native" ? call.nativeCall : undefined;
                    const displayName = call.name;
                    const protocolName = nativeCall?.name || call.name;
                    const stopped = (): MascotMsg => ({
                        role: "tool", text: "已停止，沒有執行", hidden: false, displayText: "已停止，沒有執行",
                        toolCallId: nativeCall?.id || "", toolName: protocolName, toolDisplayName: displayName, toolSuccess: false,
                        createdAt: new Date().toISOString(),
                    });
                    // 按了停止：剩下的不做。照樣留一筆結果，不然這次呼叫沒有下文，之後送出會被退回
                    if (abortRequested) {
                        workingMessages = normalizeMessages([...workingMessages, stopped()]);
                        continue;
                    }

                    const runningMessage: MascotMsg = {
                        role: "tool",
                        text: "",
                        hidden: false,
                        displayText: `正在呼叫 ${displayName}…`,
                        toolName: protocolName,
                        toolDisplayName: displayName,
                        createdAt: new Date().toISOString(),
                    };
                    workingMessages = normalizeMessages([...workingMessages, runningMessage]);
                    const runningIdx = workingMessages.length - 1;
                    publishMessages(workingMessages);
                    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
                    if (stale()) return;
                    // 畫面更新的空檔按了停止
                    if (abortRequested) {
                        workingMessages = normalizeMessages([...workingMessages.slice(0, -1), stopped()]);
                        publishMessages(workingMessages);
                        continue;
                    }

                    // 複用同一上下文，確保多輪工具呼叫共享角色備份狀態。
                    toolCtx.history = workingMessages;
                    const result = await executeMascotToolCall(call, toolCtx);
                    if (stale()) return;
                    if (result.success) done += 1;
                    else failed += 1;
                    if (result.success) gotSomething = true;
                    if (result.success) mascotFillField({ field: call.name, value: result.data || "" });

                    const resultText = result.success ? (result.data || "完成") : (result.error || "未知錯誤");
                    const updated = [...workingMessages];
                    updated[runningIdx] = {
                        role: "tool",
                        text: resultText,
                        hidden: false,
                        displayText: resultText,
                        images: result.mediaAttachments?.filter((attachment) => attachment.type === "image").map((attachment) => attachment.url),
                        toolCallId: nativeCall?.id || "",
                        toolName: protocolName,
                        toolDisplayName: displayName,
                        toolSuccess: result.success,
                        createdAt: updated[runningIdx]?.createdAt || new Date().toISOString(),
                    };
                    workingMessages = normalizeMessages(updated);
                    publishMessages(workingMessages);
                }
            }

            if (response.toolFetches.length === 0 && response.toolCalls.length === 0) break;
            // 說過沒有還一直要：不再問下去
            if (unknownFetchRounds > 1 && response.toolCalls.length === 0 && response.toolFetches.every((fetch) => !findPackageByLabel(fetch.name))) break;
            hitLimit = round === MAX_ROUNDS - 1;
        }

        if (abortRequested) {
            publishMessages([...workingMessages, { role: "user", text: "[使用者中止了操作]", hidden: false, createdAt: new Date().toISOString() }]);
        }
        if (!isMascotPanelOpen() && typeof window !== "undefined") {
            const detail = abortRequested ? "操作已中止"
                : hitLimit ? `AI助手做到 ${MAX_ROUNDS} 輪上限就停了，成功 ${done} 個動作`
                : failed > 0 ? (done > 0 ? `AI助手有 ${failed} 個動作沒成功，點開看看` : "AI助手的操作沒有成功，點開看看")
                : gotSomething ? "AI助手已完成操作 ✓" : "AI助手這次沒有回覆，再傳一次試試";
            window.dispatchEvent(new CustomEvent("global-notice", { detail }));
        }
    } catch (err) {
        if (stale()) return;
        // 停止時收到一半的「正在呼叫…」不留著
        if ((err as Error).name === "AbortError" || abortRequested) publishMessages(workingMessages);
        else {
            publishMessages([...workingMessages, { role: "mascot", text: `出錯了...${(err as Error).message}`, createdAt: new Date().toISOString() }]);
            if (!isMascotPanelOpen() && typeof window !== "undefined") {
                window.dispatchEvent(new CustomEvent("global-notice", { detail: "AI助手生成失敗了..." }));
            }
        }
    } finally {
        if (!stale()) {
            setThinking(false);
            abortController = null;
        }
    }
}

export async function sendMascotMessage({
    text,
    images = [],
    context = getMascotContext(),
    unsavedCard,
}: {
    text: string;
    images?: string[];
    /** 使用者按了才帶上的編輯中內容，只跟著這一則 */
    unsavedCard?: MascotCardFields;
    context?: MascotPageContext;
}): Promise<void> {
    // 同一句在前一次還沒接手前又送一次（連點）：只算一次
    const key = JSON.stringify([text.trim(), images]);
    if (pendingSend === key) return;
    pendingSend = key;
    let reply: Promise<void> | undefined;
    try {
        const accepted = await appendMascotMessage({ text, images, unsavedCard });
        if (accepted) reply = generateMascotReply({ context });
    } finally {
        pendingSend = "";
    }
    await reply;
}

export function getMascotLastPreview(): string {
    const latest = [...messages].reverse().find((msg) => {
        if (msg.hidden || msg.role === "tool") return false;
        const text = (msg.displayText || msg.text || "").trim();
        return (!!text || (msg.role === "user" && !!msg.images?.length)) && text !== "（呼叫工具中...）" && text !== "（無內容）";
    });
    if (!latest) return "可以幫你建立角色、預設、正則和 CSS";
    if (latest.role === "user") return latest.images?.length ? `[圖片] ${latest.text}`.trim() : latest.text;
    return latest.displayText || latest.text;
}
