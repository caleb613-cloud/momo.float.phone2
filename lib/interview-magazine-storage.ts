import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { keepUnreadableSave, unreadableRows } from "./keep-unreadable";
import { compareTime } from "./time-order";
import {
  INTERVIEW_MAGAZINE_COAXED_HOST_PROMPT,
  INTERVIEW_MAGAZINE_DEFAULT_HOST_PROMPT,
  INTERVIEW_MAGAZINE_DEFAULT_MEMORY_PROMPT,
  INTERVIEW_MAGAZINE_GENERIC_HOST_PROMPT,
  INTERVIEW_MAGAZINE_LEGACY_HOST_PROMPT,
  INTERVIEW_MAGAZINE_MISCONVERTED_HOST_PROMPT,
  INTERVIEW_MAGAZINE_MISCONVERTED_MEMORY_PROMPT,
  INTERVIEW_MAGAZINE_PRIOR_DEFAULT_HOST_PROMPT,
  INTERVIEW_MAGAZINE_SINGLE_HOST_PROMPT,
  type InterviewDraft,
  type InterviewIssue,
} from "./interview-magazine-types";

const INTERVIEW_ISSUES_KEY = "ai_phone_interview_magazine_issues_v1";
const INTERVIEW_DRAFTS_KEY = "ai_phone_interview_magazine_drafts_v1";
const INTERVIEW_HOST_PROMPT_KEY = "ai_phone_interview_magazine_host_prompt_v1";
const INTERVIEW_MEMORY_PROMPT_KEY = "ai_phone_interview_magazine_memory_prompt_v1";
registerKvMigration(INTERVIEW_ISSUES_KEY);
registerKvMigration(INTERVIEW_DRAFTS_KEY);
registerKvMigration(INTERVIEW_HOST_PROMPT_KEY);
registerKvMigration(INTERVIEW_MEMORY_PROMPT_KEY);

/** 讀不懂的留著：有幾筆讀不懂就接在清單後面，整份讀不懂先把原文另存一份 */
function rowsToSave<T>(key: string, rows: T[], ok: (value: unknown) => boolean): string {
  const raw = kvGet(key);
  try {
    if (raw && !Array.isArray(JSON.parse(raw))) keepUnreadableSave(key);
  } catch {
    keepUnreadableSave(key);
  }
  return JSON.stringify([...rows, ...unreadableRows(raw, (parsed) => parsed, ok)]);
}

function sortIssues(issues: InterviewIssue[]): InterviewIssue[] {
  return [...issues].sort((a, b) => compareTime(b.createdAt, a.createdAt));
}

function sortDrafts(drafts: InterviewDraft[]): InterviewDraft[] {
  return [...drafts].sort((a, b) => compareTime(b.updatedAt, a.updatedAt));
}

export function loadInterviewIssues(): InterviewIssue[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(INTERVIEW_ISSUES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return sortIssues(parsed.filter(isInterviewIssue));
  } catch {
    return [];
  }
}

export function saveInterviewIssue(issue: InterviewIssue): InterviewIssue[] {
  const issues = loadInterviewIssues();
  const next = sortIssues([
    issue,
    ...issues.filter((item) => item.id !== issue.id),
  ]);
  kvSet(INTERVIEW_ISSUES_KEY, rowsToSave(INTERVIEW_ISSUES_KEY, next, isInterviewIssue));
  return next;
}

export function deleteInterviewIssue(issueId: string): InterviewIssue[] {
  const next = loadInterviewIssues().filter((issue) => issue.id !== issueId);
  kvSet(INTERVIEW_ISSUES_KEY, rowsToSave(INTERVIEW_ISSUES_KEY, next, isInterviewIssue));
  return next;
}

export function loadInterviewDrafts(): InterviewDraft[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(INTERVIEW_DRAFTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return sortDrafts(parsed.filter(isInterviewDraft));
  } catch {
    return [];
  }
}

export function saveInterviewDraft(draft: InterviewDraft): InterviewDraft[] {
  const drafts = loadInterviewDrafts();
  const next = sortDrafts([
    draft,
    ...drafts.filter((item) => item.id !== draft.id),
  ]);
  kvSet(INTERVIEW_DRAFTS_KEY, rowsToSave(INTERVIEW_DRAFTS_KEY, next, isInterviewDraft));
  return next;
}

