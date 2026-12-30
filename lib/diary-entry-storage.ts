import { currentDefaultName } from "./old-default-names";
import { clipText } from "./clip-text";
import { bodyFromBlocks, cleanMultilineText, cleanText, DIARY_BODY_MAX, normalizeBlocks, normalizeTags } from "./diary-entry-utils";
import { keepUnreadableSave } from "./keep-unreadable";
import { compareTime } from "./time-order";
import { kvGet, kvKeysWithPrefix, kvRemove, kvSet, kvSetAsync, registerKvMigration } from "./kv-db";
import {
  DEFAULT_DIARY_ENTRY_TIMER_SETTINGS,
  type DiaryEntry,
  type DiaryEntryInput,
  type DiaryEntryPhoto,
  type DiaryEntryTimerSettings,
  type DiaryEntryTrigger,
} from "./diary-entry-types";
import { deleteThemeAsset } from "./theme-storage";

const ENTRIES_KEY = "ai_phone_diary_entries_v1";
const TIMER_KEY = "ai_phone_diary_entry_timer_settings_v1";
export const DIARY_ENTRY_FONT_ASSET_KEY = "ai_phone_diary_entry_font_asset_v1";
export const DIARY_ENTRY_FONT_SCALE_KEY = "ai_phone_diary_entry_font_scale_v1";

registerKvMigration(ENTRIES_KEY);

// 日記不限篇數。最近的放在 ENTRIES_KEY（格式跟以前一樣）；太多時把最舊的一段搬到
// ai_phone_diary_entries_old_0001、0002…，搬過去的平常不再重寫，存一篇不會越來越慢。
const OLD_PREFIX = "ai_phone_diary_entries_old_";
const RECENT_MAX = 500;
const SEGMENT_SIZE = 200;
registerKvMigration(TIMER_KEY);
registerKvMigration(DIARY_ENTRY_FONT_ASSET_KEY);
registerKvMigration(DIARY_ENTRY_FONT_SCALE_KEY);

