// lib/core-memory-restore.ts
// 「換回這版」：把舊版核心記憶的內容存成新的一版。不呼叫模型、不動常駐認知與整理進度、不刪任何版本。

import type { MemoryEntry } from "./memory-types";
import { loadMemoryEntries, saveMemoryEntry } from "./memory-storage";
import { nextCoreVersion, selectActiveCoreEntries } from "./core-memory-versions";
import { CORE_BUSY_MESSAGE, withCoreBuildLock } from "./core-memory-builder";
import { CHARACTER_GONE_MESSAGE, isCharacterGone } from "./gone";

/** 跟著內容走的欄位；使用者編輯的記號不帶 */
const CARRIED_META = ["timeSpan", "sourceSessionIds", "summarizedLongTermEntries"];

export type CoreRestoreResult = { success: boolean; error?: string };

export async function restoreCoreVersion(characterId: string, entryId: string): Promise<CoreRestoreResult> {
    try {
        return await withCoreBuildLock<CoreRestoreResult>(characterId, async () => {
            const cores = (await loadMemoryEntries(characterId, { strict: true })).filter(entry => entry.type === "core");
            const target = cores.find(entry => entry.id === entryId);
            if (!target) return { success: false, error: "這一版已經不在了" };
            if (selectActiveCoreEntries(cores).includes(target)) return { success: true };
            if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
            const now = new Date().toISOString();
            const carried = Object.fromEntries(Object.entries(target.metadata ?? {}).filter(([key]) => CARRIED_META.includes(key)));
            const entry: MemoryEntry = {
                id: `mem_core_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                characterId,
                sourceApp: target.sourceApp,
                type: "core",
                content: target.content,
                ...(target.embedding ? { embedding: target.embedding } : {}),
                importance: target.importance,
                createdAt: now,
                updatedAt: now,
                metadata: { ...carried, coreVersion: nextCoreVersion(cores), restoredFrom: target.id },
            };
            if (!(await saveMemoryEntry(entry))) return { success: false, error: "記憶資料庫打不開，核心記憶沒有變動" };
            return { success: true };
        }, { success: false, error: CORE_BUSY_MESSAGE });
    } catch (error) {
        console.warn("[CoreMemory] restore failed:", error);
        return { success: false, error: "沒有換回成功，請再試一次" };
    }
}
