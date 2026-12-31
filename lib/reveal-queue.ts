// lib/reveal-queue.ts — 回覆一則一則出現時的等待。
// 還沒出現的不存進聊天紀錄（清單、搜尋、未讀、通知才不會先洩漏），整輪的字在 generation-journal 的底稿裡；
// 被關掉時由 generation-recovery 只補還沒出現的。

import { createAbortError, revealDelay } from "./abort-utils";
import { paceFor } from "./pace-mark";
import { PLAIN_GAP_MS, planTyping, showsAllAtOnce, simulatesTyping, typingSpeedOf } from "./typing-speed";
import { CHAT_APP_SETTINGS_UPDATED_EVENT, findChatSessionById, isChatSessionGone } from "./chat-storage";

type Part = Parameters<typeof planTyping>[0];
/** 頂欄用：現在有沒有在打字、群聊是誰 */
export type RevealState = { typing: boolean; who?: string };
type Run = { skip: AbortController; done: Promise<void>; state: RevealState; dropped: boolean; batches: Set<string> };

const runs = new Map<string, Set<Run>>();
const shown = new Map<string, RevealState>();
const listeners = new Set<() => void>();

function update(sessionId: string): void {
    const latest = [...(runs.get(sessionId) ?? [])].at(-1)?.state;
    if (latest) shown.set(sessionId, latest);
    else shown.delete(sessionId);
    for (const listener of [...listeners]) listener();
}

export function subscribeReveal(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}
export const getRevealState = (sessionId: string): RevealState | undefined => shown.get(sessionId);
/** 還在出現的是哪幾批回覆（一行一個編號）：這幾批畫面只畫已經存進去的 */
export const getRevealingBatches = (sessionId: string): string => [...(runs.get(sessionId) ?? [])].flatMap(run => [...run.batches]).join("\n");
export const isRevealing = (sessionId: string): boolean => runs.has(sessionId);

/** 不等了，剩下的現在全部出現；都存好才回來 */
export async function flushReveal(sessionId: string): Promise<void> {
    const waiting = [...(runs.get(sessionId) ?? [])];
    for (const run of waiting) run.skip.abort();
    await Promise.all(waiting.map(run => run.done));
}

/** 聊天紀錄清空、聊天室刪掉：還沒出現的也不要了 */
export function dropReveal(sessionId: string): void {
    for (const run of runs.get(sessionId) ?? []) { run.dropped = true; run.skip.abort(); }
}

export type Reveal = {
    /** 這一則出現之前等一下。按了停止、聊天室被刪會丟 AbortError */
    wait: (part: Part, who?: string) => Promise<void>;
    /** 使用者傳了新訊息之類，要剩下的馬上出現 */
    skip: AbortSignal;
    /** 接下來存的是這一批 */
    batch: (responseBatchId: string) => void;
    end: () => void;
};

/**
 * 一輪回覆開始出現。startedAt：這輪開始生成的時間，第一則會扣掉已經等過的；不給就當成接在別則後面。
 * instant：已經看著它長出來（串流）、底稿沒存成，或不該等的。
 */
export function beginReveal(sessionId: string, options: { startedAt?: number; signal?: AbortSignal; instant?: boolean } = {}): Reveal {
    const skip = new AbortController();
    let finish = () => {};
    const run: Run = { skip, done: new Promise<void>(resolve => { finish = resolve; }), state: { typing: true }, dropped: false, batches: new Set() };
    const set = runs.get(sessionId) ?? new Set<Run>();
    runs.set(sessionId, set.add(run));
    update(sessionId);
    const show = (state: RevealState) => {
        if (run.state.typing === state.typing && run.state.who === state.who) return;
        run.state = state;
        update(sessionId);
    };
    // 等到一半才關掉「一則一則來」：剩下的馬上出現
    const onSettings = () => { if (showsAllAtOnce(sessionId)) skip.abort(); };
    if (typeof window !== "undefined") window.addEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, onSettings);
    const alive = () => { if (run.dropped || isChatSessionGone(sessionId)) throw createAbortError(); };
    let first = options.startedAt !== undefined, opening = true;
    return {
        skip: skip.signal,
        batch: responseBatchId => { run.batches.add(responseBatchId); update(sessionId); },
        wait: async (part, who) => {
            alive();
            const pace = paceFor(sessionId, part);
            const elapsedMs = first ? Math.max(0, Date.now() - options.startedAt!) : undefined;
            first = false;
            const isOpening = opening;
            opening = false;
            // 沒有畫面的環境不等；切到背景由 revealDelay 處理
            if (options.instant || skip.signal.aborted || typeof document === "undefined" || showsAllAtOnce(sessionId)) return;
            // 沒打開模擬：第一則馬上出現，之後固定間隔
            const steps = simulatesTyping(sessionId) ? planTyping(part, typingSpeedOf(findChatSessionById(sessionId)), { pace, elapsedMs }) : isOpening ? [] : [{ ms: PLAIN_GAP_MS, typing: true }];
            for (const step of steps) {
                show({ typing: step.typing, who });
                await revealDelay(step.ms, options.signal, skip.signal);
                alive();
            }
            show({ typing: true, who });
        },
        end: () => {
            if (!set.delete(run)) return;
            if (set.size === 0 && runs.get(sessionId) === set) runs.delete(sessionId);
            if (typeof window !== "undefined") window.removeEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, onSettings);
            finish();
            update(sessionId);
        },
    };
}
