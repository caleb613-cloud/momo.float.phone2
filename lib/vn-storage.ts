import Dexie from "dexie";
import { DurableTable, readWithReopen, waitForWrites } from "./durable-table";
import { formatChatTimestamp } from "./llm-prompt-assembler";
import { findVnChapter, nextVnChapterIndex, withoutVnChapters } from "./vn-chapter";
import { markVnDeleted, readVnDeleted, VN_DELETED_KEY, type VnDeleted } from "./vn-deleted";
import type { VnSession, VnMessage, VnChapterMeta, VnLayoutPrefs, VnBeat, VnFrameAudio } from "./vn-types";
export type { VnSession, VnMessage, VnChapterMeta, VnLayoutPrefs, VnBeat };

class VnDatabase extends Dexie {
  sessions!: Dexie.Table<VnSession, string>;
  messages!: Dexie.Table<VnMessage, string>;
  config!: Dexie.Table<{ key: string; value: string }, string>;

  constructor() {
    super("AiPhoneVnDB");
    this.version(1).stores({
      sessions: "id, characterId, updatedAt",
      messages: "id, sessionId, chapterIndex, createdAt",
    });
    this.version(2).stores({
      sessions: "id, characterId, updatedAt",
      messages: "id, sessionId, chapterIndex, createdAt",
      config: "key",
    });
  }
}

const vnDb = new VnDatabase();
const sessionWrites = new DurableTable<VnSession>(vnDb, vnDb.sessions, item => item.id);
const messageWrites = new DurableTable<VnMessage>(vnDb, vnDb.messages, item => item.id);
const configWrites = new DurableTable<{ key: string; value: string }>(vnDb, vnDb.config, item => item.key);

let _hydrated = false;
let _sessionsCache: VnSession[] = [];
let _messagesCache: VnMessage[] = [];

// ── 刪掉的不再出現 ──

const _listeners = new Set<() => void>();
let _version = 0;
function emitVnChange(): void {
  _version += 1;
  // 畫面畫到一半也可能走到這裡，等這一輪畫完再通知
  queueMicrotask(() => { for (const listener of [..._listeners]) listener(); });
}

/** 刪除（這裡或別的分頁）之後重畫 */
export function subscribeVnStorage(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === VN_DELETED_KEY) dropDeleted(); };
  _listeners.add(listener);
  if (typeof window !== "undefined") window.addEventListener?.("storage", onStorage);
  return () => {
    _listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener?.("storage", onStorage);
  };
}
export const getVnStorageVersion = (): number => _version;

const isGone = (gone: VnDeleted, sessionId: string, chapterIndex: number): boolean =>
  gone.sessions.includes(sessionId) || gone.chapters.some((chapter) => chapter.sessionId === sessionId && chapter.index === chapterIndex);

/** 這一章（或整篇）已經刪掉了：晚到的內容不要存 */
export function isVnChapterGone(sessionId: string, chapterIndex: number): boolean {
  return isGone(dropDeleted(), sessionId, chapterIndex);
}

const lastMessageOf = (sessionId: string): Pick<VnSession, "lastMessageId" | "lastMessagePreview"> => {
  const last = _messagesCache.filter((m) => m.sessionId === sessionId).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
  return { lastMessageId: last?.id, lastMessagePreview: last && previewOf(last) };
};
const previewOf = (message: VnMessage): string => message.rawContent.replace(/\s+/g, " ").trim().slice(0, 64);

let _dropped: VnDeleted | null = null;
/**
 * 每次讀寫前先把刪掉的拿掉：別的分頁剛刪的，這裡手上的舊資料不會再存回去。
 * clean＝連存著的一起清，只有刪除的這一頁和重新打開時做；別的分頁手上可能是舊的，存回去會蓋掉人家新寫的。
 */
