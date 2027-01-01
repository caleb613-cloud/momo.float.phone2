// lib/memory-usage-log.ts — 記憶第二批：記下「這次回覆用了哪些記憶」。
// 私聊與群聊每次檢索完記憶就記一筆（只存記憶 id、類型與一小段預覽），
// 聊天裡長按角色訊息可以查看、當場修改、刪除或調重要度。
// 只存最近 MAX_RECORDS 筆，寫入是一次 kv 設定，不在回覆的路上做其他事。

import { localDateKey } from "./memory-event-time";
import { clipText } from "./clip-text";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { MemoryEntry } from "./memory-types";
import { recordRecall } from "./memory-dynamics";
import { LIFELIKE, settleTalk } from "./memory-lifelike";
import { recordCoRecall } from "./memory-links";
import { saveTrace, traceOf } from "./memory-recall-trace";

export type MemoryUsageItem = {
  id: string;
  type: MemoryEntry["type"];
  /** 當時的內容預覽；記憶之後被刪掉時用來顯示「已刪除」的是哪一則 */
  preview: string;
};

export type MemoryUsageRecord = {
  id: string;
  sessionId: string;
  characterId: string;
  at: number;
  items: MemoryUsageItem[];
};

const KEY = "float_memory_usage_log_v1";
const MAX_RECORDS = 150;
const PREVIEW_CHARS = 60;
/** 回覆訊息與檢索時間最多相差多久還算同一次（生成＋工具呼叫可能要幾分鐘） */
const MATCH_WINDOW_MS = 15 * 60 * 1000;

registerKvMigration(KEY);

