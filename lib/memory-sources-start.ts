// lib/memory-sources-start.ts — 「哪些內容會記住」一開始怎麼設。
// 全新安裝：編出來的故事（在場、共創、劇情、漫卷、冒險）先關著。
// 存過設定的照存的；沒存過但手機裡有資料、或以前打開過的，維持全開。
import { loadCharacters } from "./character-storage";
import { loadChatContacts, loadChatSessions } from "./chat-storage";
import type { ModulePayload, SourceBackup } from "./data-management/types";
import { unreadStores } from "./hydration-gate";
import { isKvHydrated, kvGet } from "./kv-db";
import { hasSavedMemoryConfig, isFreshMemoryStart, MEMORY_SOURCES_START_KEY, setFreshMemoryStart } from "./memory-storage";
import { loadMomentPosts } from "./moments-storage";
import { loadApiConfigs } from "./settings-storage";

/** 以前打開過就會有的記號（desktop-shell 每次開機補上，在這個判斷之後才寫） */
export const OPENED_BEFORE_KEY = "ai_phone_orphan_db_cleaned_v1";

/**
 * 開機資料都讀完之後呼叫一次。是全新的才記下來，記了就不再重判；其他情況什麼都不寫。
 * 還有沒讀出來的就先不判斷（這段時間照舊全開）。
 */
export function settleMemorySourcesStart(): void {
    if (typeof window === "undefined" || !isKvHydrated() || unreadStores().length > 0) return;
    if (isFreshMemoryStart() || hasSavedMemoryConfig() || kvGet(OPENED_BEFORE_KEY) !== null) return;
    if (loadCharacters().length || loadChatSessions().length || loadChatContacts().length || loadMomentPosts().length || loadApiConfigs().length) return;
    setFreshMemoryStart(true);
}

/**
 * 還原備份時：備份不是從全新開始的手機來的，這支手機就不再算全新（備份裡沒存過記憶設定的人才不會突然變成關）。
 * 反過來不會把原本在用的手機變成全新的。
 */
export function restoreMemorySourcesStart(moduleId: ModulePayload["moduleId"], payload: SourceBackup): SourceBackup {
    if (moduleId !== "memory" || payload.type !== "kv") return payload;
    if (payload.records.find(record => record.key === MEMORY_SOURCES_START_KEY)?.value !== "fresh") setFreshMemoryStart(false);
    return { ...payload, records: payload.records.filter(record => record.key !== MEMORY_SOURCES_START_KEY) };
}