function generateId(prefix: string): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return `${prefix}_${crypto.randomUUID()}`;
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function formatDateLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getDate()).padStart(2, "0")}`;
}

function normalizeTrigger(value: unknown): DiaryEntryTrigger {
  return value === "timer" ? "timer" : "manual";
}

export function loadDiaryEntryFontAssetId(): string | null {
  const raw = kvGet(DIARY_ENTRY_FONT_ASSET_KEY);
  const id = typeof raw === "string" ? raw.trim() : "";
  return id || null;
}

export function saveDiaryEntryFontAssetId(assetId: string | null): void {
  const id = typeof assetId === "string" ? assetId.trim() : "";
  if (id) {
    kvSet(DIARY_ENTRY_FONT_ASSET_KEY, id);
  } else {
    kvRemove(DIARY_ENTRY_FONT_ASSET_KEY);
  }
}

export function loadDiaryEntryFontScale(): number {
  // 沒存過就是 100%；空值轉成數字會變 0，不能拿去當最小字
  const raw = Number(kvGet(DIARY_ENTRY_FONT_SCALE_KEY)?.trim() || 1);
  if (!Number.isFinite(raw)) return 1;
  return Math.min(1.25, Math.max(0.85, Number(raw.toFixed(2))));
}

export function saveDiaryEntryFontScale(scale: number): void {
  const normalized = Math.min(1.25, Math.max(0.85, Number(scale.toFixed(2))));
  if (Math.abs(normalized - 1) < 0.001) {
    kvRemove(DIARY_ENTRY_FONT_SCALE_KEY);
    return;
  }
  kvSet(DIARY_ENTRY_FONT_SCALE_KEY, String(normalized));
}

/** 日記照片自己的編號開頭；清理時只碰這種編號，不會動到別處在用的圖 */
export const DIARY_PHOTO_ID_PREFIX = "diary_photo_";

function normalizePhoto(value: unknown): DiaryEntryPhoto | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { source, assetId } = value as Record<string, unknown>;
  if (typeof assetId !== "string" || !assetId.startsWith(DIARY_PHOTO_ID_PREFIX)) return undefined;
  return { source: source === "generated" ? "generated" : "upload", assetId };
}

export function normalizeDiaryEntry(raw: unknown): DiaryEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id = cleanText(record.id, 120);
  const characterId = cleanText(record.characterId ?? record.character_id, 120);
  if (!id || !characterId) return null;

  const createdAt = typeof record.createdAt === "string"
    ? record.createdAt
    : typeof record.created_at === "string"
      ? record.created_at
      : new Date().toISOString();
  const body = cleanMultilineText(record.body ?? record.content ?? record.text, DIARY_BODY_MAX);
  const blocks = normalizeBlocks(record.blocks, body);
  const title = currentDefaultName(cleanText(record.title, 80)) || clipText(body, 20) || "未命名日記";
  const photo = normalizePhoto(record.photo);

  return {
    id,
    characterId,
    characterName: cleanText(record.characterName ?? record.character_name, 80) || "角色",
    title,
    dateLabel: cleanText(record.dateLabel ?? record.date_label, 40) || formatDateLabel(createdAt),
    mood: cleanText(record.mood, 60),
    weather: cleanText(record.weather, 60),
    tags: normalizeTags(record.tags ?? record.labels),
    body: body || bodyFromBlocks(blocks),
    blocks,
    trigger: normalizeTrigger(record.trigger),
    createdAt,
    updatedAt: typeof record.updatedAt === "string"
      ? record.updatedAt
      : typeof record.updated_at === "string"
        ? record.updated_at
        : createdAt,
    ...(photo ? { photo } : {}),
    ...(record.cut === true ? { cut: true } : {}),
  };
}

const newestFirst = (a: DiaryEntry, b: DiaryEntry) => compareTime(b.createdAt, a.createdAt);
/** 每一段照原文記一次解析結果：內容沒變就不重讀 */
const parsedSegments = new Map<string, { raw: string; entries: DiaryEntry[]; /** 讀不懂的那幾筆 */ extra: unknown[]; broken: boolean }>();
function readSegment(key: string): DiaryEntry[] {
  const raw = kvGet(key);
  if (!raw) { parsedSegments.delete(key); return []; }
  const known = parsedSegments.get(key);
  if (known?.raw === raw) return known.entries;
  let entries: DiaryEntry[] = [], extra: unknown[] = [], broken = false;
  try {
    const parsed: unknown = JSON.parse(raw);
    // 同一段裡同一個編號只算一篇
    if (Array.isArray(parsed)) {
      const read = parsed.map(normalizeDiaryEntry);
      entries = [...new Map(read.filter((entry): entry is DiaryEntry => Boolean(entry)).map(entry => [entry.id, entry] as const)).values()].sort(newestFirst);
      extra = parsed.filter((_, i) => !read[i]);
    } else broken = true;
  } catch { broken = true; /* 這一段讀不出來：其他段照樣看得到，存的時候也不去動它 */ }
  parsedSegments.set(key, { raw, entries, extra, broken });
  return entries;
}
/** 這一段裡讀不懂的那幾筆：存的時候原樣接回去 */
const extraRows = (key: string): unknown[] => { readSegment(key); return parsedSegments.get(key)?.extra ?? []; };
const oldSegmentKeys = () => kvKeysWithPrefix(OLD_PREFIX).sort();

export function loadDiaryEntries(): DiaryEntry[] {
  if (typeof window === "undefined") return [];
  const recent = readSegment(ENTRIES_KEY);
  const segments = oldSegmentKeys();
  if (!segments.length) return [...recent];
  // 搬到一半被關掉時同一篇會兩邊都有：以最近那份為準
  const seen = new Set(recent.map(entry => entry.id));
  const all = [...recent];
  for (const key of segments) for (const entry of readSegment(key)) if (!seen.has(entry.id)) { seen.add(entry.id); all.push(entry); }
  return all.sort(newestFirst);
}

/** 最近那一段整份讀不出來：先把原文另外留一份，再存新的 */
function keepBrokenRecent(): void {
  readSegment(ENTRIES_KEY);
  if (parsedSegments.get(ENTRIES_KEY)?.broken) keepUnreadableSave(ENTRIES_KEY);
}

/** 存整份清單：清單裡沒有的就是刪掉了。只重寫內容有變的那幾段 */
export function saveDiaryEntries(entries: DiaryEntry[]): void {
  if (typeof window === "undefined") return;
  keepBrokenRecent();
  const { normalized, old, recent } = planDiarySave(entries);
  const before = photoIds(loadDiaryEntries());
  for (const [part, raw] of old) if (raw === null) kvRemove(`${OLD_PREFIX}${part}`); else kvSet(`${OLD_PREFIX}${part}`, raw);
  kvSet(ENTRIES_KEY, recent);
  // 換掉照片、刪日記：沒有任何一篇再用的照片一起刪
  const kept = photoIds(normalized);
  for (const id of before) if (!kept.has(id)) void deleteThemeAsset(id).catch(() => undefined);
}

export const isDiaryEntriesKey = (key: string): boolean => key === ENTRIES_KEY || key.startsWith(OLD_PREFIX);

/**
 * 匯入備份裡的日記（可能只有其中一段）：照日記 id 合進手機上的，同一篇只留一份，手機上多的留著。
 * 等真的寫完才回來。回傳新增、覆蓋幾篇；內容讀不出來回 null，什麼都不動。
 */
export async function mergeImportedDiaries(raw: string, overwrite: boolean): Promise<{ added: number; replaced: number } | null> {
  let incoming: DiaryEntry[];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    incoming = parsed.map(normalizeDiaryEntry).filter((entry): entry is DiaryEntry => Boolean(entry));
    if (parsed.length > 0 && incoming.length === 0) return null;
  } catch { return null; }
  keepBrokenRecent();
  const before = new Map(loadDiaryEntries().map(entry => [entry.id, entry]));
  const all = new Map(before);
  let added = 0, replaced = 0;
  for (const entry of incoming) {
    // 空白的不拿來蓋掉有字的，也不多加一篇空的（有照片的留著）
    if (!entry.body && entry.blocks.length === 0 && (all.has(entry.id) || !entry.photo)) continue;
    if (!all.has(entry.id)) added += 1;
    else if (overwrite) replaced += 1;
    else continue;
    all.set(entry.id, entry);
  }
  if (added + replaced > 0) {
    const { old, recentList } = planDiarySave([...all.values()]);
    for (const [part, text] of old) if (text === null) kvRemove(`${OLD_PREFIX}${part}`); else await kvSetAsync(`${OLD_PREFIX}${part}`, text);
    // 寫舊的那幾段時她可能又寫了、換了照片、刪了：照現在的合進來
    const now = readSegment(ENTRIES_KEY), alive = new Set(loadDiaryEntries().map(entry => entry.id));
    const changed = now.filter(entry => JSON.stringify(entry) !== JSON.stringify(before.get(entry.id)));
    const gone = new Set([...before.keys()].filter(id => !alive.has(id)));
    const latest = new Map([...recentList, ...changed].filter(entry => !gone.has(entry.id)).map(entry => [entry.id, entry]));
    await kvSetAsync(ENTRIES_KEY, JSON.stringify([...[...latest.values()].sort(newestFirst), ...extraRows(ENTRIES_KEY)]));
    if (gone.size) saveDiaryEntries(loadDiaryEntries().filter(entry => !gone.has(entry.id)));
  }
  return { added, replaced };
}

/** 每一段要寫成什麼。old：舊的那幾段（null＝整段拿掉，內容沒變的不列） */
function planDiarySave(entries: DiaryEntry[]): { normalized: DiaryEntry[]; old: Array<[string, string | null]>; recent: string; recentList: DiaryEntry[] } {
  const normalized = [...new Map(entries
    .map(normalizeDiaryEntry)
    .filter((entry): entry is DiaryEntry => Boolean(entry))
    .map(entry => [entry.id, entry] as const)).values()].sort(newestFirst);
  const left = new Map(normalized.map(entry => [entry.id, entry]));
  const recentIds = new Set(readSegment(ENTRIES_KEY).map(entry => entry.id));
  const segments = oldSegmentKeys();
  const writes: Array<[string, DiaryEntry[]]> = [];
  for (const key of segments) {
    if (readSegment(key).length === 0 && parsedSegments.get(key)?.broken) continue;
    const kept = readSegment(key).flatMap(entry => { const now = recentIds.has(entry.id) ? undefined : left.get(entry.id); if (now) left.delete(entry.id); return now ? [now] : []; });
    writes.push([key.slice(OLD_PREFIX.length), kept]);
  }
  const recent = [...left.values()].sort(newestFirst);
  let last = Number(segments.at(-1)?.slice(OLD_PREFIX.length) ?? 0);
  while (recent.length > RECENT_MAX) writes.push([String(last += 1).padStart(4, "0"), recent.splice(-SEGMENT_SIZE)]);
  // 先寫舊的那幾段再寫最近的：中途被關掉只會重複，不會少
  const out: Array<[string, string | null]> = [];
  for (const [part, list] of writes) {
    const rows = [...list, ...extraRows(`${OLD_PREFIX}${part}`)], raw = rows.length ? JSON.stringify(rows) : null;
    if (kvGet(`${OLD_PREFIX}${part}`) !== raw) out.push([part, raw]);
  }
  return { normalized, old: out, recent: JSON.stringify([...recent, ...extraRows(ENTRIES_KEY)]), recentList: recent };
}

function photoIds(entries: DiaryEntry[]): Set<string> {
  return new Set(entries.flatMap(entry => entry.photo ? [entry.photo.assetId] : []));
}

/** 換這一篇的照片；null 是換回角色頭像。日記已經不在了回傳 false */
export function setDiaryEntryPhoto(id: string, photo: DiaryEntryPhoto | null): boolean {
  const entries = loadDiaryEntries();
  if (!entries.some(entry => entry.id === id)) return false;
  saveDiaryEntries(entries.map(entry => entry.id === id ? { ...entry, photo: photo ?? undefined } : entry));
  return true;
}

export function createDiaryEntry(input: DiaryEntryInput): DiaryEntry {
  const now = new Date().toISOString();
  const body = cleanMultilineText(input.body, DIARY_BODY_MAX);
  const entry: DiaryEntry = {
    id: generateId("diary_entry"),
    characterId: cleanText(input.characterId, 120),
    characterName: cleanText(input.characterName, 80) || "角色",
    title: cleanText(input.title, 80) || clipText(body, 20) || "未命名日記",
    dateLabel: cleanText(input.dateLabel, 40) || formatDateLabel(now),
    mood: cleanText(input.mood, 60),
    weather: cleanText(input.weather, 60),
    tags: normalizeTags(input.tags),
    body,
    blocks: normalizeBlocks(input.blocks, body),
    trigger: input.trigger ?? "manual",
    createdAt: now,
    updatedAt: now,
    ...(input.cut ? { cut: true } : {}),
  };
  saveDiaryEntries([entry, ...loadDiaryEntries()]);
  return entry;
}

export function deleteDiaryEntry(id: string): void {
  if (!id) return;
  saveDiaryEntries(loadDiaryEntries().filter(entry => entry.id !== id));
}

export function loadDiaryEntryTimerSettings(): DiaryEntryTimerSettings {
  if (typeof window === "undefined") return DEFAULT_DIARY_ENTRY_TIMER_SETTINGS;
  try {
    const raw = kvGet(TIMER_KEY);
    if (!raw) return DEFAULT_DIARY_ENTRY_TIMER_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<DiaryEntryTimerSettings>;
    const lastRunAtByCharacter = parsed.lastRunAtByCharacter && typeof parsed.lastRunAtByCharacter === "object"
      ? Object.fromEntries(Object.entries(parsed.lastRunAtByCharacter).map(([key, value]) => [key, String(value)]))
      : {};
    return {
      // 只有真的開著才算；「"false"」這種字不能當成開
      enabled: parsed.enabled === true,
      intervalHours: Math.max(1, Math.min(720, Number(parsed.intervalHours) || 24)),
      characterIds: Array.isArray(parsed.characterIds) ? parsed.characterIds.map(String).filter(Boolean) : [],
      ...(Array.isArray(parsed.skipIds) && parsed.skipIds.length ? { skipIds: parsed.skipIds.map(String).filter(Boolean) } : {}),
      lastRunAtByCharacter,
    };
  } catch {
    return DEFAULT_DIARY_ENTRY_TIMER_SETTINGS;
  }
}

export function saveDiaryEntryTimerSettings(settings: DiaryEntryTimerSettings): void {
  if (typeof window === "undefined") return;
  kvSet(TIMER_KEY, JSON.stringify({
    enabled: Boolean(settings.enabled),
    intervalHours: Math.max(1, Math.min(720, Number(settings.intervalHours) || 24)),
    characterIds: settings.characterIds,
    ...(settings.skipIds?.length ? { skipIds: settings.skipIds } : {}),
    lastRunAtByCharacter: settings.lastRunAtByCharacter,
  }));
}
