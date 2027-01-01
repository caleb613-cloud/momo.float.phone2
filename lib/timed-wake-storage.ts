import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { SaidWhen } from "./said-wake-text";

export const TIMED_WAKE_SCHEDULES_KEY = "ai_phone_timed_wake_schedules_v1";

registerKvMigration(TIMED_WAKE_SCHEDULES_KEY);

/** 他自己說了晚點會來的那一句（見 said-wake） */
export type SaidWakeSource = {
    messageId: string;
    quote: string;
    /** 說的時刻 */
    at: number;
    when: SaidWhen;
    /** 0～1，記的時候就決定，重算時間才不會跳來跳去 */
    jitter: number;
};

export type TimedWakeSchedule = {
    id: string;
    sessionId: string;
    characterId: string;
    fireAt: number;
    createdAt: number;
    delayMinutes: number;
    intent: string;
    /** 建立來源：tool=角色自己約的（"你當時想著"視角）/ user=使用者預約（"TA拜託你"視角）/ said=他在聊天裡說了晚點會來 / random=隨機找你抽好的下一次（見 random-visits）。預設按 tool。 */
    source?: "tool" | "user" | "said" | "random";
    said?: SaidWakeSource;
    /** 為哪一筆約定設的（見 plan-wakes）；沒有就是單獨的提醒 */
    plan?: { id: string; date: string; startTime: string; location: string };
    /** 那筆約定後來改過時間或地點 */
    planMoved?: true;
    /** 她說那件事取消了：留著、不送；她說沒取消就恢復 */
    cancelled?: { id: string; at: string };
};
/** 取消的留多久（過了原本的時間之後） */
const KEEP_CANCELLED_MS = 30 * 86_400_000;

export function makeTimedWakeId(sessionId: string): string {
    return `timed_wake_${sessionId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function loadTimedWakeSchedules(): TimedWakeSchedule[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(TIMED_WAKE_SCHEDULES_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(isTimedWakeSchedule);
    } catch {
        return [];
    }
}

function saveTimedWakeSchedules(schedules: TimedWakeSchedule[]): void {
    if (typeof window === "undefined") return;
    kvSet(TIMED_WAKE_SCHEDULES_KEY, JSON.stringify(schedules));
}

/** 每個聊天室一筆，再建就換掉；隨機找你的另外算一筆，兩邊互不換掉。回傳被換掉的，呼叫的人要把它們的雲端預約也撤掉 */
export function saveTimedWakeSchedule(schedule: TimedWakeSchedule): TimedWakeSchedule[] {
    const all = loadTimedWakeSchedules();
    const sameSlot = (item: TimedWakeSchedule) => item.sessionId === schedule.sessionId && (item.source === "random") === (schedule.source === "random");
    const next = all.filter(item => item.cancelled ? item.fireAt > Date.now() - KEEP_CANCELLED_MS : !sameSlot(item));
    next.push(schedule);
    saveTimedWakeSchedules(next);
    return all.filter(item => sameSlot(item) && item.id !== schedule.id);
}

export function updateTimedWakeSchedule(schedule: TimedWakeSchedule): void {
    saveTimedWakeSchedules(loadTimedWakeSchedules().map(item => item.id === schedule.id ? schedule : item));
}

export function clearTimedWakeSchedule(sessionId: string): void {
    saveTimedWakeSchedules(loadTimedWakeSchedules().filter(item => item.sessionId !== sessionId));
}

export function removeTimedWakeSchedule(id: string): void {
    saveTimedWakeSchedules(loadTimedWakeSchedules().filter(item => item.id !== id));
}

function isTimedWakeSchedule(value: unknown): value is TimedWakeSchedule {
    if (!value || typeof value !== "object") return false;
    const item = value as Partial<TimedWakeSchedule>;
    // 看不出是哪一句說的：不知道還算不算數，不送
    if (item.source === "said" && !(item.said && typeof item.said.messageId === "string" && typeof item.said.quote === "string" && Number.isFinite(item.said.at) && Number.isFinite(item.said.jitter) && typeof item.said.when?.kind === "string")) return false;
    return typeof item.id === "string"
        && typeof item.sessionId === "string"
        && typeof item.characterId === "string"
        && typeof item.fireAt === "number"
        && typeof item.createdAt === "number"
        && typeof item.delayMinutes === "number"
        && typeof item.intent === "string";
}