function readAll(): MemoryUsageRecord[] {
  try {
    const raw = kvGet(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function toItem(entry: MemoryEntry): MemoryUsageItem {
  const text = String(entry.content ?? "").replace(/\s+/g, " ").trim();
  return {
    id: entry.id,
    type: entry.type,
    preview: text.length > PREVIEW_CHARS ? `${clipText(text, PREVIEW_CHARS)}…` : text,
  };
}

/** 算進「聊過」（LIFELIKE.talkedCounts 關掉時是「被想起過」）；一起被想起的連結變強：今天各自記過、但還沒一起算過的那幾對也加一次 */
function countRecall(characterId: string, ids: string[], at: number): void {
  const fresh = recordRecall(characterId, ids, at, LIFELIKE.talkedCounts);
  recordCoRecall(characterId, ids, { day: localDateKey(at), onlyNew: !fresh });
}

type Talk = { history: Parameters<typeof settleTalk>[0]["history"]; /** 群聊只看這個人說的 */ speaker?: string; /** 另外多帶的那一條 */ also?: MemoryEntry | null };

/** 挑記憶之前先看：之前給他的那幾條後來有沒有聊到（聊到的算進去，他提了她沒接的這次就先不拿出來） */
export function noteTalk(sessionId: string, characterId: string, talk: Talk, given: MemoryEntry[] = [], at = Date.now()): void {
  if (!sessionId || !characterId) return;
  try {
    const talked = settleTalk({ characterId, sessionId, history: talk.history, speaker: talk.speaker, memories: given, now: at });
    if (talked.length) countRecall(characterId, talked, at);
  } catch {
    // 紀錄失敗不影響聊天
  }
}

/** 記下一次回覆注入的記憶；失敗不影響回覆。 */
export function recordMemoryUsage(
  sessionId: string,
  characterId: string,
  longTerm: MemoryEntry[] | null | undefined,
  core: MemoryEntry[] | null | undefined,
  at = Date.now(),
  /** 這段聊天；有給才會看後來有沒有聊到 */
  talk?: Talk,
): void {
  try {
    const given = [...(longTerm ?? []), ...(talk?.also ? [talk.also] : [])];
    if (talk) noteTalk(sessionId, characterId, talk, given, at);
    // 便利貼合成的那一筆，記成實際的那幾條長期記憶（記憶庫裡找得到、能當場修改）
    const expanded = (core ?? []).flatMap(entry => {
      const pinnedEntries = entry?.metadata?.pinnedEntries;
      if (!Array.isArray(pinnedEntries)) return [entry];
      return pinnedEntries.map(item => ({ ...entry, id: String(item.id), type: "long_term" as const, content: String(item.content ?? "") }));
    });
    const items = [...expanded, ...given]
      .filter(entry => entry && typeof entry.id === "string")
      .map(toItem);
    if (!sessionId || !characterId) return;
    // 這次沒用到：剛剛有上一輪的紀錄才記，免得這則回覆對到上一輪的記憶
    if (items.length === 0 && !nearestRecord(sessionId, at, characterId)?.items.length) return;
    // 衰減晉升：長期記憶記下今天被想起過（一天只算一次）
    const longTermIds = (longTerm ?? []).filter(entry => entry?.type === "long_term").map(entry => entry.id);
    // 一起被想起的記憶連結變強；同一天同一批不重複算
    // 放進提示詞不等於聊過：上面看過真的有聊的才算
    if (!LIFELIKE.talkedCounts) countRecall(characterId, longTermIds, at);
    const record: MemoryUsageRecord = {
      id: `mu_${at}_${Math.random().toString(36).slice(2, 7)}`,
      sessionId,
      characterId,
      at,
      items,
    };
    const next = [...readAll(), record].slice(-MAX_RECORDS);
    kvSet(KEY, JSON.stringify(next));
    const trace = traceOf(longTerm);
    if (trace) saveTrace(record.id, trace);
  } catch {
    // 紀錄失敗不影響聊天
  }
}

/** 現實向的 App（行事曆、棲所、日記、朋友圈）想起長期記憶：算進「常被想起」與一起被想起的連結。
 * 夢境、劇情、視覺小說、共創、黑市等虛構情節不算，免得想像的事把記憶權重拉偏。 */
export function recordAppRecall(characterId: string, longTerm: MemoryEntry[] | null | undefined, at = Date.now()): void {
  try {
    const ids = (longTerm ?? []).filter(entry => entry?.type === "long_term" && typeof entry.id === "string").map(entry => entry.id);
    // 這些地方沒有跟她聊
    if (LIFELIKE.talkedCounts || !characterId || ids.length === 0) return;
    countRecall(characterId, ids, at);
  } catch {
    // 紀錄失敗不影響生成
  }
}

/** 不晚於 at、相差在 MATCH_WINDOW_MS 內最近的一筆（紀錄可能晚寫，不能只看寫入的先後） */
function nearestRecord(sessionId: string, at: number, characterId?: string): MemoryUsageRecord | null {
  let best: MemoryUsageRecord | null = null;
  for (const record of readAll()) {
    if (record.sessionId !== sessionId || (characterId && record.characterId !== characterId)) continue;
    if (record.at > at || at - record.at > MATCH_WINDOW_MS) continue;
    if (!best || record.at >= best.at) best = record;
  }
  return best;
}

/**
 * 找某則角色訊息當時用到的記憶：同會話（群聊再比對發言角色）、
 * 檢索時間不晚於訊息時間且相差在 MATCH_WINDOW_MS 內的最近一筆。
 */
export function findMemoryUsageForMessage(
  sessionId: string,
  messageCreatedAt: string,
  characterId?: string,
): MemoryUsageRecord | null {
  const createdMs = Date.parse(messageCreatedAt);
  if (!Number.isFinite(createdMs)) return null;
  return nearestRecord(sessionId, createdMs, characterId);
}

/** 常駐認知是合成出來的條目（一個區塊一則），不能在這裡逐則改，只能到記憶庫改。 */
export function isEditableUsageItem(item: MemoryUsageItem): boolean {
  return item.type === "long_term" || item.type === "core";
}
