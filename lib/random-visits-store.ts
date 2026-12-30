// lib/random-visits-store.ts — 「隨機找你」的設定、抽好的時間、來過幾次。抽時間在 random-visits；下一次放在 timed-wake-storage，走稍後主動聯絡同一條路。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const RANDOM_VISITS_KEY = "float_random_visits_v1";
registerKvMigration(RANDOM_VISITS_KEY);
export const VISIT_CAP_MAX = 3;
const KEEP_USED = 200;

/** from、to：她這邊的時間；to 比 from 早就是跨過半夜 */
export type VisitPrefs = { on: boolean; from: string; to: string; cap: number };
export const VISIT_DEFAULTS: VisitPrefs = { on: false, from: "10:00", to: "23:00", cap: 1 };
/** set：已經放進排程；armed：雲端也掛好了，App 關著時會替他送 */
export type Visit = { id: string; at: number; set?: true; armed?: true };
export type VisitDay = { day: string; visits: Visit[] };
export type VisitUse = { id: string; characterId: string; day: string; at: number };
type Store = { people?: Record<string, Partial<VisitPrefs>>; days?: Record<string, VisitDay[]>; used?: VisitUse[] };

function read(): Store {
  try {
    const saved: unknown = JSON.parse(kvGet(RANDOM_VISITS_KEY) ?? "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Store : {};
  } catch { return {}; }
}
const write = (change: Partial<Store>): void => kvSet(RANDOM_VISITS_KEY, JSON.stringify({ ...read(), ...change }));
const table = <T>(value: Record<string, T> | undefined): Record<string, T> => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const isClock = (value: unknown): value is string => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** 沒設過就是關 */
export function visitPrefs(characterId: string): VisitPrefs {
  const own = table(read().people)[characterId] ?? {}, cap = own.cap;
  const from = isClock(own.from) ? own.from : VISIT_DEFAULTS.from, to = isClock(own.to) ? own.to : VISIT_DEFAULTS.to;
  return {
    on: own.on === true,
    ...(from === to ? { from: VISIT_DEFAULTS.from, to: VISIT_DEFAULTS.to } : { from, to }),
    cap: Number.isInteger(cap) && cap! >= 1 && cap! <= VISIT_CAP_MAX ? cap! : VISIT_DEFAULTS.cap,
  };
}
export const isRandomVisitOn = (characterId: string): boolean => visitPrefs(characterId).on;
export const randomVisitIds = (): string[] => Object.keys(table(read().people)).filter(isRandomVisitOn);
export function saveVisitPrefs(characterId: string, change: Partial<VisitPrefs>): void {
  const people = table(read().people);
  write({ people: { ...people, [characterId]: { ...visitPrefs(characterId), ...change } } });
}

export function visitDays(characterId: string): VisitDay[] {
  const days = table(read().days)[characterId];
  if (!Array.isArray(days)) return [];
  return days.filter(item => item && typeof item.day === "string" && Array.isArray(item.visits))
    .map(item => ({ day: item.day, visits: item.visits.filter(visit => visit && typeof visit.id === "string" && Number.isFinite(visit.at)) }));
}
export function saveVisitDays(characterId: string, days: VisitDay[]): void {
  const { [characterId]: _old, ...rest } = table(read().days);
  write({ days: days.length ? { ...rest, [characterId]: days } : rest });
}
/** 雲端收下這一筆了 */
export function markVisitArmed(characterId: string, id: string, at: number): void {
  const days = visitDays(characterId);
  if (!days.some(item => item.visits.some(visit => visit.id === id && visit.at === at && !visit.armed))) return;
  saveVisitDays(characterId, days.map(item => ({ ...item, visits: item.visits.map(visit => visit.id === id && visit.at === at ? { ...visit, armed: true as const } : visit) })));
}

// 兩個分頁各有自己的一份存檔：來過的另外記在兩邊都看得到的地方，另一邊才不會再送一次
const SHARED_KEY = "float_random_visits_used_v1";
const uses = (value: unknown): VisitUse[] => Array.isArray(value) ? value.filter(item => item && typeof item.id === "string" && typeof item.characterId === "string" && typeof item.day === "string" && Number.isFinite(item.at)) : [];
function sharedUses(): VisitUse[] {
  try { return uses(JSON.parse(window.localStorage.getItem(SHARED_KEY) ?? "[]")); } catch { return []; }
}
export function visitUses(): VisitUse[] {
  const own = uses(read().used);
  return [...own, ...sharedUses().filter(item => !own.some(mine => mine.id === item.id))].sort((a, b) => a.at - b.at);
}
/** 送出前就記：失敗也算來過，不會重送 */
export function markVisitUsed(use: VisitUse): void {
  const all = visitUses();
  if (all.some(item => item.id === use.id)) return;
  const list = [...all, use].slice(-KEEP_USED);
  write({ used: list });
  try { window.localStorage.setItem(SHARED_KEY, JSON.stringify(list)); } catch { /* 存不了就只靠自己這份 */ }
}
export const isVisitUsed = (id: string): boolean => visitUses().some(item => item.id === id);
export const visitsUsedOn = (characterId: string, day: string): number => visitUses().filter(item => item.characterId === characterId && item.day === day).length;
