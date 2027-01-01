import { currentDefaultName } from "./old-default-names";
import { guardBrokenSave } from "./keep-broken-copy";
import { kvGet, registerKvMigration } from "./kv-db";
import type {
  CoCreateCastMember,
  CoCreateChapter,
  CoCreateLibrary,
  CoCreateMessage,
  CoCreatePendingMutation,
  CoCreateBackendLog,
  CoCreateRevision,
  CoCreateSession,
  CoCreateSettings,
  CoCreateMode,
  CoCreateToolArtifact,
} from "./cocreate-types";

const COCREATE_LEGACY_SESSION_KEY = "ai_phone_cocreate_session_v1";
const COCREATE_LIBRARY_KEY = "ai_phone_cocreate_library_v1";
registerKvMigration(COCREATE_LEGACY_SESSION_KEY);
registerKvMigration(COCREATE_LIBRARY_KEY);
/** 整份讀不懂的作品庫原文 */
const COCREATE_UNREADABLE_KEY = "ai_phone_cocreate_unreadable_v1";
registerKvMigration(COCREATE_UNREADABLE_KEY);

const DEFAULT_CAST: CoCreateCastMember[] = [];

const DEFAULT_CHAPTERS: CoCreateChapter[] = [];

const DEFAULT_MESSAGES: CoCreateMessage[] = [];
const DEFAULT_SETTINGS: CoCreateSettings = {
  recentFullTextChapters: 2,
  disabledToolNames: [],
  streamingEnabled: false,
  autoAccept: true,
  memorySummaryInterval: 20,
};

export function createDefaultCoCreateSettings(): CoCreateSettings {
  return {
    recentFullTextChapters: DEFAULT_SETTINGS.recentFullTextChapters,
    disabledToolNames: [...DEFAULT_SETTINGS.disabledToolNames],
    streamingEnabled: DEFAULT_SETTINGS.streamingEnabled,
    autoAccept: DEFAULT_SETTINGS.autoAccept,
    memorySummaryInterval: DEFAULT_SETTINGS.memorySummaryInterval,
  };
}

function clampRecentFullTextChapters(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_SETTINGS.recentFullTextChapters;
  return Math.max(0, Math.min(10, Math.round(numeric)));
}

function clampMemorySummaryInterval(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_SETTINGS.memorySummaryInterval;
  return Math.max(5, Math.min(100, Math.round(numeric)));
}

function normalizeDisabledToolNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.map((item) => String(item || "").trim()).filter(Boolean)));
}

function normalizeSettings(value: unknown): CoCreateSettings {
  const rawSettings = value as Partial<CoCreateSettings> | undefined;
  return {
    recentFullTextChapters: clampRecentFullTextChapters(rawSettings?.recentFullTextChapters),
    disabledToolNames: normalizeDisabledToolNames(rawSettings?.disabledToolNames),
    streamingEnabled: rawSettings?.streamingEnabled === true,
    autoAccept: rawSettings?.autoAccept !== false,
    memorySummaryInterval: clampMemorySummaryInterval(rawSettings?.memorySummaryInterval),
  };
}

function nowIso(): string {
  return new Date().toISOString();
}

function createId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeMode(value: unknown): CoCreateMode | "chapter" {
  if (value === "story" || value === "write") return "write";
  if (value === "discuss") return "discuss";
  return "chapter";
}

function padChapterNumber(value: number): string {
  return String(Math.max(1, value)).padStart(2, "0");
}

function createChapterTitle(num: string): Pick<CoCreateChapter, "title" | "titleEn"> {
  return {
    title: "未命名章節",
    titleEn: `CHAPTER ${num}`,
  };
}

