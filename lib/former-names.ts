// lib/former-names.ts — 改過名字的角色和使用者：記下以前叫什麼。
// 記憶是照當時的名字寫的，改名後「寫到名字的就是那個人」會讓舊名字變成另一個人；想起的那幾條剛好有舊名字時，後面註明是同一個人。
// 存著的記憶不改；沒改過名的，送出去的字跟以前一樣。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const FORMER_NAMES_KEY = "float_former_names_v1";
registerKvMigration(FORMER_NAMES_KEY);
const KEEP = 8;

type Kind = "characters" | "users";
type Named = { id: string; name?: string };
type Store = Record<Kind, Record<string, string[]>>;

function readAll(): Store {
  const rows = (value: unknown): Record<string, string[]> => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).flatMap(([id, names]) => Array.isArray(names) ? [[id, names.filter((name): name is string => typeof name === "string")]] : [])) : {};
  try {
    const saved = JSON.parse(kvGet(FORMER_NAMES_KEY) ?? "{}") as Partial<Store> | null;
    return { characters: rows(saved?.characters), users: rows(saved?.users) };
  } catch { return { characters: {}, users: {} }; }
}

const clean = (name: unknown): string => typeof name === "string" ? name.trim() : "";

/** 存名單前後各給一次：同一個編號名字變了就記下舊的。打字打到一半的（別的名字的一截）不留 */
export function noteRenames(kind: Kind, before: readonly Named[], after: readonly Named[]): void {
  // 記不下來不能連累存名單
  try { keepRenames(kind, before, after); } catch { /* 下次改名再記 */ }
}
function keepRenames(kind: Kind, before: readonly Named[], after: readonly Named[]): void {
  const old = new Map(before.map(item => [item.id, clean(item.name)]));
  const renamed = after.flatMap(item => {
    const was = old.get(item.id);
    return was && was.length >= 2 && was !== clean(item.name) ? [[item.id, was] as const] : [];
  });
  if (!renamed.length) return;
  const all = readAll(), alive = new Set(after.map(item => item.id));
  const next = Object.fromEntries(Object.entries(all[kind]).filter(([id]) => alive.has(id)));
  for (const [id, was] of renamed) {
    const names = next[id] ?? [];
    if (!names.some(name => name.includes(was))) next[id] = [...names.filter(name => !was.includes(name)), was].slice(-KEEP);
  }
  if (JSON.stringify(next) !== JSON.stringify(all[kind])) kvSet(FORMER_NAMES_KEY, JSON.stringify({ ...all, [kind]: next }));
}

export const formerNamesOf = (kind: Kind, id: string): string[] => readAll()[kind][id] ?? [];

/** 三個字的名字常只叫後兩個字 */
const forms = (name: string): string[] => /^[\u4e00-\u9fff]{3}$/.test(name) ? [name, name.slice(1)] : [name];
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (text: string, name: string) => /^[A-Za-z0-9]/.test(name) || /[A-Za-z0-9]$/.test(name)
  ? new RegExp(`(?<![A-Za-z0-9])${escapeRe(name)}(?![A-Za-z0-9])`).test(text) : text.includes(name);

/** 這幾條記憶裡出現的舊名字，各是現在的誰；現在還有人叫這個名字的不說，分不出是誰 */
export function formerNamesIn(text: string, characters: readonly Named[], user: Named | null): Array<{ was: string; now: string }> {
  if (!kvGet(FORMER_NAMES_KEY)) return [];
  const all = readAll();
  const people = [...(user ? [{ ...user, names: all.users[user.id] ?? [] }] : []), ...characters.map(item => ({ ...item, names: all.characters[item.id] ?? [] }))];
  const current = people.map(item => clean(item.name)).filter(Boolean);
  const found = people.flatMap(item => {
    const now = clean(item.name);
    return now ? item.names.flatMap(name => {
      const was = forms(name).find(form => mentions(text, form) && !current.some(other => other.includes(form)));
      return was ? [{ was, now }] : [];
    }) : [];
  });
  // 兩個人以前用過同一個名字：一樣分不出來
  return found.filter((item, i) => !found.some((other, j) => j !== i && other.was === item.was && (other.now !== item.now || j < i)));
}
