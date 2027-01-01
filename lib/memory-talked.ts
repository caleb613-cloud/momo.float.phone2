// lib/memory-talked.ts — 這件事是哪幾天聊到的（訊息的時間，不是整理的時間，也不是事情發生的日期）。
// 給他看「第一次聊到、最近一次聊到」，才不會每次都像第一次提。只記日子，不影響想起哪些、怎麼排。
import type { MemoryEntry } from "./memory-types";
import { zonedDateKey } from "./memory-time-anchor";

/** first、last：第一次和最近一次聊到的時間（ISO）；days：不同的日子有幾天 */
export type Talked = { first: string; last: string; days: number };

/** 不同日子聊過這麼多天，算常聊到 */
export const OFTEN_DAYS = 4;

const valid = (iso: unknown): iso is string => typeof iso === "string" && Number.isFinite(Date.parse(iso));
const order = (times: readonly string[]) => times.filter(valid).sort((a, b) => Date.parse(a) - Date.parse(b));

/** 現在知道的：有記就用記的；以前存的用存下和又被提到的時間湊；她手動加的、搬來的說不準，回 null */
export function talkedOf(entry: Pick<MemoryEntry, "metadata" | "createdAt">, timeZone: string): Talked | null {
    const saved = entry.metadata?.talked as Partial<Talked> | undefined;
    if (saved && valid(saved.first) && valid(saved.last)) return { first: saved.first, last: saved.last, days: Math.max(1, Math.floor(Number(saved.days)) || 1) };
    const origin = entry.metadata?.origin;
    if (origin && origin !== "user_edited") return null;
    const [first, last] = order([entry.createdAt, String(entry.metadata?.confirmedAt ?? "")]);
    if (!first) return null;
    const end = last ?? first;
    return { first, last: end, days: zonedDateKey(first, timeZone) === zonedDateKey(end, timeZone) ? 1 : 2 };
}

/** 這幾則訊息又聊到它：同一天只算一次；補整理以前的聊天時，中間的日子說不準有沒有算過，不多算 */
export function withTalk(entry: MemoryEntry, times: readonly string[], timeZone: string): MemoryEntry {
    const said = order(times);
    if (said.length === 0) return entry;
    const day = (iso: string) => zonedDateKey(iso, timeZone);
    const had = talkedOf(entry, timeZone), days = [...new Set(said.map(day))];
    const talked: Talked = had
        ? {
            first: Date.parse(said[0]) < Date.parse(had.first) ? said[0] : had.first,
            last: Date.parse(said[said.length - 1]) > Date.parse(had.last) ? said[said.length - 1] : had.last,
            days: had.days + days.filter(key => key < day(had.first) || key > day(had.last)).length,
        }
        : { first: said[0], last: said[said.length - 1], days: days.length };
    return { ...entry, metadata: { ...(entry.metadata ?? {}), talked } };
}

/** 接在那條記憶後面的一小段；只聊過一天的不寫。常聊到就寫常聊到，不寫幾次 */
export function talkedNote(entry: MemoryEntry, timeZone: string, label: (iso: string) => string): string {
    const talked = talkedOf(entry, timeZone);
    if (!talked || talked.days < 2 || zonedDateKey(talked.first, timeZone) === zonedDateKey(talked.last, timeZone)) return "";
    return `〔跟對方聊到這件事：第一次 ${label(talked.first)}，最近一次 ${label(talked.last)}${talked.days >= OFTEN_DAYS ? "，常聊到" : ""}〕`;
}
