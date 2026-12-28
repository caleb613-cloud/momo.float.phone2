// lib/memory-recall-trace.ts — 想起記憶時，沒帶上的那些停在哪一步（長測 254）。
// 只記錄，不影響挑哪幾條；只存在這台裝置：不進備份、不上雲端、不送給模型。
// 只存記憶的代號和原因，內容要看時才從記憶庫對。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { MemoryEntry } from "./memory-types";
import { budgetSkipsOf } from "./memory-rerank";
import { boxTitle, foldedIntoBox, isBox } from "./memory-boxes";

/** limit：排在後面，條數滿了。budget：輪到它時字數上限放不下。swapped：本來有帶，被「忽然想起別的事」換掉。 */
export type LeftOutReason = "limit" | "budget" | "swapped";
export type RecallTrace = {
    /** 這次用什麼排：vector 意思相近＋關鍵字；keyword 只看關鍵字；time 沒有線索，照時間 */
    by: "vector" | "keyword" | "time";
    /** 有沒有經過重排序 API */
    reranked?: boolean;
    limit: number;
    budget: number;
    /** 參與排序的有幾條 */
    pool: number;
    /** 沒帶上的前幾名，照名次 */
    left: Array<[id: string, rank: number, reason: LeftOutReason]>;
    /** 因為對應的訊息剛改過或收回，這次先不拿出來的 */
    held: string[];
};

const KEY = "float_memory_recall_trace_v1";
registerKvMigration(KEY);
/** 最近幾次回覆留紀錄；每次最多記幾名沒帶上的 */
const MAX_TRACES = 20;
const MAX_LEFT = 60;

const traces = new WeakMap<object, RecallTrace>();

/** 整理成一份紀錄：ordered 是排好的名次，picked 是最後帶上的 */
export function buildTrace(input: {
    by: RecallTrace["by"]; reranked?: boolean; limit: number; budget: number; pool: number;
    ordered: readonly { id: string }[]; picked: readonly { id: string }[]; swapped?: string; noRoom?: ReadonlySet<string>; held?: readonly { id: string }[];
}): RecallTrace {
    const taken = new Set(input.picked.map(entry => entry.id));
    const full = input.picked.length >= input.limit;
    const skipped = budgetSkipsOf(input.picked);
    const noRoom = (item: { id: string }) => input.noRoom?.has(item.id) || skipped?.has(item);
    const left: RecallTrace["left"] = [];
    for (let i = 0; i < input.ordered.length && left.length < MAX_LEFT; i++) {
        const { id } = input.ordered[i];
        if (!taken.has(id)) left.push([id, i + 1, id === input.swapped ? "swapped" : full && !noRoom(input.ordered[i]) ? "limit" : "budget"]);
    }
    return {
        by: input.by, ...(input.reranked ? { reranked: true } : {}), limit: input.limit, budget: input.budget, pool: input.pool, left,
        held: (input.held ?? []).slice(0, MAX_LEFT).map(entry => entry.id),
    };
}

/** 把紀錄掛在這次的結果上，等知道是哪一則回覆時再存 */
export function attachTrace(result: MemoryEntry[], trace: RecallTrace): MemoryEntry[] {
    traces.set(result, trace);
    return result;
}
export const traceOf = (result: MemoryEntry[] | null | undefined): RecallTrace | null => (result && traces.get(result)) ?? null;

type Saved = { usageId: string; trace: RecallTrace };
function readAll(): Saved[] {
    try {
        const parsed = JSON.parse(kvGet(KEY) ?? "[]");
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}
export function saveTrace(usageId: string, trace: RecallTrace): void {
    kvSet(KEY, JSON.stringify([...readAll(), { usageId, trace }].slice(-MAX_TRACES)));
}
export const loadTrace = (usageId: string): RecallTrace | null => readAll().find(item => item.usageId === usageId)?.trace ?? null;

/** 這條記憶那一次停在哪一步，用一句話說。usedIds：那次帶上的記憶；at：那次檢索的時刻。 */
export function explainLeftOut(entry: MemoryEntry, trace: RecallTrace, usedIds: ReadonlySet<string>, all: readonly MemoryEntry[], at: number): string {
    if (usedIds.has(entry.id)) return "這次有帶上";
    if (Date.parse(entry.createdAt) > at) return "回覆那時還沒整理成記憶";
    if (entry.type !== "long_term") return "不是長期記憶，由核心記憶那邊決定帶不帶";
    if (trace.held.includes(entry.id)) return "對應的訊息剛改過或收回，還沒重新整理，先不帶";
    const step = (id: string): string => {
        const hit = trace.left.find(([leftId]) => leftId === id);
        if (!hit) return trace.left.length >= MAX_LEFT ? `有參與排序，但排在很後面（共 ${trace.pool} 條，一次最多帶 ${trace.limit} 條）` : "沒有參與那次排序";
        const [, rank, reason] = hit;
        if (reason === "swapped") return `排第 ${rank} 名，本來要帶，被「忽然想起別的事」換掉`;
        if (reason === "budget") return `排第 ${rank} 名，但記憶的字數上限放不下（上限 ${trace.budget}）`;
        return `排第 ${rank} 名，一次最多帶 ${trace.limit} 條，沒排進去`;
    };
    const box = foldedIntoBox(entry, all);
    if (box) {
        const name = `事件盒「${boxTitle(box) || "未命名"}」`;
        return usedIds.has(box.id) ? `收在${name}裡：那盒有帶上，但只展開其中最相關的 3 條，沒有這條` : `收在${name}裡，由那盒代表：${step(box.id)}`;
    }
    if (isBox(entry) && !trace.left.some(([id]) => id === entry.id)) return "這盒還沒寫成完整經過，由盒裡的記憶各自參與";
    return step(entry.id);
}

export const TRACE_BY_LABEL: Record<RecallTrace["by"], string> = { vector: "意思相近和關鍵字", keyword: "關鍵字", time: "時間由新到舊（沒有找到關鍵字線索）" };
