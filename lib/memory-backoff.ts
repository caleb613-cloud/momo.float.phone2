// lib/memory-backoff.ts
// 背景整理失敗後的冷卻：失敗一次記一次，5 分鐘起每次加倍、最長 6 小時才自動再試；成功就清掉。
// 只是這台裝置上的狀態，不進備份。手動按「現在整理」不受限。

import { isCharacterGone } from "./gone";
import { kvGet, kvSet } from "./kv-db";
import { withoutSecrets } from "./plain-error";

export const BACKOFF_BASE_MS = 5 * 60_000;
export const BACKOFF_MAX_MS = 6 * 3_600_000;
export const SUMMARY_BACKOFF_KEY = "float_memory_summary_backoff_v1";
export const CORE_BACKOFF_KEY = "float_memory_core_backoff_v1";

/** error：上次沒成功的原因（已拿掉金鑰和網址），重開後還看得到 */
export type BackoffState = { failures: number; lastAttemptAt: number; error?: string };

export function backoffMs(failures: number, base = BACKOFF_BASE_MS, max = BACKOFF_MAX_MS): number {
    if (failures <= 0) return 0;
    return Math.min(max, base * 2 ** (failures - 1));
}

/** 現在還在冷卻中嗎。 */
export function inBackoff(state: BackoffState | undefined, now: number): boolean {
    // 上次記的時間比現在還晚：手機時間被調回來過，不算在冷卻
    return Boolean(state && state.failures > 0 && now >= state.lastAttemptAt && now < state.lastAttemptAt + backoffMs(state.failures));
}

function readAll(key: string): Record<string, BackoffState> {
    try {
        const raw = kvGet(key);
        const data: unknown = raw ? JSON.parse(raw) : {};
        return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, BackoffState> : {};
    } catch {
        return {};
    }
}

export function loadBackoff(key: string, id: string): BackoffState | undefined {
    return readAll(key)[id];
}

const reason = (error?: string) => error?.trim() ? { error: withoutSecrets(error.trim()).slice(0, 200) } : {};

export function recordBackoffFailure(key: string, id: string, now = Date.now(), error?: string): void {
    if (isCharacterGone(id)) return; // 刪掉的角色不留失敗紀錄
    const all = readAll(key);
    all[id] = { failures: (all[id]?.failures ?? 0) + 1, lastAttemptAt: now, ...reason(error) };
    kvSet(key, JSON.stringify(all));
}

/** 沒打出去就停了（例如還沒設 API）：只記原因，不算失敗次數、不用冷卻 */
export function noteBackoffReason(key: string, id: string, error: string, now = Date.now()): void {
    const all = readAll(key);
    all[id] = { failures: 0, lastAttemptAt: now, ...reason(error) };
    kvSet(key, JSON.stringify(all));
}

/** 冷卻到什麼時候；沒在冷卻回 null */
export function backoffUntil(state: BackoffState | undefined, now = Date.now()): number | null {
    return state && inBackoff(state, now) ? state.lastAttemptAt + backoffMs(state.failures) : null;
}

export function clearBackoff(key: string, id: string): void {
    const all = readAll(key);
    if (!all[id]) return;
    delete all[id];
    kvSet(key, JSON.stringify(all));
}
