// lib/core-retract-marks.ts — 有她收回過的內容的核心版本記一個記號：還能看，不能換回。
// 不比字詞（換句話說永遠比不完），只看版本：整理範圍有包到那條記憶的都算。記號只存那條記憶的 id，不存原文。
import type { MemoryEntry } from "./memory-types";
import { coreVersionOf, isAutoCoreEntry } from "./core-memory-versions";
import { changedMessages, coreRetracted } from "./changed-messages";
import { loadReviseRecords, sourceIds } from "./memory-revise";
import { loadMemoryEntriesByType, saveMemoryBatch } from "./memory-storage";
import { kvGet, kvSetAsync, registerKvMigration } from "./kv-db";

export const CORE_BLOCKED_MESSAGE = "這版有你收回過的內容，不能換回";
/** 收回留底補到哪個時間了（每個角色一個） */
export const CORE_MARKS_KEY = "float_core_marks_v1";
registerKvMigration(CORE_MARKS_KEY);

/** 因為收回而被改掉或拿掉的長期記憶；at：什麼時候收回的，那之後重新整理出來的核心不算 */
export type RetractedMemory = { id: string; createdAt: string; at?: string };
type Patch = { id: string; change: (current: MemoryEntry) => MemoryEntry | null };

const marksOf = (entry: Pick<MemoryEntry, "metadata">): string[] => {
    const list = entry.metadata?.retractedSources;
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
};
export const hasRetractedMark = (entry: Pick<MemoryEntry, "metadata">): boolean => marksOf(entry).length > 0;

const time = (value: unknown) => typeof value === "string" ? Date.parse(value) : NaN;
/** 這一版的整理範圍有沒有包到那條；沒記整理到哪的舊資料當成有包到 */
function covers(core: MemoryEntry, memory: RetractedMemory): boolean {
    const wrote = time(core.metadata?.writtenAt ?? core.createdAt);
    if (wrote > time(memory.at)) return false;
    return !(time(core.metadata?.coveredUntil) < time(memory.createdAt));
}
const isVersion = (entry: MemoryEntry) => entry.type === "core" && (isAutoCoreEntry(entry) || coreVersionOf(entry) !== null);
const heldBy = (core: MemoryEntry, memories: readonly RetractedMemory[]) => memories.filter(memory => covers(core, memory)).map(memory => memory.id);

/** 要補記號的核心版本；跟改記憶放進同一筆交易，存不進去就兩邊都沒動 */
export function markPatches(cores: readonly MemoryEntry[], memories: readonly RetractedMemory[]): Patch[] {
    return cores.filter(isVersion).flatMap(core => {
        const ids = heldBy(core, memories);
        return ids.length ? [{ id: core.id, change: (current: MemoryEntry) => {
            const had = marksOf(current), next = Array.from(new Set([...had, ...ids]));
            return next.length === had.length ? null : { ...current, metadata: { ...(current.metadata ?? {}), retractedSources: next } };
        } }] : [];
    });
}

/** 收回了、核心還沒跟著重寫過的那幾則：不能用「之後才寫的」排除 */
const notRewritten = (characterId: string) => new Set(coreRetracted(characterId).filter(item => !item.coreDone).map(item => item.id));

/** 收回了、還沒輪到整理的：那些訊息記成了哪幾條記憶 */
export function pendingRetracted(characterId: string, entries: readonly MemoryEntry[]): RetractedMemory[] {
    const waiting = notRewritten(characterId);
    return changedMessages(characterId).filter(change => change.after === null).flatMap(change => entries
        .filter(entry => entry.type === "long_term" && sourceIds(entry).includes(change.id))
        .map(entry => ({ id: entry.id, createdAt: entry.createdAt, ...(change.at && !waiting.has(change.id) ? { at: change.at } : {}) })));
}

/** 這次整理因為收回而動到的記憶 */
export function retractedIn(characterId: string, edits: ReadonlyArray<{ entry: MemoryEntry; changes: ReadonlyArray<{ id: string; after: string | null; at?: string }> }>): RetractedMemory[] {
    const waiting = notRewritten(characterId);
    return edits.flatMap(({ entry, changes }) => {
        const gone = changes.filter(change => change.after === null);
        if (!gone.length) return [];
        const at = gone.every(change => change.at && !waiting.has(change.id)) ? gone.map(change => change.at!).sort().at(-1) : undefined;
        return [{ id: entry.id, createdAt: entry.createdAt, ...(at ? { at } : {}) }];
    });
}

/** 新寫的這版，還有沒處理到的收回（寫的時候才收回、一次放不下的）就先帶著記號 */
export const marksForNewCore = (core: MemoryEntry, characterId: string, entries: readonly MemoryEntry[], handled: ReadonlySet<string>): string[] => {
    const left = new Set(coreRetracted(characterId).filter(item => !item.coreDone && !handled.has(item.id)).map(item => item.id));
    return left.size ? Array.from(new Set(heldBy(core, entries.filter(entry => entry.type === "long_term" && sourceIds(entry).some(id => left.has(id))).map(entry => ({ id: entry.id, createdAt: entry.createdAt }))))) : [];
};

const readMarked = (): Record<string, string> => {
    try {
        const saved: unknown = JSON.parse(kvGet(CORE_MARKS_KEY) ?? "{}");
        return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, string> : {};
    } catch { return {}; }
};

/** 以前收回時的留底：還沒補過記號的補上。沒存成就丟錯，下次再補；沒有新的留底就什麼都不寫。 */
export async function markFromRecords(characterId: string): Promise<void> {
    const done = readMarked()[characterId] ?? "";
    const records = loadReviseRecords(characterId).filter(record => record.at > done && !record.coreMarked && record.reasons.some(reason => reason.after === null));
    if (!records.length) return;
    const cores = (await loadMemoryEntriesByType(characterId, "core", { strict: true })).filter(isVersion);
    // 從核心拿掉的那筆只知道是哪一版；認知、側寫的不是記憶
    const patches = records.flatMap(record => !record.from ? markPatches(cores, [{ id: record.entry.id, createdAt: record.entry.createdAt, at: record.at }])
        : record.from.kind === "core" ? markPatches(cores.filter(core => core.id === record.entry.id), [{ id: record.id, createdAt: record.entry.createdAt }]) : []);
    if (patches.length && !(await saveMemoryBatch([], patches))) throw new Error("記憶資料庫打不開");
    await kvSetAsync(CORE_MARKS_KEY, JSON.stringify({ ...readMarked(), [characterId]: records.map(record => record.at).sort().at(-1) }));
}

/** 她按了復原、要留著：那條記憶的記號拿掉（同一條還有別的收回就留著） */
export async function unmarkCores(characterId: string, recordId: string): Promise<void> {
    const records = loadReviseRecords(characterId), record = records.find(item => item.id === recordId);
    if (!record) return;
    const id = record.from?.kind === "core" ? record.id : record.from ? "" : record.entry.id;
    if (!id || records.some(item => item !== record && !item.from && item.entry.id === id && item.reasons.some(reason => reason.after === null))) return;
    const marked = (await loadMemoryEntriesByType(characterId, "core", { strict: true })).filter(core => marksOf(core).includes(id));
    if (!marked.length) return;
    await saveMemoryBatch([], marked.map(core => ({ id: core.id, change: (current: MemoryEntry) => ({ ...current, metadata: { ...(current.metadata ?? {}), retractedSources: marksOf(current).filter(item => item !== id) } }) })));
}
