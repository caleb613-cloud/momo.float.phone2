// lib/group-topic-share-runner.ts
// 把剛整理好的群聊話題收進每位成員的記憶（規則見 group-topic-share.ts）。失敗不影響群聊。

import { sawTopic } from "./group-membership";
import type { TopicBox } from "./group-topic-boxes";
import { markTopicsShared } from "./group-topic-boxes";
import { topicMemoryContent, topicToMemberMemory } from "./group-topic-share";
import { loadMemoryConfig, loadMemoryEntriesByType, patchMemoryEntry, saveMemoryEntry } from "./memory-storage";
import { endedBy } from "./memory-closure";
import { memoryEventDateKey } from "./memory-event-time";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { resolveAuxiliaryApiConfig, resolveUserIdentity } from "./settings-storage";
import { generateEmbeddings, resolveEmbeddingModel } from "./memory-embedding";
import { addLinks, buildAutoLinks } from "./memory-links";
import { isMemoryBusy } from "./memory-busy";
import { loadChatSessions } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import type { MemoryEntry } from "./memory-types";
import { isCharacterGone } from "./gone";

export async function shareTopicsToMembers(group: { id: string; name: string }, memberIds: string[], fresh: TopicBox[], /** 以前沒收到的：不另外算向量，之後跟其他缺向量的一起補 */ missed: TopicBox[] = []): Promise<number> {
    const boxes = [...fresh, ...missed];
    if (boxes.length === 0 || memberIds.length === 0) return 0;
    const config = loadMemoryConfig();
    const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
    // 同一盒每個人收的文字一樣：向量只算一次
    let vectors: Array<number[] | null> = [];
    if (fresh.length && embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig)) {
        try {
            vectors = (await generateEmbeddings(fresh.map(box => topicMemoryContent(box, group.name)), embeddingApiConfig, { timeoutMs: 15000 })) ?? [];
        } catch { vectors = []; }
    }
    const shared: Record<string, string[]> = {};
    let added = 0;
    const now = Date.now(), characters = loadCharacters(), people = [resolveUserIdentity(undefined, "group_chat")?.name ?? "", ...characters.map(item => item.name)].filter(Boolean);
    for (const memberId of memberIds) {
        // 算向量、存前一位的時候群被刪、這位被刪或退群：不收
        const members = loadChatSessions().find(session => session.id === group.id)?.participantIds;
        if (!members) return added;
        if (!members.includes(memberId) || isCharacterGone(memberId)) continue;
        // 這個角色正在整理記憶就先跳過，不跟整理打架；群裡下一輪再補給他（見 missedTopics）
        if (isMemoryBusy(memberId)) continue;
        const here = loadChatSessions().find(session => session.id === group.id), self = characters.find(item => item.id === memberId), zone = normalizeTimeZone(self?.timeZone) ?? getSystemTimeZone();
        if (!here || !boxes.some(box => !box.sharedTo?.includes(memberId) && sawTopic(here, memberId, self?.name ?? "", box))) continue;
        const existing = await loadMemoryEntriesByType(memberId, "long_term");
        const saved: MemoryEntry[] = [];
        const name = self?.name ?? "";
        for (const [i, box] of boxes.entries()) {
            // 讀他的記憶、存前一盒的時候群被刪、他被刪或退群：不收
            const current = loadChatSessions().find(session => session.id === group.id);
            if (!current?.participantIds?.includes(memberId) || isCharacterGone(memberId)) break;
            if (box.sharedTo?.includes(memberId)) continue;
            // 那段聊天他不在群裡：不收進他的記憶
            if (!sawTopic(current, memberId, name, box)) continue;
            const entry = topicToMemberMemory(box, { id: memberId }, group, [...existing, ...saved], {
                now,
                embedding: vectors[i] ?? undefined,
                makeId: () => `mem_lt_topic_${now}_${i}_${Math.random().toString(36).slice(2, 8)}`,
            });
            // 沒存成功的不記成收過，不然這盒他就永遠不知道了
            if (entry && !(await saveMemoryEntry(entry).catch(() => false))) continue;
            // 重複的也記成「收過」，私聊就不再另外帶這盒
            (shared[box.id] ??= []).push(memberId);
            if (!entry) continue;
            saved.push(entry);
            // 群裡已經做完的事：他還在等的那條一起結案
            for (const { id, change } of endedBy({ id: entry.id, text: entry.content, day: memoryEventDateKey(entry, zone) }, existing, people, item => memoryEventDateKey(item, zone), new Date(now).toISOString())) await patchMemoryEntry(id, change).catch(() => undefined);
            added++;
        }
        if (saved.length) {
            const alive = new Set([...existing, ...saved].map(entry => entry.id));
            addLinks(memberId, buildAutoLinks(saved, existing), alive);
        }
    }
    markTopicsShared(group.id, shared);
    return added;
}
