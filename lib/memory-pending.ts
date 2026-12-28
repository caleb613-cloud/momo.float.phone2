// lib/memory-pending.ts — 自動整理什麼時候該跑：跟記憶庫卡片同一個「還沒整理的則數」，每一則訊息都算。
import { getEventCounter, getLastSummarizedTimestamp, loadMemoryConfig } from "./memory-storage";
import { filterTimelineByAllowedSources, loadNativeTimeline } from "./short-term-assembler";

/** 還沒整理的則數：進度之後的，和補進來得晚、還沒整理過的（跟整理時讀的一樣；已套用記憶來源開關） */
export function countPendingEvents(characterId: string): number {
  const watermark = getLastSummarizedTimestamp(characterId);
  return filterTimelineByAllowedSources(
    loadNativeTimeline(characterId, watermark ? { afterTimestamp: watermark, includeLateMessages: true } : undefined),
    loadMemoryConfig().shortTermAllowedSources,
  ).length;
}

type Check = { mark: string; pending: number; counter: number };
const checks = new Map<string, Check>();
/** 一次回覆最多當成多出這麼多則：離目標還遠時就先不重數 */
const MAX_PER_EVENT = 10;

/**
 * 滿 every 則了沒。計數器只拿來看「有沒有新的動靜」：離目標還很遠時不必每次回覆都重數，
 * 快到了才每次數，所以不會晚於該整理的那一刻太多，也不會拖慢聊天。
 */
export function isSummaryDue(characterId: string, every: number): boolean {
  const mark = `${getLastSummarizedTimestamp(characterId) ?? ""}|${every}`;
  const counter = getEventCounter(characterId);
  const last = checks.get(characterId);
  if (last && last.mark === mark && counter >= last.counter
    && counter - last.counter < Math.ceil((every - last.pending) / MAX_PER_EVENT)) return false;
  const pending = countPendingEvents(characterId);
  checks.set(characterId, { mark, pending, counter });
  return pending >= every;
}

export function resetSummaryDueForTests(): void {
  checks.clear();
}
