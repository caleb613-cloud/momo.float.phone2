// lib/memory-text-merge-runner.ts
// 分開一筆文字合併的實際讀寫（規則見 memory-text-dedupe.ts）。角色正在整理記憶時不動。

import type { MemoryEntry } from "./memory-types";
import { loadMemoryConfig, loadMemoryEntries, saveMemoryBatch } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
import { isMemoryBusy, markMemoryBusy, unmarkMemoryBusy, withTabLock } from "./memory-busy";
import { loadTextMergeRecords, planTextMergeUndo, removeTextMergeRecord, textMergeBackupKey } from "./memory-text-dedupe";
import { resetLinkBackfill } from "./memory-links";
import { kvReload } from "./kv-db";

export type TextMergeUndoResult = { success: boolean; busy?: boolean; restoredTarget?: boolean };

export async function undoTextMerge(characterId: string, recordId: string): Promise<TextMergeUndoResult> {
    if (isMemoryBusy(characterId)) return { success: false, busy: true };
    // 別的分頁正在整理或分開：不要同時動
    return withTabLock<TextMergeUndoResult>("summary", characterId, () => undoLocked(characterId, recordId), { success: false, busy: true });
}

async function undoLocked(characterId: string, recordId: string): Promise<TextMergeUndoResult> {
    markMemoryBusy(characterId);
    try {
        await kvReload(textMergeBackupKey(characterId));
        const record = loadTextMergeRecords(characterId).find(item => item.id === recordId);
        if (!record) return { success: false };
        const current = (await loadMemoryEntries(characterId, { strict: true })).find(entry => entry.id === record.targetId);
        const { revived, restoredTarget } = planTextMergeUndo(record, current, characterId, Date.now());
        // 有設向量就補算一次，分開的那條才想得起來；算不出來先不帶，照關鍵字
        const config = loadMemoryConfig();
        const embeddingApiConfig = config.vectorRecallEnabled && !record.mergedEntry ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
        if (embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig)) {
            try { revived.embedding = (await generateEmbedding(revived.content, embeddingApiConfig, { timeoutMs: 15000 })) ?? undefined; } catch { /* 先不帶 */ }
        }
        // 算向量的時候那條可能又被改過或刪掉：寫入時照最新那份再判斷一次
        let targetRestored = false;
        // 照原 id 放回去的，那條還在（合併到一半關掉）就不蓋掉它
        let stillThere = false;
        const saved = await saveMemoryBatch(record.mergedEntry ? [] : [revived], [
            ...(record.mergedEntry ? [{ id: revived.id, change: () => { stillThere = true; return null; } }] : []),
            ...(restoredTarget ? [{ id: record.targetId, change: (latest: MemoryEntry) => {
                const next = planTextMergeUndo(record, latest, characterId, Date.now()).restoredTarget;
                targetRestored = Boolean(next);
                return next;
            } }] : []),
        ], () => record.mergedEntry && !stillThere ? [revived] : []);
        if (!saved) return { success: false };
        // 合併時那條的連結跟著清掉了：排到閒下來時重新補
        if (record.mergedEntry) resetLinkBackfill(characterId);
        await removeTextMergeRecord(characterId, record.id);
        return { success: true, restoredTarget: targetRestored };
    } finally {
        unmarkMemoryBusy(characterId);
    }
}