export function deleteInterviewDraft(draftId: string): InterviewDraft[] {
  const next = loadInterviewDrafts().filter((draft) => draft.id !== draftId);
  kvSet(INTERVIEW_DRAFTS_KEY, rowsToSave(INTERVIEW_DRAFTS_KEY, next, isInterviewDraft));
  return next;
}

/** 期號存成文字的（1,234）照數字讀；讀不出來的不算 */
function issueNumberOf(issue: InterviewIssue): number {
  const value = Number(String(issue.issueNumber ?? "").replace(/[,，]/g, ""));
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function getNextInterviewIssueNumber(): number {
  const issues = loadInterviewIssues();
  const max = issues.reduce((largest, issue) => Math.max(largest, issueNumberOf(issue)), 0);
  return max + 1;
}

export function loadInterviewHostPrompt(): string {
  if (typeof window === "undefined") return INTERVIEW_MAGAZINE_DEFAULT_HOST_PROMPT;
  try {
    const raw = kvGet(INTERVIEW_HOST_PROMPT_KEY);
    const trimmed = raw?.trim();
    if (
      !trimmed
      || trimmed === INTERVIEW_MAGAZINE_LEGACY_HOST_PROMPT
      || trimmed === INTERVIEW_MAGAZINE_GENERIC_HOST_PROMPT
      || trimmed === INTERVIEW_MAGAZINE_SINGLE_HOST_PROMPT
      || trimmed === INTERVIEW_MAGAZINE_PRIOR_DEFAULT_HOST_PROMPT
      || trimmed === INTERVIEW_MAGAZINE_COAXED_HOST_PROMPT
      || trimmed === INTERVIEW_MAGAZINE_MISCONVERTED_HOST_PROMPT
    ) {
      return INTERVIEW_MAGAZINE_DEFAULT_HOST_PROMPT;
    }
    return trimmed;
  } catch {
    return INTERVIEW_MAGAZINE_DEFAULT_HOST_PROMPT;
  }
}

export function saveInterviewHostPrompt(prompt: string): string {
  const next = prompt.trim() || INTERVIEW_MAGAZINE_DEFAULT_HOST_PROMPT;
  kvSet(INTERVIEW_HOST_PROMPT_KEY, next);
  return next;
}

export function loadInterviewMemoryPrompt(): string {
  if (typeof window === "undefined") return INTERVIEW_MAGAZINE_DEFAULT_MEMORY_PROMPT;
  try {
    const raw = kvGet(INTERVIEW_MEMORY_PROMPT_KEY);
    const trimmed = raw?.trim();
    return trimmed && trimmed !== INTERVIEW_MAGAZINE_MISCONVERTED_MEMORY_PROMPT ? trimmed : INTERVIEW_MAGAZINE_DEFAULT_MEMORY_PROMPT;
  } catch {
    return INTERVIEW_MAGAZINE_DEFAULT_MEMORY_PROMPT;
  }
}

export function saveInterviewMemoryPrompt(prompt: string): string {
  const next = prompt.trim() || INTERVIEW_MAGAZINE_DEFAULT_MEMORY_PROMPT;
  kvSet(INTERVIEW_MEMORY_PROMPT_KEY, next);
  return next;
}

function isInterviewIssue(value: unknown): value is InterviewIssue {
  if (!value || typeof value !== "object") return false;
  const issue = value as Partial<InterviewIssue>;
  return (
    typeof issue.id === "string"
    && typeof issue.theme === "string"
    && typeof issue.characterId === "string"
    && typeof issue.characterName === "string"
    && typeof issue.createdAt === "string"
    && Array.isArray(issue.transcript)
    && Boolean(issue.article)
  );
}

function isInterviewDraft(value: unknown): value is InterviewDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as Partial<InterviewDraft>;
  return (
    typeof draft.id === "string"
    && typeof draft.theme === "string"
    && Array.isArray(draft.characterIds)
    && Array.isArray(draft.characterNames)
    && Array.isArray(draft.transcript)
    && typeof draft.characterRounds === "number"
    && (draft.status === "paused" || draft.status === "error" || draft.status === "awaiting_user" || draft.status === "done")
    && typeof draft.createdAt === "string"
    && typeof draft.updatedAt === "string"
  );
}
