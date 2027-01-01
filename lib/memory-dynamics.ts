// lib/memory-dynamics.ts
// 記憶後續（衰減晉升）：記下每條長期記憶在「不同的哪幾天」被想起過。
// 排序時常想起的記憶分數往上、久沒想起又不重要的慢慢淡出（算法在 memory-scoring）。
// 只記次數，不改寫記憶本身；一天最多算一次，同一天聊再多也只寫一次 kv。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export type RecallStat = {
    /** 被想起過的不同天數 */
    days: number;
    /** 最後一次被想起的日期（本機時間 YYYY-MM-DD） */
    lastDay: string;
    /** 最後一次被想起的時間（毫秒） */
    last: number;
    /** 手機日期往回調時記過的那一天（YYYY-MM-DD），調回來不再多算 */
    back?: string;
    /** 其中真的聊到的有幾天、最近一次是什麼時候（毫秒）。以前只要放進提示詞就算一天，分不出來的沒有這兩個 */
    talk?: number;
    lastTalk?: number;
};

type RecallStore = Record<string, Record<string, RecallStat>>;

export const RECALL_STATS_KEY = "float_memory_recall_stats_v1";
const MAX_PER_CHARACTER = 800;

registerKvMigration(RECALL_STATS_KEY);

let cache: RecallStore | null = null;

function readStore(): RecallStore {
    if (cache) return cache;
    try {
        const raw = kvGet(RECALL_STATS_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        cache = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as RecallStore : {};
    } catch {
        cache = {};
    }
    return cache;
}

function dayKey(at: number): string {
    const d = new Date(at);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function loadRecallStats(characterId: string): Record<string, RecallStat> {
    if (typeof window === "undefined") return {};
    return readStore()[characterId] ?? {};
}

/** 記下這次回覆用到的長期記憶。今天已經記過的不重複寫；失敗不影響聊天。回傳這次有沒有新記下。 */
export function recordRecall(characterId: string, memoryIds: string[], at = Date.now(), talked = false): boolean {
    if (typeof window === "undefined" || !characterId || memoryIds.length === 0) return false;
    try {
        const store = readStore();
        const today = dayKey(at);
        const stats = { ...(store[characterId] ?? {}) };
        let changed = false, touched = false;
        const talk = (id: string, before: RecallStat | undefined) => {
            if (!talked || (before?.lastTalk && dayKey(before.lastTalk) === today)) return;
            stats[id] = { ...stats[id], talk: (before?.talk ?? 0) + 1, lastTalk: at };
            touched = true;
        };
        for (const id of new Set(memoryIds)) {
            const prev = stats[id];
            if (prev?.back === today) continue;
            if (prev?.lastDay === today) {
                // 日期調回來了：同一天，只把最後時間補回來
                if (prev.back && dayKey(prev.last) !== today) { stats[id] = { ...prev, last: at }; touched = true; }
                talk(id, prev);
                continue;
            }
            const { back: _back, ...kept } = prev ?? {} as RecallStat;
            stats[id] = prev && today < prev.lastDay ? { ...prev, days: prev.days + 1, last: at, back: today }
                : { ...kept, days: (prev?.days ?? 0) + 1, lastDay: today, last: at };
            talk(id, prev);
            changed = true;
        }
        if (!changed && !touched) return false;
        const ids = Object.keys(stats);
        if (ids.length > MAX_PER_CHARACTER) {
            ids.sort((a, b) => stats[a].last - stats[b].last)
                .slice(0, ids.length - MAX_PER_CHARACTER)
                .forEach(id => { delete stats[id]; });
        }
        const next = { ...store, [characterId]: stats };
        kvSet(RECALL_STATS_KEY, JSON.stringify(next));
        cache = next;
        return changed;
    } catch {
        // 紀錄失敗不影響聊天
        return false;
    }
}

/** 記憶庫顯示「常想起」的門檻：在 3 個不同的日子被想起過。 */
export const FREQUENT_RECALL_DAYS = 3;
