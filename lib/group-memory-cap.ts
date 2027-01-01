// lib/group-memory-cap.ts — 群聊裡每位成員帶幾條想起的記憶。挑哪些、怎麼排照原本的想起結果，這裡只決定帶幾條。
import { safetyItems } from "./core-safety";
import { attachTrace, traceOf } from "./memory-recall-trace";
import { isPinned } from "./memory-rooms";
import { DEFAULT_MEMORY_CONFIG, type MemoryConfig, type MemoryEntry } from "./memory-types";

/** 每位成員最多帶幾條；過敏、不能吃的、約定、她說過不要提的不算在內 */
export const GROUP_MEMBER_RECALL_LIMIT = 8;

const NOT_EAT = /過敏|不能吃|不能喝|不吃|不喝|忌口|禁食|不能碰/;
const NOT_MENTION = /(?:不要|別|不准|不想|不願意|禁止|不喜歡)[^，。；！？\n]{0,8}(?:提|聊|講|說|問)/;

export function mustKeepMemory(entry: MemoryEntry, people: readonly string[], now = Date.now()): boolean {
    const text = entry.content ?? "";
    return entry.category === "promise" || isPinned(entry, now) || NOT_EAT.test(text) || NOT_MENTION.test(text) || /約好|答應|說好/.test(text) || safetyItems(text, people).length > 0;
}

/** results 已經照相關度排好。她自己調過想起幾條或記憶額度的，照她的，不再收 */
export function capGroupRecall(results: MemoryEntry[], config: Pick<MemoryConfig, "longTermRecallLimit" | "longTermTokenBudget">, people: readonly string[], now = Date.now()): MemoryEntry[] {
    if (config.longTermRecallLimit !== DEFAULT_MEMORY_CONFIG.longTermRecallLimit || config.longTermTokenBudget !== DEFAULT_MEMORY_CONFIG.longTermTokenBudget) return results;
    if (results.length <= GROUP_MEMBER_RECALL_LIMIT) return results;
    let room = GROUP_MEMBER_RECALL_LIMIT;
    const sent = results.filter(entry => mustKeepMemory(entry, people, now) || room-- > 0);
    const trace = traceOf(results);
    if (!trace) return sent;
    const taken = new Set(sent);
    const dropped = results.flatMap((entry, i): Array<[string, number, "limit"]> => taken.has(entry) ? [] : [[entry.id, i + 1, "limit"]]);
    return attachTrace(sent, { ...trace, limit: GROUP_MEMBER_RECALL_LIMIT, left: [...dropped, ...trace.left] });
}
