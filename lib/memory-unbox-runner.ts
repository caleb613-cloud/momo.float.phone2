// lib/memory-unbox-runner.ts
// 拆盒／復原的實際讀寫（規則見 memory-unbox.ts）。角色正在整理記憶時不動。

import { deleteMemoryEntries, loadMemoryConfig, loadMemoryEntries, saveMemoryBatch, saveMemoryEntry } from "./memory-storage";
import { isMemoryBusy, markMemoryBusy, unmarkMemoryBusy } from "./memory-busy";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { generateEmbedding, prefetchEmbeddings, resolveEmbeddingModel } from "./memory-embedding";
import { legacySimilarityBoxIds, loadUnboxRecords, planRestore, removeUnboxRecord, runUnbox, saveUnboxRecord } from "./memory-unbox";
import type { MemoryEntry } from "./memory-types";

export const MEMORY_BUSY_MESSAGE = "正在整理記憶，請稍後再試";

async function withLock<T>(characterId: string, run: () => Promise<T>): Promise<T | { busy: true }> {
    if (isMemoryBusy(characterId)) return { busy: true };
    markMemoryBusy(characterId);
    try {
        return await run();
    } finally {
        unmarkMemoryBusy(characterId);
    }
}

export type UnboxResult = { boxes: number; members: number; busy?: boolean };

/** 拆盒。回傳拆了幾盒、幾條記憶回到原本的房間；備份或記憶寫不進去會丟錯，什麼都不改。 */
export async function unboxBoxes(characterId: string, boxIds: string[]): Promise<UnboxResult> {
    let backedUp = "";
    const result = await withLock(characterId, () => runUnbox(boxIds, {
        load: () => loadMemoryEntries(characterId, { strict: true }),
        save: saveMemoryEntry,
        remove: deleteMemoryEntries,
        batch: saveMemoryBatch,
        backup: async record => { await saveUnboxRecord(characterId, record); backedUp = record.id; },
    }).catch(async error => {
        // 沒拆成：剛才那筆備份也拿掉，免得出現一筆不存在的「復原」
        if (backedUp) await removeUnboxRecord(characterId, backedUp).catch(() => undefined);
        throw error;
    }));
    return "busy" in result ? { boxes: 0, members: 0, busy: true } : result;
}

export async function unboxLegacyBoxes(characterId: string): Promise<UnboxResult> {
    const ids = legacySimilarityBoxIds(await loadMemoryEntries(characterId, { strict: true }));
    return ids.length ? unboxBoxes(characterId, ids) : { boxes: 0, members: 0 };
}

/** 復原最近一次拆盒；盒的向量重新算（算不出來就先不帶，照關鍵字想起）。 */
export async function restoreLastUnbox(characterId: string): Promise<{ success: boolean; boxes: number; busy?: boolean }> {
    const result = await withLock(characterId, async () => {
        const record = loadUnboxRecords(characterId).at(-1);
        if (!record) return { success: false, boxes: 0 };
        const { boxes, memberUpdates } = planRestore(record, await loadMemoryEntries(characterId, { strict: true }));
        const config = loadMemoryConfig();
        const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
        const canEmbed = Boolean(embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig));
        if (canEmbed) await prefetchEmbeddings(boxes.map(box => box.content), embeddingApiConfig!, { timeoutMs: 30000 });
        const withVectors: MemoryEntry[] = [];
        for (const box of boxes) {
            let embedding: number[] | undefined;
            if (canEmbed && box.content.trim()) {
                try { embedding = (await generateEmbedding(box.content, embeddingApiConfig!, { timeoutMs: 15000 })) ?? undefined; } catch { /* 先不帶 */ }
            }
            withVectors.push(embedding ? { ...box, embedding } : box);
        }
        // 算向量的時候成員可能被刪掉或改過：套在最新那份上只補盒號；盒和成員一起寫，不會只放回一半
        const saved = await saveMemoryBatch(withVectors, memberUpdates.map(({ id, metadata }) => ({
            id,
            change: current => current.metadata?.boxId ? null : { ...current, metadata: { ...(current.metadata ?? {}), boxId: metadata?.boxId } },
        })));
        if (!saved) throw new Error("記憶資料庫打不開");
        await removeUnboxRecord(characterId, record.id);
        return { success: true, boxes: boxes.length };
    });
    return "busy" in result ? { success: false, boxes: 0, busy: true } : result;
}