function dropDeleted(clean = false): VnDeleted {
  const gone = readVnDeleted();
  if (gone === _dropped && !clean) return gone;
  _dropped = gone;
  if (!gone.sessions.length && !gone.chapters.length) return gone;
  const sessionIds = new Set(gone.sessions);
  const chapterIds = new Set(gone.chapters.map((chapter) => chapter.id));
  const before = _messagesCache;
  const messages = before.filter((m) => !isGone(gone, m.sessionId, m.chapterIndex));
  const lost = messages.length < before.length ? before.filter((m) => isGone(gone, m.sessionId, m.chapterIndex)).map((m) => m.id) : [];
  if (lost.length) _messagesCache = messages;
  const sessions: VnSession[] = [];
  const lostSessions: string[] = [];
  const changed: VnSession[] = [];
  for (const session of _sessionsCache) {
    if (sessionIds.has(session.id)) { lostSessions.push(session.id); continue; }
    const next = withoutVnChapters(session, chapterIds, before.filter((m) => m.sessionId === session.id));
    const item = next === session ? session : { ...next, ...lastMessageOf(session.id) };
    if (item !== session) changed.push(item);
    sessions.push(item);
  }
  if (!lost.length && !lostSessions.length && !changed.length) return gone;
  _sessionsCache = sessions;
  // 還欠著沒存進去的舊內容一定要換掉，不然補寫時又冒出來
  sessionWrites.change(changed.filter((item) => clean || sessionWrites.isPending(item.id)), lostSessions.filter((id) => clean || sessionWrites.isPending(id))).catch(() => undefined);
  messageWrites.deleteMany(lost.filter((id) => clean || messageWrites.isPending(id))).catch(() => undefined);
  emitVnChange();
  return gone;
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function parseTime(value: string | undefined): number {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function getVnSessionActivityTime(session: VnSession): number {
  const lastMessageTime = _messagesCache
    .filter((message) => message.sessionId === session.id)
    .reduce((latest, message) => Math.max(latest, parseTime(message.createdAt)), 0);
  return Math.max(lastMessageTime, parseTime(session.updatedAt));
}

function isPreferredVnSession(candidate: VnSession, current: VnSession): boolean {
  const candidateTime = getVnSessionActivityTime(candidate);
  const currentTime = getVnSessionActivityTime(current);
  if (candidateTime !== currentTime) return candidateTime > currentTime;
  const candidateUpdated = parseTime(candidate.updatedAt);
  const currentUpdated = parseTime(current.updatedAt);
  if (candidateUpdated !== currentUpdated) return candidateUpdated > currentUpdated;
  return candidate.id.localeCompare(current.id) > 0;
}

function normalizeVnSessions(sessions: VnSession[]): { items: VnSession[]; changed: boolean } {
  const normalized: VnSession[] = [];
  const indexByCharacter = new Map<string, number>();
  let changed = false;

  for (const session of sessions) {
    const id = session.id?.trim();
    const characterId = session.characterId?.trim();
    if (!id || !characterId) {
      changed = true;
      continue;
    }
    const item = id === session.id && characterId === session.characterId
      ? session
      : { ...session, id, characterId };
    const existingIndex = indexByCharacter.get(characterId);
    if (existingIndex === undefined) {
      indexByCharacter.set(characterId, normalized.length);
      normalized.push(item);
      if (item !== session) changed = true;
      continue;
    }

    changed = true;
    if (isPreferredVnSession(item, normalized[existingIndex])) {
      normalized[existingIndex] = item;
    }
  }

  return { items: normalized, changed };
}

function persistVnSessionsSnapshot(sessions: VnSession[]): void {
  sessionWrites.replaceAll(sessions).catch(() => undefined);
}

export function isVnHydrated(): boolean {
  return _hydrated;
}

export async function hydrateVnStorage(): Promise<void> {
  if (_hydrated || typeof window === "undefined") return;
  // 讀不出來就保持「還沒讀好」，不當成沒有漫卷（理由同 story-storage）
  let sessions: VnSession[];
  let messages: VnMessage[];
  try {
    [sessions, messages] = await readWithReopen(vnDb, () => Promise.all([
      vnDb.sessions.toArray(),
      vnDb.messages.toArray(),
    ]));
  } catch (error) {
    console.warn("[VnStorage] hydration failed, will retry on next call:", error);
    return;
  }
  if (_hydrated) return;
  _messagesCache = messages;
  // 上次刪到一半就關掉：接著刪完
  _sessionsCache = sessions;
  dropDeleted(true);
  const normalized = normalizeVnSessions(_sessionsCache);
  _sessionsCache = normalized.items;
  if (normalized.changed) persistVnSessionsSnapshot(normalized.items);
  _hydrated = true;
}

export function loadVnSessions(): VnSession[] {
  dropDeleted();
  const normalized = normalizeVnSessions(_sessionsCache);
  if (normalized.changed) _sessionsCache = normalized.items;
  return [..._sessionsCache].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function createOrGetVnSession(characterId: string): VnSession {
  dropDeleted();
  const normalized = normalizeVnSessions(_sessionsCache);
  if (normalized.changed) {
    _sessionsCache = normalized.items;
    persistVnSessionsSnapshot(normalized.items);
  }
  const existing = _sessionsCache.find((s) => s.characterId === characterId);
  if (existing) return existing;

  const session: VnSession = {
    id: generateId("vn_sess"),
    characterId,
    updatedAt: new Date().toISOString(),
    chapters: [],
    activeChapterIndex: -1,
  };
  _sessionsCache.unshift(session);
  sessionWrites.put(session).catch(() => undefined);
  return session;
}

export function loadVnMessages(sessionId: string): VnMessage[] {
  dropDeleted();
  return _messagesCache
    .filter((m) => m.sessionId === sessionId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function loadVnMessagesForChapter(sessionId: string, chapterIndex: number): VnMessage[] {
  dropDeleted();
  return _messagesCache
    .filter((m) => m.sessionId === sessionId && m.chapterIndex === chapterIndex)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function pushVnMessage(
  input: Omit<VnMessage, "id" | "createdAt">
): VnMessage {
  const message: VnMessage = {
    ...input,
    id: generateId("vn_msg"),
    createdAt: new Date().toISOString(),
  };
  if (isVnChapterGone(message.sessionId, message.chapterIndex)) return message;
  _messagesCache.push(message);
  messageWrites.put(message).catch(() => undefined);

  const preview = previewOf(message);
  updateVnSession(message.sessionId, {
    lastMessageId: message.id,
    lastMessagePreview: preview,
    updatedAt: message.createdAt,
  });

  return message;
}

export function deleteVnMessage(messageId: string): void {
  _messagesCache = _messagesCache.filter((m) => m.id !== messageId);
  messageWrites.deleteMany([messageId]).catch(() => undefined);
}

/** 「刪除以下」會刪掉的訊息：照畫面的先後，這則和它後面的（後面章節的也算）；這個會話沒有這則就是空的 */
export function loadVnMessagesFrom(sessionId: string, messageId: string): VnMessage[] {
  const all = loadVnMessages(sessionId);
  const start = all.findIndex((m) => m.id === messageId);
  return start < 0 ? [] : all.slice(start);
}

/** 重寫失敗時把剛拿掉的訊息原樣放回 */
export function restoreVnMessages(messages: VnMessage[]): void {
  const gone = dropDeleted();
  const missing = messages.filter((message, i) => !isGone(gone, message.sessionId, message.chapterIndex) && !_messagesCache.some((m) => m.id === message.id) && messages.findIndex((m) => m.id === message.id) === i);
  _messagesCache.push(...missing);
  messageWrites.putMany(missing).catch(() => undefined);
}

export function deleteVnMessagesFrom(sessionId: string, messageId: string): void {
  const idsToDelete = loadVnMessagesFrom(sessionId, messageId).map((m) => m.id);
  if (idsToDelete.length === 0) return;
  _messagesCache = _messagesCache.filter((m) => !idsToDelete.includes(m.id));
  messageWrites.deleteMany(idsToDelete).catch(() => undefined);
}

export function editVnMessage(messageId: string, newRawContent: string): void {
  dropDeleted();
  const idx = _messagesCache.findIndex((m) => m.id === messageId);
  if (idx === -1) return;
  _messagesCache[idx] = {
    ..._messagesCache[idx],
    rawContent: newRawContent,
  };
  messageWrites.put(_messagesCache[idx]).catch(() => undefined);
}

export function updateVnMessageFrameAudio(
  messageId: string,
  frameIndex: number,
  audio: VnFrameAudio,
): VnMessage | null {
  dropDeleted();
  const idx = _messagesCache.findIndex((m) => m.id === messageId);
  if (idx === -1) return null;
  const frameAudio = {
    ..._messagesCache[idx].frameAudio,
    [frameIndex]: audio,
  };
  _messagesCache[idx] = {
    ..._messagesCache[idx],
    frameAudio,
  };
  messageWrites.put(_messagesCache[idx]).catch(() => undefined);
  return _messagesCache[idx];
}

function updateVnSession(sessionId: string, updates: Partial<VnSession>): VnSession | null {
  dropDeleted();
  const idx = _sessionsCache.findIndex((s) => s.id === sessionId);
  if (idx === -1) return null;
  const next: VnSession = {
    ..._sessionsCache[idx],
    ...updates,
    updatedAt: updates.updatedAt || new Date().toISOString(),
  };
  _sessionsCache[idx] = next;
  sessionWrites.put(next).catch(() => undefined);
  return next;
}

export function saveVnLayoutPrefs(sessionId: string, prefs: VnLayoutPrefs): void {
  updateVnSession(sessionId, { layoutPrefs: prefs });
}

function updateVnChapter(sessionId: string, chapterIndex: number, update: (chapter: VnChapterMeta) => Partial<VnChapterMeta> | null): void {
  dropDeleted();
  const session = _sessionsCache.find((s) => s.id === sessionId);
  const chapter = session && findVnChapter(session, chapterIndex);
  const updates = chapter && update(chapter);
  if (!session || !updates) return;
  updateVnSession(sessionId, { chapters: session.chapters.map((item) => (item === chapter ? { ...item, ...updates } : item)) });
}

export function updateChapterBeats(sessionId: string, chapterIndex: number, beats: VnBeat[]): void {
  updateVnChapter(sessionId, chapterIndex, () => ({ beats }));
}

export function setActiveBeatIndex(sessionId: string, chapterIndex: number, beatIndex: number): void {
  updateVnChapter(sessionId, chapterIndex, () => ({ activeBeatIndex: beatIndex }));
}

export function formatBeatsForPrompt(chapter: VnChapterMeta): { beatsList: string; currentBeat: string } {
  const beats = chapter.beats;
  if (!beats || beats.length === 0) return { beatsList: "", currentBeat: "" };
  const activeIdx = chapter.activeBeatIndex ?? 0;
  const lines = beats.map((b, i) => {
    const marker = i < activeIdx ? "✓" : i === activeIdx ? "→" : " ";
    return `${marker} ${i + 1}. ${b.title}`;
  });
  const current = beats[activeIdx];
  const currentText = current
    ? `${current.title}${current.description ? `：${current.description}` : ""}`
    : "";
  return { beatsList: lines.join("\n"), currentBeat: currentText };
}

export function startNewChapter(
  sessionId: string,
  title: string,
  subtitle?: string
): VnChapterMeta | null {
  dropDeleted();
  const session = _sessionsCache.find((s) => s.id === sessionId);
  if (!session) return null;

  const index = nextVnChapterIndex(session, _messagesCache.filter((m) => m.sessionId === sessionId));
  const chapter: VnChapterMeta = {
    id: generateId("vn_ch"),
    index,
    title,
    subtitle,
    startMessageId: "",
    archived: false,
  };

  const updatedChapters = [...session.chapters, chapter];
  updateVnSession(sessionId, {
    chapters: updatedChapters,
    activeChapterIndex: index,
    nextChapterIndex: index + 1,
  });

  return chapter;
}

export function archiveChapter(sessionId: string, chapterIndex: number): void {
  updateVnChapter(sessionId, chapterIndex, () => ({ archived: true, endMessageId: loadVnMessagesForChapter(sessionId, chapterIndex).at(-1)?.id }));
}

export function updateChapterSummary(
  sessionId: string,
  chapterIndex: number,
  summary: string
): void {
  updateVnChapter(sessionId, chapterIndex, () => ({ summaryContent: summary, summaryTimestamp: new Date().toISOString() }));
}

export function updateChapterStartMessageId(
  sessionId: string,
  chapterIndex: number,
  messageId: string
): void {
  updateVnChapter(sessionId, chapterIndex, (chapter) => (chapter.startMessageId ? null : { startMessageId: messageId }));
}

// ── 刪一章、刪整篇 ──

/** 視窗上寫的那一份：按確認時要跟存著的一模一樣才刪 */
export type VnDeleteScope = {
  characterId: string;
  /** 只刪這一章；沒有就是整篇 */
  chapterId?: string;
  sessionIds: string[];
  /** 第幾章（從 1 起）和章名，刪一章時才有 */
  position?: number;
  title?: string;
  chapters: number;
  messages: number;
  /** 整理過總結的章：可能已經寫進長期記憶 */
  summarized: boolean;
  stamp: string;
};

function vnDeleteScope(characterId: string, chapterId?: string): VnDeleteScope | null {
  dropDeleted();
  const sessions = _sessionsCache.filter((session) => session.characterId === characterId && (!chapterId || session.chapters.some((chapter) => chapter.id === chapterId)));
  const chapters = sessions.flatMap((session) => session.chapters.map((chapter, position) => ({ chapter, position, sessionId: session.id })))
    .filter((item) => !chapterId || item.chapter.id === chapterId);
  if (!chapters.length) return null;
  const ids = _messagesCache.filter((m) => sessions.some((session) => session.id === m.sessionId)
    && (!chapterId || chapters.some((item) => item.sessionId === m.sessionId && item.chapter.index === m.chapterIndex))).map((m) => m.id).sort();
  return {
    characterId,
    chapterId,
    sessionIds: sessions.map((session) => session.id),
    ...(chapterId ? { position: chapters[0].position + 1, title: chapters[0].chapter.title } : {}),
    chapters: chapters.length,
    messages: ids.length,
    summarized: chapters.some((item) => Boolean(item.chapter.summaryContent)),
    stamp: JSON.stringify([chapters.map((item) => [item.sessionId, item.chapter.id, item.position]), ids]),
  };
}

/** 讀現在真的存著的（別的分頁剛寫的也算），再算會刪掉什麼。讀不到會丟錯；已經沒有了回 null */
export async function readVnDeleteScope(characterId: string, chapterId?: string): Promise<VnDeleteScope | null> {
  await waitForWrites(4_000);
  const [sessions, messages] = await readWithReopen(vnDb, async () => {
    const rows = await vnDb.sessions.where("characterId").equals(characterId).toArray();
    return [rows, await vnDb.messages.where("sessionId").anyOf(rows.map((row) => row.id)).toArray()] as const;
  });
  // 還沒存進去的以手上的為準
  const latest = <T extends { id: string }>(rows: readonly T[], unsaved: Array<[string, T | null]>, mine: (row: T) => boolean): T[] => {
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const [id, row] of unsaved) { if (row && mine(row)) byId.set(id, row); else byId.delete(id); }
    return [...byId.values()];
  };
  const mySessions = latest(sessions, sessionWrites.unsaved(), (row) => row.characterId === characterId);
  const ids = new Set([...mySessions, ..._sessionsCache.filter((row) => row.characterId === characterId)].map((row) => row.id));
  _sessionsCache = [..._sessionsCache.filter((row) => row.characterId !== characterId), ...mySessions];
  _messagesCache = [..._messagesCache.filter((row) => !ids.has(row.sessionId)), ...latest(messages, messageWrites.unsaved(), (row) => ids.has(row.sessionId))];
  dropDeleted(true);
  emitVnChange();
  return vnDeleteScope(characterId, chapterId);
}

/** 跟視窗上那一份不一樣就不刪，回 false。角色、立繪、場景、主題、寫法設定都不在這裡面 */
export function deleteVnScope(scope: VnDeleteScope): boolean {
  if (vnDeleteScope(scope.characterId, scope.chapterId)?.stamp !== scope.stamp) return false;
  const chapters = _sessionsCache.filter((session) => scope.sessionIds.includes(session.id))
    .flatMap((session) => session.chapters.filter((chapter) => chapter.id === scope.chapterId).map((chapter) => ({ id: chapter.id, sessionId: session.id, index: chapter.index })));
  markVnDeleted(scope.chapterId ? [] : scope.sessionIds, chapters);
  dropDeleted(true);
  return true;
}

export type VnProjectionEntry = {
  id: string;
  timestamp: string;
  content: string;
};

function compactText(text: string, maxLen = 160): string {
  const plain = text
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return "";
  return plain.length > maxLen ? `${plain.slice(0, maxLen)}...` : plain;
}

export function loadVnProjectionEntries(
  characterId: string,
  options?: { afterTimestamp?: string }
): VnProjectionEntry[] {
  dropDeleted();
  const session = _sessionsCache.find((s) => s.characterId === characterId);
  if (!session) return [];

  const projections: VnProjectionEntry[] = [];

  for (const chapter of session.chapters) {
    if (!chapter.archived || !chapter.summaryContent) continue;
    const ts = chapter.summaryTimestamp || session.updatedAt;
    if (options?.afterTimestamp && ts <= options.afterTimestamp) continue;

    const snippet = compactText(chapter.summaryContent, 500);
    if (!snippet) continue;

    const formattedTs = formatChatTimestamp(ts);
    projections.push({
      id: `vn_projection_${chapter.id}`,
      timestamp: ts,
      // 漫卷是一起寫的故事：標成漫卷、註明不是真的發生
      content: `[漫卷 ${formattedTs}] （故事情節，不是真的發生）${snippet}`,
    });
  }

  return projections;
}

// ── Global VN Config (key-value in IndexedDB) ──

let _configCache: Record<string, string> = {};
let _configHydrated = false;

async function hydrateConfig(): Promise<void> {
  if (_configHydrated) return;
  try {
    const rows = await readWithReopen(vnDb, () => vnDb.config.toArray());
    for (const r of rows) _configCache[r.key] = r.value;
  } catch { return; }
  _configHydrated = true;
}

// Call during app init (alongside hydrateVnStorage)
hydrateVnStorage().then(() => hydrateConfig());

export function loadVnConfig(key: string): string {
  return _configCache[key] || "";
}

export function saveVnConfig(key: string, value: string): void {
  if (value) {
    _configCache[key] = value;
    configWrites.put({ key, value }).catch(() => undefined);
  } else {
    delete _configCache[key];
    configWrites.deleteMany([key]).catch(() => undefined);
  }
}