function createChapterId(num: string): string {
  return `chapter_${num}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function reindexCoCreateChapters(chapters: CoCreateChapter[]): CoCreateChapter[] {
  return chapters.map((chapter, index) => {
    const nextNum = padChapterNumber(index + 1);
    const titleEn = /^CHAPTER\s+\d+$/i.test(chapter.titleEn || "") ? `CHAPTER ${nextNum}` : chapter.titleEn;
    return {
      ...chapter,
      num: nextNum,
      titleEn,
      updatedAt: nowIso(),
    };
  });
}

export function createNextCoCreateChapter(existing: CoCreateChapter[]): CoCreateChapter {
  const maxNum = existing.reduce((acc, chapter) => {
    const parsed = parseInt(chapter.num, 10);
    return Number.isFinite(parsed) && parsed > acc ? parsed : acc;
  }, 0);
  const num = padChapterNumber(maxNum + 1);
  const title = createChapterTitle(num);
  const now = nowIso();
  return {
    id: createChapterId(num),
    num,
    ...title,
    words: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function createCoCreateMessage(
  role: CoCreateMessage["role"],
  mode: CoCreateMessage["mode"],
  content: string,
  authorName?: string,
  chapterId?: string,
  kind?: CoCreateMessage["kind"],
): CoCreateMessage {
  return {
    id: createId("cocreate_msg"),
    role,
    mode: normalizeMode(mode),
    kind,
    content,
    authorName,
    chapterId,
    createdAt: nowIso(),
  };
}

export function createDefaultCoCreateSession(
  partnerCharacterId = "",
  title = "未命名共創",
  settings: CoCreateSettings = createDefaultCoCreateSettings(),
): CoCreateSession {
  const now = nowIso();
  return {
    id: createId("cocreate_session"),
    title,
    subtitle: "",
    partnerCharacterId,
    activeChapterId: "",
    cast: [...DEFAULT_CAST],
    chapters: [...DEFAULT_CHAPTERS],
    messages: [...DEFAULT_MESSAGES],
    turnsSinceSummary: 0,
    settings: normalizeSettings(settings),
    toolTurn: 0,
    toolArtifacts: [],
    revisions: [],
    pendingMutations: [],
    backendLogs: [],
    seenArchiveNoteChapterIds: [],
    writerNotebook: "",
    createdAt: now,
    updatedAt: now,
  };
}

function normalizeSession(value: unknown, fallbackPartnerId = ""): CoCreateSession | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<CoCreateSession>;
  // 缺訊息欄位但章節還在的作品照收，不然下次存檔就整本不見
  if (!Array.isArray(item.messages) && !Array.isArray(item.chapters)) return null;
  const chapters = Array.isArray(item.chapters)
    ? item.chapters.map((chapter, index) => {
      const num = String(chapter?.num || padChapterNumber(index + 1)).padStart(2, "0");
      const title = createChapterTitle(num);
      const legacyStatus = (chapter as { status?: string } | null | undefined)?.status;
      const archivedAt = chapter?.archivedAt
        || (legacyStatus === "done" ? (chapter?.updatedAt || chapter?.createdAt || nowIso()) : undefined);
      const legacyMemoryEntry = (chapter as { memoryEntry?: string } | null | undefined)?.memoryEntry;
      const memoryEntries = Array.isArray(chapter?.memoryEntries) && chapter!.memoryEntries!.length > 0
        ? chapter!.memoryEntries!.map((entry) => ({
          text: String(entry?.text || ""),
          archivedAt: String(entry?.archivedAt || archivedAt || nowIso()),
        })).filter((entry) => entry.text)
        : (legacyMemoryEntry && archivedAt
          ? [{ text: legacyMemoryEntry, archivedAt }]
          : undefined);
      return {
        id: chapter?.id || createChapterId(num),
        num,
        title: currentDefaultName(String(chapter?.title || "")) || title.title,
        titleEn: chapter?.titleEn || title.titleEn,
        words: Number(chapter?.words ?? String(chapter?.content || "").replace(/\s+/g, "").length),
        content: chapter?.content,
        summary: chapter?.summary,
        memoryEntries,
        archiveNote: chapter?.archiveNote,
        archivedAt,
        ...(chapter?.restoredAt ? { restoredAt: chapter.restoredAt } : {}),
        createdAt: chapter?.createdAt,
        updatedAt: chapter?.updatedAt,
      } satisfies CoCreateChapter;
    })
    : DEFAULT_CHAPTERS;
  const activeChapterId = chapters.find((chapter) => chapter.id === item.activeChapterId)?.id || chapters.find((chapter) => !chapter.archivedAt)?.id || chapters[0]?.id || "";
  const messages = (Array.isArray(item.messages) ? item.messages : []).filter((message) => message && typeof message === "object").map((message) => {
    const role: CoCreateMessage["role"] = message.role === "tool"
      ? "tool"
      : message.role === "assistant"
        ? "assistant"
        : message.role === "system"
          ? "system"
          : "user";
    return {
      ...message,
      role,
      mode: normalizeMode(message.mode),
      chapterId: message.chapterId || activeChapterId || undefined,
      ...(!message.chapterId && activeChapterId ? { chapterGuessed: true } : {}),
    };
  });
  const settings = normalizeSettings(item.settings);
  const toolArtifacts = Array.isArray(item.toolArtifacts)
    ? item.toolArtifacts.filter((artifact): artifact is CoCreateToolArtifact => (
      Boolean(artifact)
      && typeof (artifact as Partial<CoCreateToolArtifact>).id === "string"
      && typeof (artifact as Partial<CoCreateToolArtifact>).toolName === "string"
      && typeof (artifact as Partial<CoCreateToolArtifact>).summary === "string"
    ))
    : [];
  const revisions = Array.isArray(item.revisions)
    ? item.revisions.filter((revision): revision is CoCreateRevision => (
      Boolean(revision)
      && typeof (revision as Partial<CoCreateRevision>).id === "string"
      && typeof (revision as Partial<CoCreateRevision>).chapterId === "string"
      && typeof (revision as Partial<CoCreateRevision>).summary === "string"
    ))
    : [];
  const pendingMutations = Array.isArray(item.pendingMutations)
    ? item.pendingMutations.filter((mutation): mutation is CoCreatePendingMutation => (
      Boolean(mutation)
      && typeof (mutation as Partial<CoCreatePendingMutation>).id === "string"
      && typeof (mutation as Partial<CoCreatePendingMutation>).toolName === "string"
      && typeof (mutation as Partial<CoCreatePendingMutation>).summary === "string"
      && typeof (mutation as Partial<CoCreatePendingMutation>).operation === "object"
      && (mutation as Partial<CoCreatePendingMutation>).operation !== null
    ))
    : [];
  const backendLogs = Array.isArray(item.backendLogs)
    ? item.backendLogs.filter((log): log is CoCreateBackendLog => (
      Boolean(log)
      && typeof (log as Partial<CoCreateBackendLog>).id === "string"
      && typeof (log as Partial<CoCreateBackendLog>).kind === "string"
      && typeof (log as Partial<CoCreateBackendLog>).status === "string"
      && typeof (log as Partial<CoCreateBackendLog>).title === "string"
    ))
    : [];
  const seenArchiveNoteChapterIds = Array.isArray(item.seenArchiveNoteChapterIds)
    ? Array.from(new Set(item.seenArchiveNoteChapterIds.filter((id): id is string => typeof id === "string" && Boolean(id))))
    : [];
  return {
    ...createDefaultCoCreateSession(fallbackPartnerId),
    ...item,
    ...(typeof item.title === "string" ? { title: currentDefaultName(item.title) } : {}),
    id: item.id || createId("cocreate_session"),
    partnerCharacterId: item.partnerCharacterId || fallbackPartnerId,
    cast: Array.isArray(item.cast) ? item.cast : DEFAULT_CAST,
    chapters,
    activeChapterId,
    messages,
    turnsSinceSummary: Number(item.turnsSinceSummary || 0),
    lastMemorySummarizedAt: typeof item.lastMemorySummarizedAt === "string" ? item.lastMemorySummarizedAt : undefined,
    settings,
    toolTurn: Number(item.toolTurn || 0),
    toolArtifacts,
    revisions,
    pendingMutations,
    backendLogs,
    seenArchiveNoteChapterIds,
    relationshipDossier: typeof item.relationshipDossier === "string" ? item.relationshipDossier : undefined,
    writerNotebook: typeof item.writerNotebook === "string" ? item.writerNotebook : "",
  };
}

function normalizeLibrary(value: unknown, fallbackPartnerId = ""): CoCreateLibrary | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<CoCreateLibrary>;
  if (!Array.isArray(item.sessions)) return null;
  const sessions = item.sessions
    .map((session) => normalizeSession(session, fallbackPartnerId))
    .filter((session): session is CoCreateSession => Boolean(session));
  const settings = normalizeSettings(item.settings || sessions[0]?.settings);
  const syncedSessions = sessions.map((session) => ({ ...session, settings }));
  if (syncedSessions.length === 0) return { activeSessionId: "", sessions: [], settings };
  const activeSessionId = item.activeSessionId && syncedSessions.some((session) => session.id === item.activeSessionId)
    ? item.activeSessionId
    : syncedSessions[0].id;
  return { activeSessionId, sessions: syncedSessions, settings };
}

/** 外層完整、每一本都是作品資料才算讀得懂 */
const wholeLibrary = (value: unknown) => Array.isArray((value as Partial<CoCreateLibrary> | null)?.sessions)
  && (value as CoCreateLibrary).sessions.every((session) => session && typeof session === "object");
const librarySave = guardBrokenSave({ key: COCREATE_LIBRARY_KEY, copyKey: COCREATE_UNREADABLE_KEY, readable: (raw) => wholeLibrary(JSON.parse(raw)), what: "共創" });

function loadLegacySession(fallbackPartnerId = ""): CoCreateSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = kvGet(COCREATE_LEGACY_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    const legacy = normalizeSession(parsed, fallbackPartnerId);
    if (!legacy) return null;
    return {
      ...legacy,
      id: legacy.id && legacy.id !== "default" ? legacy.id : "default",
    };
  } catch {
    return null;
  }
}

export function loadCoCreateLibrary(fallbackPartnerId = "", /** 提示詞檢視：還沒用過就不替她建一份空的 */ readOnly = false): CoCreateLibrary {
  if (typeof window === "undefined") {
    return { activeSessionId: "", sessions: [], settings: createDefaultCoCreateSettings() };
  }
  try {
    const raw = librarySave.read();
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      const normalized = normalizeLibrary(parsed, fallbackPartnerId);
      if (normalized && wholeLibrary(parsed)) librarySave.ok(raw);
      // 格式不對也一樣先給空的，不蓋
      return normalized ?? { activeSessionId: "", sessions: [], settings: createDefaultCoCreateSettings() };
    }
  } catch {
    // 讀不出來：先給空的，但不拿空的蓋掉手機裡那份
    return { activeSessionId: "", sessions: [], settings: createDefaultCoCreateSettings() };
  }

  const legacy = loadLegacySession(fallbackPartnerId);
  const library = legacy
    ? { activeSessionId: legacy.id, sessions: [legacy], settings: normalizeSettings(legacy.settings) }
    : { activeSessionId: "", sessions: [], settings: createDefaultCoCreateSettings() };
  if (!readOnly) saveCoCreateLibrary(library);
  return library;
}

export function saveCoCreateLibrary(library: CoCreateLibrary): CoCreateLibrary {
  const settings = normalizeSettings(library.settings);
  const sessions = library.sessions.map((session) => ({ ...session, settings }));
  const activeSessionId = sessions.some((session) => session.id === library.activeSessionId)
    ? library.activeSessionId
    : sessions[0]?.id || "";
  const next = { activeSessionId, sessions, settings };
  librarySave.write(JSON.stringify(next));
  return next;
}

export function loadCoCreateSession(fallbackPartnerId = "", readOnly = false): CoCreateSession {
  const library = loadCoCreateLibrary(fallbackPartnerId, readOnly);
  return library.sessions.find((session) => session.id === library.activeSessionId)
    || library.sessions[0]
    || createDefaultCoCreateSession(fallbackPartnerId, "未命名共創", library.settings);
}

/** 現在存著的那一本；已經刪掉就是 null */
export function getStoredCoCreateSession(sessionId: string): CoCreateSession | null {
  return loadCoCreateLibrary().sessions.find((session) => session.id === sessionId) ?? null;
}

/** keepActive：人在看別本時存這一本，不要把正在看的換掉 */
export function saveCoCreateSession(session: CoCreateSession, options: { keepActive?: boolean } = {}): CoCreateSession {
  const library = loadCoCreateLibrary(session.partnerCharacterId);
  const next = { ...session, settings: library.settings, updatedAt: nowIso() };
  const exists = library.sessions.some((item) => item.id === next.id);
  saveCoCreateLibrary({
    activeSessionId: options.keepActive ? library.activeSessionId : next.id,
    sessions: exists
      ? library.sessions.map((item) => (item.id === next.id ? next : item))
      : [next, ...library.sessions],
    settings: library.settings,
  });
  return next;
}

export function createCoCreateSession(title: string, partnerCharacterId = ""): CoCreateSession {
  const library = loadCoCreateLibrary(partnerCharacterId);
  const session = createDefaultCoCreateSession(partnerCharacterId, title.trim() || "未命名共創", library.settings);
  saveCoCreateLibrary({
    activeSessionId: session.id,
    sessions: [session, ...library.sessions],
    settings: library.settings,
  });
  return session;
}

export function deleteCoCreateSession(sessionId: string, fallbackPartnerId = ""): CoCreateLibrary {
  const library = loadCoCreateLibrary(fallbackPartnerId);
  const sessions = library.sessions.filter((session) => session.id !== sessionId);
  return saveCoCreateLibrary({
    activeSessionId: library.activeSessionId === sessionId ? sessions[0]?.id || "" : library.activeSessionId,
    sessions,
    settings: library.settings,
  });
}

export function setActiveCoCreateSession(sessionId: string, fallbackPartnerId = ""): CoCreateSession | null {
  const library = loadCoCreateLibrary(fallbackPartnerId);
  const session = library.sessions.find((item) => item.id === sessionId) || null;
  if (!session) return null;
  saveCoCreateLibrary({ ...library, activeSessionId: session.id, settings: library.settings });
  return session;
}

export function ensureActiveCoCreateChapter(session: CoCreateSession): CoCreateSession {
  const activeChapter = session.chapters.find((chapter) => chapter.id === session.activeChapterId);
  if (activeChapter && !activeChapter.archivedAt) return session;
  const writingChapter = [...session.chapters].reverse().find((chapter) => !chapter.archivedAt);
  if (writingChapter) return { ...session, activeChapterId: writingChapter.id };
  const nextChapter = createNextCoCreateChapter(session.chapters);
  return {
    ...session,
    activeChapterId: nextChapter.id,
    chapters: [...session.chapters, nextChapter],
  };
}

/** 選著的那章已歸檔時，送出會寫進哪一章（跟送出同一個算法）；沒歸檔就是 null */
export function redirectedCoCreateChapter(session: CoCreateSession): { num: string; isNew: boolean } | null {
  if (!getActiveCoCreateChapter(session)?.archivedAt) return null;
  const target = getActiveCoCreateChapter(ensureActiveCoCreateChapter(session));
  return target && { num: target.num, isNew: !session.chapters.some((chapter) => chapter.id === target.id) };
}

export function getActiveCoCreateChapter(session: CoCreateSession): CoCreateChapter | null {
  return session.chapters.find((chapter) => chapter.id === session.activeChapterId) || null;
}
