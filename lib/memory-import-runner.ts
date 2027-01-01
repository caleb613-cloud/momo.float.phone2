// lib/memory-import-runner.ts
// 搬家的實際執行：接上 API、向量、記憶資料庫與連結（整理規則見 memory-import.ts）。

import { withPlainTaiwan } from "./tone-rule";
import type { ApiConfig } from "./settings-types";
import type { MemoryEntry } from "./memory-types";
import { loadMemoryConfig, loadMemoryEntries, saveMemoryBatch, saveMemoryEntry } from "./memory-storage";
import { loadApiConfigs, loadBindingConfig, resolveAuxiliaryApiConfig, resolveBinding } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
import { isEmptyBox } from "./memory-boxes";
import { addLinks, buildAutoLinks, pruneCharacterLinks, resetLinkBackfill } from "./memory-links";
import { markMemoryBusy, unmarkMemoryBusy } from "./memory-busy";
import { CHARACTER_GONE_MESSAGE, assertCharacterHere, isCharacterGone, isCharacterGoneError } from "./gone";
import { isConfirmedOutsideImport, planImportRemoval, runMemoryImport, withoutBoxMembers, type ImportProgress, type ImportResult } from "./memory-import";

/** 先用明確選的記憶總結 API；沒選就用角色私聊綁的 API；再沒有就是全域預設。 */
export function resolveImportApiConfig(characterId: string): ApiConfig | null {
    const bindings = loadBindingConfig();
    const summaryId = bindings.memorySummaryApiConfigId;
    const summary = summaryId ? loadApiConfigs().find(config => config.id === summaryId) : undefined;
    if (summary) return summary;
    const apiConfigId = resolveBinding(bindings, characterId, "chat").apiConfigId;
    const bound = apiConfigId ? loadApiConfigs().find(config => config.id === apiConfigId) : undefined;
    return bound ?? resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
}

/** 正在搬家的角色：同時跑兩次會互相看不到對方剛存的，存成兩份 */
const importing = new Set<string>();

export async function startMemoryImport(
    characterId: string,
    characterName: string,
    text: string,
    onProgress?: (progress: ImportProgress) => void,
): Promise<ImportResult> {
    const apiConfig = resolveImportApiConfig(characterId);
    if (!apiConfig) return { success: false, added: 0, failedParts: 0, importId: "", error: "還沒有可用的 API" };
    if (importing.has(characterId)) return { success: false, added: 0, failedParts: 0, importId: "", error: "上一次搬家還在整理，等它好了再試" };
    const config = loadMemoryConfig();
    const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
    const canEmbed = Boolean(embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig));
    importing.add(characterId);
    markMemoryBusy(characterId);
    try {
        return await runMemoryImport(characterId, characterName, text, {
            call: async (prompt, label) => {
                const result = await simpleLLMCall(apiConfig, [{ role: "user", content: withPlainTaiwan(prompt) }], { temperature: 0.3, label });
                // 等模型的時候角色被刪了：後面的批次也不送
                assertCharacterHere(characterId);
                return result;
            },
            loadExisting: () => loadMemoryEntries(characterId, { strict: true }),
            embed: canEmbed ? content => generateEmbedding(content, embeddingApiConfig!, { timeoutMs: 15000 }) : undefined,
            save: async entry => {
                assertCharacterHere(characterId);
                return saveMemoryEntry(entry);
            },
            afterSave: (added: MemoryEntry[], existing: MemoryEntry[]) => {
                const alive = new Set([...existing, ...added].map(entry => entry.id));
                addLinks(characterId, buildAutoLinks(added, existing), alive);
            },
        }, onProgress);
    } catch (error) {
        if (!isCharacterGoneError(error)) throw error;
        return { success: false, added: 0, failedParts: 0, importId: "", error: CHARACTER_GONE_MESSAGE };
    } finally {
        // 搬進來的記憶日期多半比補建進度早：讓補建從頭再看一次（只補連結）
        if (!isCharacterGone(characterId)) resetLinkBackfill(characterId);
        importing.delete(characterId);
        unmarkMemoryBusy(characterId);
    }
}

/**
 * 移除某一次搬家新增的記憶（只刪標著那個 importId、且之後沒在聊天裡被印證或糾正過的）。
 * 同時從事件盒成員裡拿掉（同一筆交易，刪不掉盒也不動）、清掉連到它們的連結。回傳刪了幾條、保留幾條。
 */
export async function removeMemoryImport(characterId: string, importId: string): Promise<{ removed: number; kept: number }> {
    const entries = await loadMemoryEntries(characterId, { strict: true });
    const plan = planImportRemoval(entries, importId);
    if (plan.deleteIds.length === 0) return { removed: 0, kept: plan.kept };
    const removed = new Set<string>();
    const saved = await saveMemoryBatch([], [
        ...plan.deleteIds.map(id => ({ id, change: (current: MemoryEntry) => {
            // 按下移除之後才在聊天裡印證的也保留
            if (isConfirmedOutsideImport(current)) return null;
            removed.add(id);
            return "delete" as const;
        } })),
        ...plan.boxUpdates.map(({ id }) => ({ id, change: (current: MemoryEntry) => {
            const next = withoutBoxMembers(current, removed);
            // 沒寫過經過、盒裡一條都不剩：空盒一起收
            return next && isEmptyBox(next, member => !removed.has(member) && entries.some(entry => entry.id === member)) ? "delete" as const : next;
        } })),
    ]);
    if (!saved) throw new Error("記憶資料庫打不開");
    pruneCharacterLinks(characterId, new Set(entries.filter(entry => !removed.has(entry.id)).map(entry => entry.id)));
    return { removed: removed.size, kept: plan.kept };
}
