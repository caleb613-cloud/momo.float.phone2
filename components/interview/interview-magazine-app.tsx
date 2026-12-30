"use client";

import { goAndComeBack } from "@/lib/mascot-events";
import { appStyle, saveAppStyle, savedAppStyle } from "@/lib/app-styles";
import { StyleChoice } from "@/components/ui/style-choice";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Menu,
  Mic,
  Pause,
  PencilLine,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";

import { CoverQuote, CoverTitle, Deck } from "@/components/interview/cover-title";
import { OwnCSS, useOwnCSS, useOwnInk, useOwnText, type InkSpot } from "@/components/ui/own-css";
import { PageShell } from "@/components/ui/page-shell";

import { loadCharacters } from "@/lib/character-storage";
import { allHiddenIn, visibleCharacters } from "@/lib/character-view";
import { useVisibleCharacters } from "@/components/ui/use-character-view";
import type { Character } from "@/lib/character-types";
import type { UserIdentity } from "@/components/settings/user-identity";
import {
  composeInterviewArticle,
  formatInterviewTranscript,
  generateCharacterInterviewAnswer,
  generateHostOpening,
  generateHostQuestion,
  makeInterviewMessage,
} from "@/lib/interview-magazine-engine";
import {
  deleteInterviewDraft,
  deleteInterviewIssue,
  getNextInterviewIssueNumber,
  loadInterviewDrafts,
  loadInterviewHostPrompt,
  loadInterviewIssues,
  loadInterviewMemoryPrompt,
  saveInterviewDraft,
  saveInterviewHostPrompt,
  saveInterviewIssue,
  saveInterviewMemoryPrompt,
} from "@/lib/interview-magazine-storage";
import {
  deleteInterviewMagazineProjectionEventForIssue,
  loadInterviewMagazineProjectionEntries,
  recordInterviewMagazineProjectionEvent,
} from "@/lib/interview-magazine-memory";
import { getIssueQuote } from "@/lib/interview-quote";
import { isCharacterGone } from "@/lib/gone";
import {
  INTERVIEW_MAGAZINE_DEFAULT_HOST_PROMPT,
  INTERVIEW_MAGAZINE_DEFAULT_MEMORY_PROMPT,
  INTERVIEW_MAGAZINE_HOST_NAME,
  INTERVIEW_MAGAZINE_TITLE,
  INTERVIEW_MAGAZINE_TITLE_CN,
  type InterviewDraft,
  type InterviewDraftStatus,
  type InterviewIssue,
  type InterviewMessage,
} from "@/lib/interview-magazine-types";
import { incrementEventCounter } from "@/lib/memory-storage";
import { maybeRunSummarization } from "@/lib/memory-summarizer";
import { loadUserIdentities, resolveUserIdentity } from "@/lib/settings-storage";
import { APP_PLAIN_DESCRIPTIONS } from "@/lib/desktop-config";

type Props = {
  onClose: () => void;
};

type Screen = "home" | "setup" | "interview" | "generating" | "article";
type InterviewPhase = "opening" | "host" | "character" | "user" | "paused" | "done" | "error";
type InterviewResumeAction =
  | { type: "opening"; theme: string }
  | { type: "awaitUser" }
  | { type: "finish"; baseMessages: InterviewMessage[] }
  | {
      type: "character";
      question: string;
      baseMessages: InterviewMessage[];
      round: number;
      answeringCharacterId: string;
      lastUserAnswer?: string;
      currentTheme: string;
    }
  | { type: "hostToUser"; baseMessages: InterviewMessage[]; currentTheme: string }
  | {
      type: "hostToCharacter";
      baseMessages: InterviewMessage[];
      lastUserAnswer: string;
      fallbackTargetCharacterId: string;
      nextRound: number;
      currentTheme: string;
    };

const THEME_CHIPS = ["關係的暗面", "一次漫長的告別", "未完成的願望", "被誤解的瞬間", "選擇的代價", "夜裡真實的自己"];
const CHINESE_DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

function formatChineseOrdinalNumber(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return String(value);
  if (value < 10) return CHINESE_DIGITS[value];
  if (value < 20) return `十${value % 10 === 0 ? "" : CHINESE_DIGITS[value % 10]}`;
  if (value < 100) {
    const tens = Math.floor(value / 10);
    const ones = value % 10;
    return `${CHINESE_DIGITS[tens]}十${ones === 0 ? "" : CHINESE_DIGITS[ones]}`;
  }
  if (value < 1000) {
    const hundreds = Math.floor(value / 100);
    const rest = value % 100;
    return `${CHINESE_DIGITS[hundreds]}百${rest === 0 ? "" : formatChineseOrdinalNumber(rest)}`;
  }
  return String(value);
}

function resolveSuggestedIdentityId(characterIds: string[], identities: UserIdentity[]): string {
  if (identities.length === 0) return "";
  const resolved = characterIds
    .map((id) => resolveUserIdentity(id, "interview_magazine"))
    .filter(Boolean) as UserIdentity[];
  const uniqueIds = new Set(resolved.map((identity) => identity.id));
  if (resolved.length > 0 && uniqueIds.size === 1) return resolved[0].id;
  return identities[0]?.id ?? "";
}

function hasMixedIdentityBindings(characterIds: string[]): boolean {
  const resolved = characterIds
    .map((id) => resolveUserIdentity(id, "interview_magazine")?.id)
    .filter(Boolean);
  return new Set(resolved).size > 1;
}

function getMaxCharacterTurns(count: number): number {
  return Math.min(6, Math.max(3, count * 2));
}

function getIssueGuestNames(issue: InterviewIssue): string[] {
  if (issue.characterNames && issue.characterNames.length > 0) return issue.characterNames;
  if (issue.guestSnapshots && issue.guestSnapshots.length > 0) {
    return issue.guestSnapshots.map((guest) => guest.characterName);
  }
  return [issue.characterName].filter(Boolean);
}

function getIssueCharacterIds(issue: InterviewIssue): string[] {
  if (issue.characterIds?.length) return issue.characterIds;
  if (issue.guestSnapshots?.length) return issue.guestSnapshots.map((guest) => guest.characterId);
  return [issue.characterId].filter(Boolean);
}

/** 這份錄音已經出過的那一期：每一句的編號都一樣才算，後來又多錄了就不是同一份 */
function findIssueOfRecording(transcript: InterviewMessage[]): InterviewIssue | undefined {
  if (!transcript[0]?.id) return undefined;
  return loadInterviewIssues().find((issue) => issue.transcript.length === transcript.length
    && issue.transcript.every((message, index) => sameMessage(message, transcript[index])));
}

/** 同一句話：編號和內容都要一樣 */
const sameMessage = (one: InterviewMessage | undefined, other: InterviewMessage | undefined): boolean => one?.id === other?.id && one?.content === other?.content;

/** 主持人已經說完結語：剩出刊，不再等誰回答 */
const isFinishedRecording = (transcript: InterviewMessage[]): boolean => transcript[transcript.length - 1]?.kind === "outro";

/** 稿子在別處不見了，之後打的字另存一份時的提醒 */
const DRAFT_COPIED = "這份錄音在別處刪掉或出刊了。你剛打的字沒有丟，已經另存成一份未完成錄製，可以接著錄。";

const countUserAnswers = (transcript: InterviewMessage[]): number => transcript.filter((message) => message.role === "user").length;

/** 系統或 App 裡關掉了動效 */
const isCalm = (element: Element): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches || Boolean(element.closest('[data-ui-motion="off"]'));

function getIssueParticipantText(issue: InterviewIssue): string {
  return `${getIssueGuestNames(issue).join("、")} · ${issue.userName || "共同受訪者"}`;
}

function getDraftParticipantText(draft: InterviewDraft): string {
  const names = draft.characterNames.length > 0 ? draft.characterNames : draft.characterIds;
  return `${names.join("、") || "嘉賓"}${draft.userName ? ` · ${draft.userName}` : ""}`;
}

function getDraftStatusText(status: InterviewDraftStatus): string {
  if (status === "error") return "錄製中斷";
  if (status === "awaiting_user") return "等待回應";
  if (status === "done") return "待成刊";
  return "已暫停";
}

function getIssueCharacterNameMap(issue: InterviewIssue): Record<string, string> {
  if (issue.guestSnapshots && issue.guestSnapshots.length > 0) {
    return Object.fromEntries(issue.guestSnapshots.map((guest) => [guest.characterId, guest.characterName]));
  }
  return issue.characterId ? { [issue.characterId]: issue.characterName } : {};
}

function SmallCaps({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`interview-small-caps ${className}`}>{children}</span>;
}

/** 使用者鋪了底時要自己選深字或淺字的地方；樣式在 styles/interview-magazine.css「使用者自己的顏色」 */
const INK_SPOTS: Record<string, InkSpot> = {
  page: { at: [".page-shell > .page-body"], paint: "page-body-bg" },
  // 標題列跟整頁同一張紙，不看主題的標題列底色；自訂 CSS 直接寫在標題列上的才算
  head: { at: [".page-header"] },
  card: { at: [], paint: "card" },
  panel: { at: [".interview-drawer", ".interview-dialog"], paint: "panel" },
};

/** 策劃到一半去建角色：回來接著寫，題目留著 */
let parkedPlan: { theme: string } | null = null;

export function InterviewMagazineApp({ onClose }: Props) {
  const [screen, setScreen] = useState<Screen>("home");
  const [ready, setReady] = useState(false);
  const [issues, setIssues] = useState<InterviewIssue[]>([]);
  const [drafts, setDrafts] = useState<InterviewDraft[]>([]);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [userIdentities, setUserIdentities] = useState<UserIdentity[]>([]);
  const [activeIssue, setActiveIssue] = useState<InterviewIssue | null>(null);
  const [theme, setTheme] = useState("");
  const [pickedCharacterIds, setPickedCharacterIds] = useState<string[]>([]);
  const [userIdentityId, setUserIdentityId] = useState("");
  const [messages, setMessages] = useState<InterviewMessage[]>([]);
  const [phase, setPhase] = useState<InterviewPhase>("opening");
  const [pendingLabel, setPendingLabel] = useState("");
  const [userInput, setUserInput] = useState("");
  const [confirmWrap, setConfirmWrap] = useState(false);
  const wrapDialog = useExit(confirmWrap ? true : null);
  const [error, setError] = useState("");
  /** 出刊時失敗：底下直接給「重試出刊」 */
  const [composeFailed, setComposeFailed] = useState(false);
  const [resumeAction, setResumeAction] = useState<InterviewResumeAction | null>(null);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [characterRounds, setCharacterRounds] = useState(0);
  const [hostPrompt, setHostPrompt] = useState(INTERVIEW_MAGAZINE_DEFAULT_HOST_PROMPT);
  const [memoryPrompt, setMemoryPrompt] = useState(INTERVIEW_MAGAZINE_DEFAULT_MEMORY_PROMPT);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const composeRunRef = useRef(0);
  const composingRef = useRef(false);
  /** 已經送出回答的那一份實錄：同一輪連按只算一次 */
  const answeredRef = useRef<InterviewMessage[] | null>(null);
  /** 上次存稿時使用者說過幾句 */
  const savedAnswersRef = useRef(0);
  /** 上次存稿時輸入框裡的字 */
  const savedInputRef = useRef("");
  /** 受訪身分是自己選的，換嘉賓就不跟著換 */
  const identityPickedRef = useRef(false);
  const resumeActionRef = useRef<InterviewResumeAction | null>(null);
  const interviewRunRef = useRef(0);
  /** 首頁離開前捲到哪裡，看完一期回來接著看 */
  const homeScrollRef = useRef(0);

  useEffect(() => {
    setIssues(loadInterviewIssues());
    setDrafts(loadInterviewDrafts());
    setHostPrompt(loadInterviewHostPrompt());
    setMemoryPrompt(loadInterviewMemoryPrompt());
    setReady(true);
    const loadedCharacters = loadCharacters();
    const loadedIdentities = loadUserIdentities();
    if (parkedPlan) { setTheme(parkedPlan.theme); setScreen("setup"); parkedPlan = null; }
    setCharacters(loadedCharacters);
    setUserIdentities(loadedIdentities);
    const firstCharacterId = visibleCharacters("interview_magazine", loadedCharacters)[0]?.id ?? "";
    setPickedCharacterIds(firstCharacterId ? [firstCharacterId] : []);
    setUserIdentityId(resolveSuggestedIdentityId(firstCharacterId ? [firstCharacterId] : [], loadedIdentities));
  }, []);

  useEffect(() => {
    const body = scrollRef.current;
    body?.scrollTo({ top: body.scrollHeight, behavior: isCalm(body) ? "auto" : "smooth" });
  }, [messages, phase, error]);

  const pickable = useVisibleCharacters("interview_magazine", characters);
  // 策劃時只算看得到的人：之前選過、後來隱藏或刪掉的，畫面上沒得取消，不能悄悄帶進錄音
  const selectedCharacterIds = useMemo(
    () => screen === "setup" ? pickedCharacterIds.filter((id) => pickable.some((character) => character.id === id)) : pickedCharacterIds,
    [screen, pickedCharacterIds, pickable],
  );

  useEffect(() => {
    if (userIdentities.length === 0) return;
    if (userIdentityId && userIdentities.some((identity) => identity.id === userIdentityId)) return;
    setUserIdentityId(resolveSuggestedIdentityId(selectedCharacterIds, userIdentities));
  }, [selectedCharacterIds, userIdentities, userIdentityId]);

  // 嘉賓全都隱藏了的專訪和錄音先不列；還有一位看得到就留著
  const shownIssues = issues.filter((issue) => !allHiddenIn("interview_magazine", getIssueCharacterIds(issue)));
  const shownDrafts = drafts.filter((draft) => !allHiddenIn("interview_magazine", draft.characterIds ?? []));
  const nextIssueNumber = useMemo(() => getNextInterviewIssueNumber(), [issues]);
  const activeCharacters = useMemo(
    () => selectedCharacterIds
      .map((id) => characters.find((character) => character.id === id))
      .filter(Boolean) as Character[],
    [characters, selectedCharacterIds],
  );

  const activeCharacter = activeCharacters[0] ?? null;
  const maxCharacterTurns = getMaxCharacterTurns(selectedCharacterIds.length);

  const resetDraft = () => {
    setTheme("");
    setMessages([]);
    setPhase("opening");
    setPendingLabel("");
    setUserInput("");
    setError("");
    setComposeFailed(false);
    setResumeAction(null);
    setActiveDraftId(null);
    resumeActionRef.current = null;
    savedAnswersRef.current = 0;
    savedInputRef.current = "";
    setCharacterRounds(0);
  };

  const armResumeAction = (action: InterviewResumeAction) => {
    resumeActionRef.current = action;
    setResumeAction(action);
    setError("");
  };

  const clearResumeAction = () => {
    resumeActionRef.current = null;
    setResumeAction(null);
  };

  const pauseInterview = () => {
    if (!resumeActionRef.current) return;
    stopInterviewRun();
    setError("");
    setPendingLabel("");
    setPhase("paused");
    persistCurrentDraft("paused");
  };

  const startInterviewRun = () => {
    const runId = interviewRunRef.current + 1;
    interviewRunRef.current = runId;
    answeredRef.current = null;
    return runId;
  };

  const stopInterviewRun = () => {
    interviewRunRef.current += 1;
  };

  const isInterviewRunCurrent = (runId: number) => interviewRunRef.current === runId;

  const resolveDraftStatus = (): InterviewDraftStatus => {
    if (phase === "error") return "error";
    if (phase === "user") return "awaiting_user";
    if (phase === "done") return "done";
    return "paused";
  };

  const isDraftGone = (draftId: string | null) => Boolean(draftId) && !loadInterviewDrafts().some((draft) => draft.id === draftId);

  const createCurrentDraft = (status = resolveDraftStatus(), draftId = activeDraftId): InterviewDraft | null => {
    const trimmedTheme = theme.trim();
    if (!trimmedTheme || selectedCharacterIds.length === 0) return null;
    const previousDraft = activeDraftId ? drafts.find((draft) => draft.id === activeDraftId) : null;
    const now = new Date().toISOString();
    const action = status === "awaiting_user"
      ? { type: "awaitUser" as const }
      : status === "done"
        ? undefined
        : resumeActionRef.current ?? undefined;
    const identity = userIdentities.find((item) => item.id === userIdentityId);
    // 原本的受訪身分已經刪了：稿子上照留是誰，不改寫成別人
    const lostIdentity = previousDraft?.userIdentityId && !userIdentities.some((item) => item.id === previousDraft.userIdentityId);
    return {
      id: draftId || `interview_draft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      theme: trimmedTheme,
      characterIds: selectedCharacterIds,
      characterNames: activeCharacters.map((character) => character.name),
      userIdentityId: lostIdentity ? previousDraft.userIdentityId : userIdentityId,
      userName: lostIdentity ? previousDraft.userName : identity?.name,
      transcript: messages,
      characterRounds,
      status,
      resumeAction: action,
      userInput,
      error,
      createdAt: previousDraft?.createdAt || now,
      updatedAt: now,
    };
  };

  const persistCurrentDraft = (status = resolveDraftStatus()) => {
    // 稿子在別處刪掉或出刊了：不寫回去。之後使用者又說了話、又打了字才另存一份，不讓新的話不見
    const gone = isDraftGone(activeDraftId);
    const typedSince = gone && Boolean(userInput.trim()) && userInput !== savedInputRef.current;
    if (gone && !typedSince && countUserAnswers(messages) <= savedAnswersRef.current) {
      setDrafts(loadInterviewDrafts());
      return null;
    }
    const draft = createCurrentDraft(status, gone ? null : activeDraftId);
    if (!draft) return null;
    if (typedSince && !draft.error) {
      draft.error = DRAFT_COPIED;
      setError(DRAFT_COPIED);
    }
    savedAnswersRef.current = countUserAnswers(messages);
    savedInputRef.current = userInput;
    setDrafts(saveInterviewDraft(draft));
    setActiveDraftId(draft.id);
    return draft;
  };

  // 錄到哪就先存到哪：切去別的 App、被系統收掉時，已經說過的話不會不見（按 X 離開也是存這一份）
  const keepRecordingRef = useRef<(closing?: boolean) => void>(() => {});
  keepRecordingRef.current = (closing = false) => {
    if (screen === "interview" && (closing || messages.length > 0)) persistCurrentDraft();
    if (closing) stopInterviewRun();
  };
  useEffect(() => { keepRecordingRef.current(); }, [messages, phase, screen]);
  useEffect(() => () => keepRecordingRef.current(true), []);
  // 還沒送出的字停手一下才存，不是每打一個字都存
  useEffect(() => {
    // 存過又整個刪掉的也要存，不然下次打開舊的字又回來
    if (!userInput && !savedInputRef.current) return;
    const timer = window.setTimeout(() => keepRecordingRef.current(), 800);
    return () => window.clearTimeout(timer);
  }, [userInput]);

  const inferDraftResumeAction = (draft: InterviewDraft): InterviewResumeAction | null => {
    const action = draft.resumeAction as InterviewResumeAction | null | undefined;
    if (action) return action;
    if (draft.status === "awaiting_user") return { type: "awaitUser" };
    if (draft.status === "done" || isFinishedRecording(draft.transcript)) return null;
    if (draft.transcript.length === 0) return { type: "opening", theme: draft.theme };
    return { type: "awaitUser" };
  };

  const openDraft = (draft: InterviewDraft) => {
    stopInterviewRun();
    startInterviewRun();
    const action = inferDraftResumeAction(draft);
    setActiveDraftId(draft.id);
    setTheme(draft.theme);
    setPickedCharacterIds(draft.characterIds);
    setUserIdentityId(draft.userIdentityId || resolveSuggestedIdentityId(draft.characterIds, userIdentities));
    setMessages(draft.transcript);
    setCharacterRounds(draft.characterRounds);
    setUserInput(draft.userInput || "");
    setError(draft.error || "");
    setComposeFailed(draft.status === "error" && isFinishedRecording(draft.transcript));
    savedAnswersRef.current = countUserAnswers(draft.transcript);
    savedInputRef.current = draft.userInput || "";
    identityPickedRef.current = false;
    resumeActionRef.current = action;
    setResumeAction(action);
    setPendingLabel("");
    setPhase(
      draft.status === "awaiting_user"
        ? "user"
        : draft.status === "done"
          ? "done"
          : draft.status === "error"
            ? "error"
            : "paused",
    );
    setScreen("interview");
  };

  const exitInterviewToHome = () => {
    persistCurrentDraft(resolveDraftStatus());
    stopInterviewRun();
    resetDraft();
    setScreen("home");
  };

  const toggleCharacter = (id: string) => {
    setPickedCharacterIds((previous) => {
      const next = previous.includes(id)
        ? previous.filter((characterId) => characterId !== id)
        : [...previous, id];
      // 沒自己選過身分：現在這個不是任何一位嘉賓綁的，就跟著嘉賓換
      const followed = next.some((characterId) => resolveUserIdentity(characterId, "interview_magazine")?.id === userIdentityId);
      if (next.length > 0 && (!userIdentityId || (!identityPickedRef.current && !followed))) {
        setUserIdentityId(resolveSuggestedIdentityId(next, userIdentities));
      }
      return next;
    });
  };

  const getNextCharacterId = (currentCharacterId?: string): string => {
    if (selectedCharacterIds.length === 0) return "";
    const currentIndex = currentCharacterId ? selectedCharacterIds.indexOf(currentCharacterId) : -1;
    return selectedCharacterIds[(currentIndex + 1 + selectedCharacterIds.length) % selectedCharacterIds.length];
  };

  const startInterview = async () => {
    const trimmedTheme = theme.trim();
    if (!trimmedTheme || selectedCharacterIds.length === 0) return;
    resetDraft();
    const runId = startInterviewRun();
    setTheme(trimmedTheme);
    setPickedCharacterIds(selectedCharacterIds);
    setScreen("interview");
    setPhase("opening");
    setPendingLabel(`主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}`);
    armResumeAction({ type: "opening", theme: trimmedTheme });

    try {
      const opening = await generateHostOpening(trimmedTheme, selectedCharacterIds, userIdentityId);
      if (!isInterviewRunCurrent(runId)) return;
      const initialMessages = [
        makeInterviewMessage("host", opening.intro, { kind: "intro" }),
        makeInterviewMessage("host", opening.question, {
          kind: "question",
          target: "character",
          targetCharacterId: opening.targetCharacterId,
          targetCharacterName: opening.targetCharacterName,
        }),
      ];
      setMessages(initialMessages);
      await runCharacterAnswer(opening.question, initialMessages, 1, opening.targetCharacterId, undefined, trimmedTheme, runId);
    } catch (err) {
      if (!isInterviewRunCurrent(runId)) return;
      setError(err instanceof Error ? err.message : String(err));
      setPhase("error");
    } finally {
      if (isInterviewRunCurrent(runId)) setPendingLabel("");
    }
  };

  const runCharacterAnswer = async (
    question: string,
    baseMessages: InterviewMessage[],
    round: number,
    answeringCharacterId: string,
    lastUserAnswer?: string,
    currentTheme?: string,
    runId = interviewRunRef.current,
  ) => {
    const activeTheme = currentTheme ?? theme;
    const answeringCharacter = characters.find((character) => character.id === answeringCharacterId) ?? activeCharacter;
    setPhase("character");
    setPendingLabel(answeringCharacter?.name || "嘉賓");
    armResumeAction({
      type: "character",
      question,
      baseMessages,
      round,
      answeringCharacterId,
      lastUserAnswer,
      currentTheme: activeTheme,
    });
    const answer = await generateCharacterInterviewAnswer({
      theme: activeTheme,
      characterIds: selectedCharacterIds,
      characterId: answeringCharacterId,
      userIdentityId,
      question,
      transcript: baseMessages,
      round,
      lastUserAnswer,
      // @ts-ignore - legacy signature missing phase
      phase: "嘉賓回答",
    });
    if (!isInterviewRunCurrent(runId)) return;
    const withAnswer = [...baseMessages, makeInterviewMessage("character", answer, {
      kind: "answer",
      speakerCharacterId: answeringCharacterId,
      speakerName: answeringCharacter?.name || "嘉賓",
    })];
    setMessages(withAnswer);
    setCharacterRounds(round);

    if (round >= maxCharacterTurns) {
      const thanksLabel = selectedCharacterIds.length > 1 ? "各位" : "兩位";
      setMessages([...withAnswer, makeInterviewMessage("host", `感謝${thanksLabel}。本期訪談到這裡告一段落。`, { kind: "outro" })]);
      setPhase("done");
      setPendingLabel("");
      clearResumeAction();
      return;
    }

    setPhase("host");
    setPendingLabel(`主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}`);
    armResumeAction({ type: "hostToUser", baseMessages: withAnswer, currentTheme: activeTheme });
    const nextQuestion = await generateHostQuestion({
      theme: activeTheme,
      characterIds: selectedCharacterIds,
      userIdentityId,
      transcript: withAnswer,
      target: "user",
      phase: "嘉賓剛剛回答完，主持人需要把問題轉向共同受訪者",
    });
    if (!isInterviewRunCurrent(runId)) return;
    setMessages([...withAnswer, makeInterviewMessage("host", nextQuestion.question, { kind: "question", target: "user" })]);
    setPhase("user");
    setPendingLabel("");
    clearResumeAction();
  };

  const submitUserAnswer = async () => {
    const answer = userInput.trim();
    if (!answer || phase !== "user" || answeredRef.current === messages) return;
    answeredRef.current = messages;
    setUserInput("");
    const runId = interviewRunRef.current;
    const withUserAnswer = [...messages, makeInterviewMessage("user", answer, { kind: "answer" })];
    setMessages(withUserAnswer);
    setPhase("host");
    setPendingLabel(`主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}`);
    const latestSpeakerId = [...withUserAnswer].reverse().find((message) => message.role === "character")?.speakerCharacterId;
    const fallbackTargetCharacterId = getNextCharacterId(latestSpeakerId);
    armResumeAction({
      type: "hostToCharacter",
      baseMessages: withUserAnswer,
      lastUserAnswer: answer,
      fallbackTargetCharacterId,
      nextRound: characterRounds + 1,
      currentTheme: theme,
    });

    try {
      const nextQuestion = await generateHostQuestion({
        theme,
        characterIds: selectedCharacterIds,
        userIdentityId,
        transcript: withUserAnswer,
        target: "character",
        phase: "使用者剛剛回答完，主持人需要把問題拋回嘉賓",
        fallbackTargetCharacterId,
      });
      if (!isInterviewRunCurrent(runId)) return;
      const targetCharacterId = nextQuestion.targetCharacterId || fallbackTargetCharacterId;
      const targetCharacterName = nextQuestion.targetCharacterName
        || characters.find((character) => character.id === targetCharacterId)?.name
        || "嘉賓";
      const withQuestion = [...withUserAnswer, makeInterviewMessage("host", nextQuestion.question, {
        kind: "question",
        target: "character",
        targetCharacterId,
        targetCharacterName,
      })];
      setMessages(withQuestion);
      await runCharacterAnswer(nextQuestion.question, withQuestion, characterRounds + 1, targetCharacterId, answer, theme, runId);
    } catch (err) {
      if (!isInterviewRunCurrent(runId)) return;
      setError(err instanceof Error ? err.message : String(err));
      setPhase("error");
      setPendingLabel("");
    }
  };

  const continueInterview = async () => {
    const action = resumeActionRef.current;
    if (!action) return;

    const runId = startInterviewRun();
    setError("");
    setComposeFailed(false);
    setScreen("interview");

    try {
      if (action.type === "finish") {
        const thanksLabel = selectedCharacterIds.length > 1 ? "各位" : "兩位";
        setMessages([...action.baseMessages, makeInterviewMessage("host", `感謝${thanksLabel}。本期訪談到這裡告一段落。`, { kind: "outro" })]);
        setPhase("done");
        setPendingLabel("");
        clearResumeAction();
        return;
      }

      if (action.type === "awaitUser") {
        setPhase("user");
        setPendingLabel("");
        clearResumeAction();
        return;
      }

      if (action.type === "opening") {
        setTheme(action.theme);
        setPhase("opening");
        setPendingLabel(`主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}`);
        armResumeAction(action);
        const opening = await generateHostOpening(action.theme, selectedCharacterIds, userIdentityId);
        const initialMessages = [
          makeInterviewMessage("host", opening.intro, { kind: "intro" }),
          makeInterviewMessage("host", opening.question, {
            kind: "question",
            target: "character",
            targetCharacterId: opening.targetCharacterId,
            targetCharacterName: opening.targetCharacterName,
          }),
        ];
        if (!isInterviewRunCurrent(runId)) return;
        setMessages(initialMessages);
        await runCharacterAnswer(opening.question, initialMessages, 1, opening.targetCharacterId, undefined, action.theme, runId);
        return;
      }

      if (action.type === "character") {
        await runCharacterAnswer(
          action.question,
          action.baseMessages,
          action.round,
          action.answeringCharacterId,
          action.lastUserAnswer,
          action.currentTheme,
          runId,
        );
        return;
      }

      if (action.type === "hostToUser") {
        setPhase("host");
        setPendingLabel(`主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}`);
        armResumeAction(action);
        const nextQuestion = await generateHostQuestion({
          theme: action.currentTheme,
          characterIds: selectedCharacterIds,
          userIdentityId,
          transcript: action.baseMessages,
          target: "user",
          phase: "嘉賓剛剛回答完，主持人需要把問題轉向共同受訪者",
        });
        if (!isInterviewRunCurrent(runId)) return;
        setMessages([...action.baseMessages, makeInterviewMessage("host", nextQuestion.question, { kind: "question", target: "user" })]);
        setPhase("user");
        setPendingLabel("");
        clearResumeAction();
        return;
      }

      setPhase("host");
      setPendingLabel(`主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}`);
      armResumeAction(action);
      const nextQuestion = await generateHostQuestion({
        theme: action.currentTheme,
        characterIds: selectedCharacterIds,
        userIdentityId,
        transcript: action.baseMessages,
        target: "character",
        phase: "使用者剛剛回答完，主持人需要把問題拋回嘉賓",
        fallbackTargetCharacterId: action.fallbackTargetCharacterId,
      });
      if (!isInterviewRunCurrent(runId)) return;
      const targetCharacterId = nextQuestion.targetCharacterId || action.fallbackTargetCharacterId;
      const targetCharacterName = nextQuestion.targetCharacterName
        || characters.find((character) => character.id === targetCharacterId)?.name
        || "嘉賓";
      const withQuestion = [...action.baseMessages, makeInterviewMessage("host", nextQuestion.question, {
        kind: "question",
        target: "character",
        targetCharacterId,
        targetCharacterName,
      })];
      setMessages(withQuestion);
      await runCharacterAnswer(nextQuestion.question, withQuestion, action.nextRound, targetCharacterId, action.lastUserAnswer, action.currentTheme, runId);
    } catch (err) {
      if (!isInterviewRunCurrent(runId)) return;
      setError(err instanceof Error ? err.message : String(err));
      setPhase("error");
      setPendingLabel("");
    }
  };

  /** 刊物存好之後：記進記憶、收掉草稿、翻開。中途失敗再來一次，做過的不會重做 */
  const finishPublishing = (issue: InterviewIssue) => {
    // 只把模型實際寫出的記憶摘要記下來；沒有就不寫記憶。
    const memorySummary = issue.article.memorySummary?.trim();
    if (memorySummary) {
      const guestIds = getIssueCharacterIds(issue);
      const characterNames = getIssueGuestNames(issue);
      // 補記的時候人可能已經刪了：不替他重建記憶
      const characterIds = guestIds.filter((id) => !isCharacterGone(id));
      const unrecorded = characterIds.filter((id) => !loadInterviewMagazineProjectionEntries(id).some((entry) => entry.issueId === issue.id));
      if (unrecorded.length > 0) {
        recordInterviewMagazineProjectionEvent({
          issueId: issue.id,
          issueNumber: issue.issueNumber,
          title: issue.article.title,
          theme: issue.theme,
          characterIds,
          characterNames,
          userName: issue.userName,
          summary: memorySummary,
          timestamp: issue.createdAt,
        });
        for (const id of unrecorded) {
          incrementEventCounter(id);
          maybeRunSummarization(id, characterNames[guestIds.indexOf(id)] ?? "").catch((summarizeError) => {
            console.warn("[InterviewMagazine] Summarization check failed:", summarizeError);
          });
        }
      }
    }
    setIssues(loadInterviewIssues());
    if (activeDraftId) {
      // 離開後又從草稿接著錄的、別處改過的：草稿裡有這一期沒刊到的話就留著
      const stored = loadInterviewDrafts().find((draft) => draft.id === activeDraftId);
      if (!stored || stored.transcript.every((message) => issue.transcript.some((printed) => sameMessage(printed, message)))) setDrafts(deleteInterviewDraft(activeDraftId));
      else setDrafts(loadInterviewDrafts());
      setActiveDraftId(null);
    }
    clearResumeAction();
    homeScrollRef.current = 0;
    setActiveIssue(issue);
    setScreen("article");
  };

  const composeArticle = async () => {
    if (composingRef.current || selectedCharacterIds.length === 0 || messages.length === 0) return;
    const composeRunId = composeRunRef.current + 1;
    composeRunRef.current = composeRunId;
    composingRef.current = true;
    setScreen("generating");
    setError("");
    setComposeFailed(false);
    try {
      setIssues(loadInterviewIssues());
      // 這份錄音出過刊了（別處先出好，或上次只差記憶沒記完）：接著做完，不再排一次
      const published = findIssueOfRecording(messages);
      if (published) {
        finishPublishing(published);
        return;
      }
      const draftWasHere = Boolean(activeDraftId) && !isDraftGone(activeDraftId);
      const issueNumber = getNextInterviewIssueNumber();
      const result = await composeInterviewArticle({
        theme,
        characterIds: selectedCharacterIds,
        userIdentityId,
        transcript: messages,
        issueNumber,
      });
      if (composeRunRef.current !== composeRunId) return;
      // 等排版的時候別處可能已經出了同一份、刪了這份稿、或用掉這個期號：寫入前重看一次
      const publishedMeanwhile = findIssueOfRecording(messages);
      if (publishedMeanwhile) {
        finishPublishing(publishedMeanwhile);
        return;
      }
      if (draftWasHere && isDraftGone(activeDraftId)) throw new Error("這份錄音已經刪掉了，這次沒有出刊");
      const numberTaken = loadInterviewIssues().some((item) => item.issueNumber === issueNumber);
      const now = new Date().toISOString();
      const issue: InterviewIssue = {
        id: `issue_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        issueNumber: numberTaken ? getNextInterviewIssueNumber() : issueNumber,
        theme,
        characterIds: result.context.guests.map((guest) => guest.character.id),
        characterNames: result.context.guestNames,
        characterId: result.context.character.id,
        characterName: result.context.guestListText,
        userName: result.context.userName,
        userIdentityId,
        guestSnapshots: result.context.guestSnapshots,
        characterSnapshot: result.context.characterSnapshot,
        userSnapshot: result.context.userSnapshot,
        worldBookSnapshot: result.context.worldBookSnapshot,
        transcript: messages,
        article: result.article,
        createdAt: now,
        updatedAt: now,
      };
      saveInterviewIssue(issue);
      finishPublishing(issue);
    } catch (err) {
      if (composeRunRef.current !== composeRunId) return;
      // 原本輪到使用者說話：失敗了也留著回去作答的路
      if (phase === "user") armResumeAction({ type: "awaitUser" });
      setIssues(loadInterviewIssues());
      setError(err instanceof Error ? err.message : String(err));
      setScreen("interview");
      setComposeFailed(true);
      setPhase("error");
    } finally {
      if (composeRunRef.current === composeRunId) composingRef.current = false;
    }
  };

  const cancelGenerating = () => {
    composeRunRef.current += 1;
    composingRef.current = false;
    setScreen("interview");
  };

  const removeIssue = (issueId: string) => {
    deleteInterviewMagazineProjectionEventForIssue(issueId);
    setIssues(deleteInterviewIssue(issueId));
    if (activeIssue?.id === issueId) {
      setActiveIssue(null);
      setScreen("home");
    }
  };

  const removeDraft = (draftId: string) => {
    setDrafts(deleteInterviewDraft(draftId));
    if (activeDraftId === draftId) {
      resetDraft();
      setScreen("home");
    }
  };

  // 使用者自己的主題色、全域 CSS；沒設就什麼都不做
  const appRef = useRef<HTMLDivElement>(null);
  const own = useOwnCSS();
  useOwnInk(appRef, useOwnText(own), INK_SPOTS, screen);

  return (
    <div ref={appRef} className="interview-app" data-screen={screen}>
        <OwnCSS own={own} scope=".interview-app" />
        {screen === "setup" ? (
          <SetupScreen
            issueNumber={nextIssueNumber}
            characters={pickable}
            allHidden={pickable.length === 0 && characters.length > 0}
            selectedCharacterIds={selectedCharacterIds}
            userIdentities={userIdentities}
            selectedUserIdentityId={userIdentityId}
            theme={theme}
            hostPrompt={hostPrompt}
            memoryPrompt={memoryPrompt}
            onThemeChange={setTheme}
            onCharacterToggle={toggleCharacter}
            onUserIdentityChange={(id) => { identityPickedRef.current = true; setUserIdentityId(id); }}
            onHostPromptSave={(nextPrompt) => setHostPrompt(saveInterviewHostPrompt(nextPrompt))}
            onMemoryPromptSave={(nextPrompt) => setMemoryPrompt(saveInterviewMemoryPrompt(nextPrompt))}
            onBack={() => setScreen("home")}
            onStart={startInterview}
          />
        ) : screen === "interview" ? (
          <InterviewScreen
            theme={theme}
            characters={activeCharacters}
            messages={messages}
            phase={phase}
            pendingLabel={pendingLabel}
            userInput={userInput}
            error={error}
            canContinue={Boolean(resumeAction)}
            composeFailed={composeFailed}
            canWrap={messages.some((message) => message.role === "character")}
            maxCharacterTurns={maxCharacterTurns}
            scrollRef={scrollRef}
            onUserInputChange={setUserInput}
            onSubmitUserAnswer={submitUserAnswer}
            onContinue={continueInterview}
            onPause={pauseInterview}
            onWrap={() => userInput.trim() ? setConfirmWrap(true) : composeArticle()}
            onAbort={exitInterviewToHome}
          />
        ) : screen === "generating" ? (
          <GeneratingScreen
            theme={theme}
            issueNumber={nextIssueNumber}
            onBack={cancelGenerating} />
        ) : screen === "article" && activeIssue ? (
          <ArticleScreen
            issue={activeIssue}
            onBack={() => {
              setActiveIssue(null);
              resetDraft();
              setScreen("home");
            }}
          />
        ) : ready && (
          <HomeScreen
            issues={shownIssues}
            drafts={shownDrafts}
            nextIssueNumber={nextIssueNumber}
            scrollMemory={homeScrollRef}
            onClose={onClose}
            onNewIssue={() => setScreen("setup")}
            onOpenDraft={openDraft}
            onOpenIssue={(issue) => {
              setActiveIssue(issue);
              setScreen("article");
            }}
            onDeleteDraft={removeDraft}
            onDeleteIssue={removeIssue}
          />
        )}
        {screen === "interview" && wrapDialog.shown && (
          <DeleteDialog
            closing={wrapDialog.closing}
            title="還有話沒送出"
            message="現在結稿，輸入框裡的字不會放進這一期。"
            confirmLabel="直接結稿"
            cancelLabel="先不要"
            onCancel={() => setConfirmWrap(false)}
            onConfirm={() => { setConfirmWrap(false); void composeArticle(); }}
          />
        )}
    </div>
  );
}

function issueNo(value: number): string {
  return String(value || 1).padStart(2, "0");
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("zh-TW");
}

function Strip({ left, right }: { left: ReactNode; right?: ReactNode }) {
  return (
    <div className="interview-strip">
      <span>{left}</span>
      <SmallCaps>{right}</SmallCaps>
    </div>
  );
}

function getUserLabel(name?: string): string {
  return !name || name === "使用者" ? "你" : name;
}

/** 關掉彈窗、抽屜時多留一拍播離場；減少動態時立刻收掉 */
function useExit<T>(value: T | null): { shown: T | null; closing: boolean } {
  const [last, setLast] = useState<T | null>(value);
  useEffect(() => {
    if (value !== null) { setLast(value); return; }
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches || Boolean(document.querySelector('.phone-shell[data-ui-motion="off"]'));
    const timer = window.setTimeout(() => setLast(null), calm ? 0 : 200);
    return () => window.clearTimeout(timer);
  }, [value]);
  return { shown: value ?? last, closing: value === null && last !== null };
}

/** 內頁共用的開頭：期數、欄目、右側小字，下面一條細線，跟專訪內文同一種 */
function Opening({ caps, label, side }: { caps?: ReactNode; label: ReactNode; side?: ReactNode }) {
  return (
    <div className="interview-opening">
      {caps ? <SmallCaps>{caps}</SmallCaps> : null}
      <span>{label}</span>
      {side ? <time>{side}</time> : null}
    </div>
  );
}

function Avatar({ src, name }: { src?: string | null; name: string }) {
  return (
    <span className="interview-avatar" aria-hidden="true">
      {src ? <img src={src} alt="" loading="lazy" /> : Array.from(name.trim())[0] || "客"}
    </span>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="page-back-btn" aria-label={label} onClick={onClick}>{children}</button>;
}

/** 頁尾：左邊一行字，右邊細圈，和封面同一條線 */
function ActionBar({ label, icon, note, disabled, strong, onClick }: {
  label: string;
  icon: ReactNode;
  note?: string;
  disabled?: boolean;
  /** 實底：一定要先處理的那一顆 */
  strong?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="interview-action" data-strong={strong ? "" : undefined} disabled={disabled} onClick={onClick}>
      <span>{label}{note ? <small>{note}</small> : null}</span>
      <i aria-hidden="true">{icon}</i>
    </button>
  );
}

function DeleteDialog({ title, message, closing, confirmLabel = "刪除", cancelLabel = "取消", onCancel, onConfirm }: {
  confirmLabel?: string;
  cancelLabel?: string;
  closing: boolean;
  title: string;
  message: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="interview-dialog-wrap" data-closing={closing || undefined} onClick={onCancel}>
      <div className="interview-dialog" role="alertdialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <h2>{title}</h2>
        <p>{message}</p>
        <footer>
          <button type="button" onClick={onCancel}>{cancelLabel}</button>
          <button type="button" className="interview-danger" onClick={onConfirm}>{confirmLabel}</button>
        </footer>
      </div>
    </div>
  );
}

/** 照片還在畫面上時標題列、頁尾都透明；字捲到底下時才鋪回紙色。小螢幕、大字級時封面比畫面高，頁尾一開始就要有底 */
function useScrollState(ref: RefObject<HTMLDivElement | null>, photo: number, key?: unknown): string {
  const [state, setState] = useState("");
  useEffect(() => {
    const body = ref.current;
    if (!body) return;
    const tall = (body.querySelector<HTMLElement>(".interview-cover")?.offsetHeight ?? 0) > body.clientHeight + 1;
    const update = () => setState(`${tall || body.scrollTop > 4 ? "is-moved" : ""} ${body.scrollTop > body.clientWidth * photo ? "is-scrolled" : ""}`);
    update();
    body.addEventListener("scroll", update, { passive: true });
    return () => body.removeEventListener("scroll", update);
  }, [ref, photo, key]);
  return state;
}

const Wordmark = () => <span className="interview-wordmark" role="img" aria-label={INTERVIEW_MAGAZINE_TITLE}>{INTERVIEW_MAGAZINE_TITLE}</span>;

/** 封面用的垃圾桶：桶身往下收窄，照設計圖畫 */
const TaperedBin = () => (
  <svg width="15" height="17" viewBox="0 0 15 17" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M.6 3.6h13.8M4.9 3.4V1.6q0-.9.9-.9h3.4q.9 0 .9.9v1.8M2.2 5.6l.9 9.6q.1 1.1 1.2 1.1h6.4q1.1 0 1.2-1.1l.9-9.6M5.9 6.8l.3 6.5M9.1 6.8l-.3 6.5" />
  </svg>
);

const LongArrow = () => (
  <svg className="interview-long-arrow" width="35" height="12" viewBox="0 0 35 12" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M.6 6h33.2M28.4 1l5.4 5-5.4 5" />
  </svg>
);

/** 封面：上半是錄音室照片，下半靠左排刊頭、期數、標題、大引言、名單。首頁、排版中、翻頁動畫共用。 */
function CoverFace({ number, quote, theme, credits, intro = false, children }: {
  number: number;
  intro?: boolean;
  quote: { text: string; quoted: boolean; speaker: string };
  theme: string;
  credits: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="interview-cover" data-intro={intro || undefined}>
      <div className="interview-studio" aria-hidden="true" />
      <div className="interview-masthead"><Wordmark /></div>
      <div className="interview-cover-issue">
        <SmallCaps>ISSUE NO. {issueNo(number)}</SmallCaps>
        <span aria-hidden="true">/</span>
        <span>人物特寫</span>
      </div>
      <h2 data-long={theme.length > 15 ? "" : undefined}>{theme}</h2>
      <div className="interview-cover-quote">
        <CoverQuote text={quote.text} quoted={quote.quoted} />
        {quote.speaker ? <cite>{quote.speaker}</cite> : null}
      </div>
      <p className="interview-cover-credits">{credits}</p>
      {children}
    </section>
  );
}

/** 同一期的封面進場只播一次；出了新的一期才再播 */
let introPlayedFor = "";

function IssueCredits({ guests, user }: { guests: string; user?: string }) {
  return <>採訪 {INTERVIEW_MAGAZINE_HOST_NAME}，對談 {guests}{user ? `、${user}` : ""}。</>;
}

function HomeScreen({
  issues,
  drafts,
  nextIssueNumber,
  scrollMemory,
  onClose,
  onNewIssue,
  onOpenDraft,
  onOpenIssue,
  onDeleteDraft,
  onDeleteIssue,
}: {
  issues: InterviewIssue[];
  drafts: InterviewDraft[];
  nextIssueNumber: number;
  scrollMemory: RefObject<number>;
  onClose: () => void;
  onNewIssue: () => void;
  onOpenDraft: (draft: InterviewDraft) => void;
  onOpenIssue: (issue: InterviewIssue) => void;
  onDeleteDraft: (draftId: string) => void;
  onDeleteIssue: (issueId: string) => void;
}) {
  const [contentsOpen, setContentsOpen] = useState(false);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [pendingDeleteDraft, setPendingDeleteDraft] = useState<InterviewDraft | null>(null);
  const [pendingDeleteIssue, setPendingDeleteIssue] = useState<InterviewIssue | null>(null);
  const backIssuesRef = useRef<HTMLElement | null>(null);
  const homeBodyRef = useRef<HTMLDivElement | null>(null);
  const scrollState = useScrollState(homeBodyRef, 0.56, draftsOpen);
  const keepScroll = () => { scrollMemory.current = homeBodyRef.current?.scrollTop ?? 0; };
  useLayoutEffect(() => {
    if (draftsOpen || !homeBodyRef.current || !scrollMemory.current) return;
    homeBodyRef.current.scrollTop = scrollMemory.current;
    scrollMemory.current = 0;
  }, [draftsOpen, scrollMemory]);
  const drawer = useExit(contentsOpen ? true : null);
  const draftDialog = useExit(pendingDeleteDraft);
  const issueDialog = useExit(pendingDeleteIssue);
  const current = issues[0];
  const coverKey = current?.id ?? "empty";
  const [intro, setIntro] = useState(() => introPlayedFor !== coverKey);
  useEffect(() => {
    if (introPlayedFor !== coverKey) {
      introPlayedFor = coverKey;
      setIntro(true);
    }
    const timer = window.setTimeout(() => setIntro(false), 1800);
    return () => window.clearTimeout(timer);
  }, [coverKey]);
  const backIssues = issues.slice(1);
  const scrollToBackIssues = () => {
    const target = backIssuesRef.current;
    const body = target?.closest<HTMLElement>(".page-body");
    if (!target || !body) return;
    const top = target.getBoundingClientRect().top - body.getBoundingClientRect().top - (body.parentElement?.querySelector(".page-header")?.clientHeight ?? 0);
    body.scrollBy({ top, behavior: isCalm(body) ? "auto" : "smooth" });
  };

  return (
    <>
      {draftsOpen ? (
        <PageShell key="drafts" className="interview-inner" title={<Wordmark />} onBack={() => setDraftsOpen(false)}>
          <div className="interview-sheet">
            <Opening label="錄音室" side={`${drafts.length} 則`} />
            <CoverTitle text="未完成錄製" />
            <p className="interview-deck">{drafts.length === 0 ? "錄到一半離開的訪談，會留在這裡等你。" : "接著錄完，就能成刊。"}</p>
            {drafts.length === 0 ? <p className="interview-none">沒有未完成的錄製</p> : null}
            <ul className="interview-rows" hidden={drafts.length === 0}>
              {drafts.map((draft) => (
                <li key={draft.id}>
                  <button type="button" className="interview-row" onClick={() => onOpenDraft(draft)}>
                    <small className="interview-row-meta">
                      <span className="interview-state" data-state={draft.status}>{getDraftStatusText(draft.status)}</span>
                      <span>{formatDate(draft.updatedAt)}</span>
                    </small>
                    <strong>{draft.theme}</strong>
                    <span className="interview-row-text">
                      {draft.error || (draft.status === "error" ? "錄製途中斷了，可以從中斷的地方繼續。" : "錄製已儲存，可從目前位置繼續。")}
                    </span>
                    <small>{getDraftParticipantText(draft)}</small>
                    <small className="interview-row-foot">
                      <span>錄製 {draft.characterRounds} / {getMaxCharacterTurns(draft.characterIds.length)} 回</span>
                      <b>繼續 <ArrowRight size={15} strokeWidth={1.4} aria-hidden="true" /></b>
                    </small>
                  </button>
                  <button type="button" className="interview-trash" aria-label={`刪除未完成錄製：${draft.theme}`} onClick={() => setPendingDeleteDraft(draft)}>
                    <Trash2 size={17} strokeWidth={1.3} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </PageShell>
      ) : (
        <PageShell
          key="home"
          className={`interview-home ${intro ? "is-intro" : ""} ${scrollState}`}
          bodyRef={homeBodyRef}
          title={<Wordmark />}
          onBack={onClose}
          rightAction={<IconButton label="目錄" onClick={() => setContentsOpen(true)}><Menu size={20} strokeWidth={1.2} /></IconButton>}
          footer={(
            <footer className="interview-foot interview-home-foot">
              <button type="button" className="interview-foot-link" onClick={() => { keepScroll(); setDraftsOpen(true); }}>
                未完成錄製{drafts.length > 0 ? <em>{drafts.length}</em> : null}<ChevronRight size={16} strokeWidth={1.4} aria-hidden="true" />
              </button>
              {backIssues.length > 0 ? (
                <button type="button" className="interview-foot-link" onClick={scrollToBackIssues}>
                  往下看其他期<ChevronDown size={16} strokeWidth={1.3} aria-hidden="true" />
                </button>
              ) : null}
            </footer>
          )}
        >
          {current ? (
            <CoverFace
              key={current.id}
              intro={intro}
              number={current.issueNumber}
              quote={getIssueQuote(current)}
              theme={current.article.title?.trim() || current.theme}
              credits={<IssueCredits guests={getIssueGuestNames(current).join("、")} user={getUserLabel(current.userName)} />}
            >
              <div className="interview-read">
                <button type="button" onClick={() => onOpenIssue(current)}>
                  <span>閱讀專訪 <LongArrow /></span>
                </button>
                <button type="button" className="interview-trash" aria-label="刪除這期刊物" onClick={() => setPendingDeleteIssue(current)}>
                  <TaperedBin />
                </button>
                <button type="button" className="interview-new" aria-label="新的一期" onClick={onNewIssue}>
                  <i aria-hidden="true"><Plus size={12} strokeWidth={1.2} /></i>
                </button>
              </div>
            </CoverFace>
          ) : (
            <CoverFace
              intro={intro}
              number={nextIssueNumber}
              quote={{ text: `第${formatChineseOrdinalNumber(nextIssueNumber)}期，還在等他。`, quoted: false, speaker: "" }}
              theme="尚未出刊"
              credits={<IssueCredits guests="虛位以待" />}
            >
              <div className="interview-read">
                <button type="button" onClick={onNewIssue}>
                  <span>{`策劃第${formatChineseOrdinalNumber(nextIssueNumber)}期`} <LongArrow /></span>
                </button>
              </div>
            </CoverFace>
          )}

          {backIssues.length > 0 && (
            <section className="interview-sheet interview-back-issues" ref={backIssuesRef}>
              <Strip left="往期專訪" right={`${backIssues.length} 期`} />
              <ul className="interview-rows">
                {backIssues.map((issue) => (
                  <li key={issue.id}>
                    <button type="button" className="interview-row" onClick={() => { keepScroll(); onOpenIssue(issue); }}>
                      <small className="interview-row-meta">
                        <SmallCaps>NO. {issueNo(issue.issueNumber)}</SmallCaps>
                        <span>{issue.theme}</span>
                      </small>
                      <strong>{issue.article.title || issue.theme}</strong>
                      {issue.article.subtitle ? <span className="interview-row-text">{issue.article.subtitle}</span> : null}
                      <small>{getIssueParticipantText(issue)}</small>
                    </button>
                    <button type="button" className="interview-trash" aria-label={`刪除這期刊物：${issue.article.title || issue.theme}`} onClick={() => setPendingDeleteIssue(issue)}>
                      <Trash2 size={17} strokeWidth={1.3} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </PageShell>
      )}

      {drawer.shown && (
        <>
          <div className="interview-scrim" data-closing={drawer.closing || undefined} onClick={() => setContentsOpen(false)} />
          <aside className="interview-drawer" data-closing={drawer.closing || undefined} role="dialog" aria-modal="true" aria-label="目錄">
            <header>
              <h2>目錄</h2>
              <IconButton label="關閉" onClick={() => setContentsOpen(false)}><X size={21} strokeWidth={1.3} /></IconButton>
            </header>
            <div className="interview-drawer-body">
              <p className="interview-about">{APP_PLAIN_DESCRIPTIONS.interview_magazine}</p>
              <button type="button" className="interview-drawer-link" onClick={onNewIssue}>
                新的一期<SmallCaps>{`NO. ${issueNo(nextIssueNumber)}`}</SmallCaps>
              </button>
              <button type="button" className="interview-drawer-link" onClick={() => { setContentsOpen(false); keepScroll(); setDraftsOpen(true); }}>
                未完成錄製<SmallCaps>{drafts.length} 則</SmallCaps>
              </button>
              <Strip left="各期專訪" right={`${issues.length} 期`} />
              {issues.length === 0 ? <p className="interview-none">還沒有往期專訪</p> : null}
              {issues.map((issue) => (
                <button type="button" key={issue.id} className="interview-drawer-issue" onClick={() => { setContentsOpen(false); keepScroll(); onOpenIssue(issue); }}>
                  <SmallCaps>{issueNo(issue.issueNumber)}</SmallCaps>
                  <span>
                    <strong>{issue.article.title || issue.theme}</strong>
                    <small>{issue.theme}</small>
                    <small>{getIssueParticipantText(issue)}</small>
                  </span>
                </button>
              ))}
            </div>
          </aside>
        </>
      )}

      {draftDialog.shown && (
        <DeleteDialog
          closing={draftDialog.closing}
          title="刪除未完成錄製？"
          message={`「${draftDialog.shown.theme}」的採訪草稿將被移除，已有實錄不會成刊。`}
          onCancel={() => setPendingDeleteDraft(null)}
          onConfirm={() => { if (!pendingDeleteDraft) return; onDeleteDraft(pendingDeleteDraft.id); setPendingDeleteDraft(null); }}
        />
      )}

      {issueDialog.shown && (
        <DeleteDialog
          closing={issueDialog.closing}
          title="刪除這期刊物？"
          message={`《${issueDialog.shown.article.title || issueDialog.shown.theme}》將從往期中移除，刪除後無法恢復。`}
          onCancel={() => setPendingDeleteIssue(null)}
          onConfirm={() => { if (!pendingDeleteIssue) return; onDeleteIssue(pendingDeleteIssue.id); setPendingDeleteIssue(null); }}
        />
      )}
    </>
  );
}

function SetupScreen({
  issueNumber,
  characters,
  allHidden,
  selectedCharacterIds,
  userIdentities,
  selectedUserIdentityId,
  theme,
  hostPrompt,
  memoryPrompt,
  onThemeChange,
  onCharacterToggle,
  onUserIdentityChange,
  onHostPromptSave,
  onMemoryPromptSave,
  onBack,
  onStart,
}: {
  issueNumber: number;
  characters: Character[];
  allHidden: boolean;
  selectedCharacterIds: string[];
  userIdentities: UserIdentity[];
  selectedUserIdentityId: string;
  theme: string;
  hostPrompt: string;
  memoryPrompt: string;
  onThemeChange: (value: string) => void;
  onCharacterToggle: (value: string) => void;
  onUserIdentityChange: (value: string) => void;
  onHostPromptSave: (value: string) => void;
  onMemoryPromptSave: (value: string) => void;
  onBack: () => void;
  onStart: () => void;
}) {
  const [promptEditorOpen, setPromptEditorOpen] = useState(false);
  // 這一頁按過的優先（還沒選嘉賓也能先選）；沒按過就看第一位嘉賓上次選的
  const [pickedStyle, setPickedStyle] = useState("");
  const style = pickedStyle || (selectedCharacterIds[0] ? savedAppStyle("interview", selectedCharacterIds[0]).id : appStyle("interview", undefined).id);
  const [draftHostPrompt, setDraftHostPrompt] = useState(hostPrompt);
  const [draftMemoryPrompt, setDraftMemoryPrompt] = useState(memoryPrompt);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const discardDialog = useExit(confirmDiscard ? true : null);
  const promptsDirty = draftHostPrompt !== hostPrompt || draftMemoryPrompt !== memoryPrompt;
  const ready = characters.length > 0 && selectedCharacterIds.length > 0 && theme.trim().length > 0;
  const missing = selectedCharacterIds.length === 0 ? "先選一位嘉賓" : !theme.trim() ? "先寫下主題" : undefined;

  if (promptEditorOpen) {
    return (
      <>
      <PageShell
        className="interview-inner"
        title={<Wordmark />}
        onBack={() => { if (promptsDirty) setConfirmDiscard(true); else setPromptEditorOpen(false); }}
        footer={(
          <footer className="interview-foot">
            <ActionBar
              label="儲存設定"
              icon={<Check size={17} strokeWidth={1.6} />}
              onClick={() => { onHostPromptSave(draftHostPrompt); onMemoryPromptSave(draftMemoryPrompt); setPromptEditorOpen(false); }}
            />
          </footer>
        )}
      >
        <div className="interview-sheet interview-prompts">
          <div>
            <Opening label="編輯台" />
            <CoverTitle text="提示詞設定" />
            <p className="interview-deck">主持人怎麼問、專訪怎麼留進記憶，都在這裡改。</p>
          </div>
          <label>
            <span>主持人設定</span>
            <textarea value={draftHostPrompt} onChange={(e) => setDraftHostPrompt(e.target.value)} />
          </label>
          <label>
            <span>短期記憶</span>
            <textarea value={draftMemoryPrompt} onChange={(e) => setDraftMemoryPrompt(e.target.value)} />
          </label>
        </div>
      </PageShell>
      {discardDialog.shown && (
        <DeleteDialog
          closing={discardDialog.closing}
          title="確定要放棄編輯嗎？"
          message="改過的內容還沒儲存，離開後就沒有了。"
          confirmLabel="放棄更改"
          cancelLabel="繼續編輯"
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={() => { setConfirmDiscard(false); setPromptEditorOpen(false); }}
        />
      )}
      </>
    );
  }

  return (
    <PageShell
      className="interview-inner"
      title={<Wordmark />}
      onBack={onBack}
      rightAction={(
        <IconButton label="提示詞設定" onClick={() => { setDraftHostPrompt(hostPrompt); setDraftMemoryPrompt(memoryPrompt); setPromptEditorOpen(true); }}>
          <PencilLine size={19} strokeWidth={1.3} />
        </IconButton>
      )}
      footer={(
        <footer className="interview-foot">
          {allHidden
            ? <ActionBar label="去設定" note="嘉賓都隱藏了，到「角色顯示」打開" icon={<ChevronRight size={18} strokeWidth={1.3} />} onClick={() => { parkedPlan = { theme }; goAndComeBack("settings", "characterView"); }} />
            : characters.length === 0
            ? <ActionBar label="前往角色" note="要先有一位受訪嘉賓" icon={<ChevronRight size={18} strokeWidth={1.3} />} onClick={() => { parkedPlan = { theme }; goAndComeBack("characters"); }} />
            : <ActionBar label="開始錄製" note={missing} icon={<Mic size={16} strokeWidth={1.5} />} disabled={!ready} onClick={() => { if (pickedStyle) saveAppStyle("interview", selectedCharacterIds, pickedStyle); onStart(); }} />}
        </footer>
      )}
    >
      <div className="interview-sheet interview-plan">
        <Opening caps={`ISSUE NO. ${issueNo(issueNumber)}`} label="人物特寫" />
        <CoverTitle text="策劃本期專訪" />

        <section>
          <h2>本期主題</h2>
          <input
            className="interview-theme-input"
            aria-label="本期主題"
            value={theme}
            onChange={(e) => onThemeChange(e.target.value)}
            placeholder="這一期，想和他聊什麼"
          />
          <div className="interview-topics">
            {THEME_CHIPS.map((chip) => (
              <button type="button" key={chip} aria-pressed={theme === chip} onClick={() => onThemeChange(chip)}>{chip}</button>
            ))}
          </div>
        </section>

        <section>
          <h2>聊法</h2>
          <StyleChoice app="interview" className="interview-topics" value={style} onChange={(id) => { if (selectedCharacterIds.length) saveAppStyle("interview", selectedCharacterIds, id); setPickedStyle(id); }} />
        </section>

        <section>
          <h2>共同受訪身分</h2>
          <div className="interview-select">
            <select aria-label="共同受訪身分" value={selectedUserIdentityId} onChange={(e) => onUserIdentityChange(e.target.value)}>
              {userIdentities.length === 0 ? (
                <option value="">未綁定身分</option>
              ) : userIdentities.map((id) => (
                <option key={id.id} value={id.id}>{id.name}</option>
              ))}
            </select>
            <ChevronDown size={18} strokeWidth={1.3} aria-hidden="true" />
          </div>
        </section>

        <section>
          <h2>受訪嘉賓<small>已選 {selectedCharacterIds.length} 位</small></h2>
          {characters.length === 0 && !allHidden ? <p className="interview-none">還沒有角色，建好一位再回來接著選。</p> : null}
          <div className="interview-roster">
            {characters.map((character) => {
              const active = selectedCharacterIds.includes(character.id);
              return (
                <button type="button" key={character.id} aria-pressed={active} onClick={() => onCharacterToggle(character.id)}>
                  <Avatar src={character.avatar} name={character.name} />
                  <span>
                    <strong>{character.name}</strong>
                    <small>{character.personality || character.persona || "嘉賓"}</small>
                  </span>
                  <i aria-hidden="true">{active ? <Check size={13} strokeWidth={2} /> : null}</i>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </PageShell>
  );
}

const PHASE_TITLES: Record<InterviewPhase, string> = {
  opening: "錄製中",
  host: "錄製中",
  character: "錄製中",
  user: "錄製中",
  paused: "已暫停",
  done: "錄製完成",
  error: "錄製中斷",
};

function InterviewScreen({
  theme,
  characters,
  messages,
  phase,
  pendingLabel,
  userInput,
  error,
  canContinue,
  composeFailed,
  canWrap,
  maxCharacterTurns,
  scrollRef,
  onUserInputChange,
  onSubmitUserAnswer,
  onContinue,
  onPause,
  onWrap,
  onAbort,
}: {
  theme: string;
  characters: Character[];
  messages: InterviewMessage[];
  phase: InterviewPhase;
  pendingLabel: string;
  userInput: string;
  error: string;
  canContinue: boolean;
  composeFailed: boolean;
  canWrap: boolean;
  maxCharacterTurns: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  onUserInputChange: (value: string) => void;
  onSubmitUserAnswer: () => void;
  onContinue: () => void;
  onPause: () => void;
  onWrap: () => void;
  onAbort: () => void;
}) {
  const characterById = useMemo(
    () => Object.fromEntries(characters.map((c) => [c.id, c])) as Record<string, Character | undefined>,
    [characters],
  );
  const guestLabel = characters.map((c) => c.name).join("、") || "嘉賓";
  const turns = messages.filter((m) => m.role === "character").length;
  const scrollState = useScrollState(scrollRef, 0.32);
  const live = phase === "opening" || phase === "host" || phase === "character" || phase === "user";

  return (
    <PageShell
      className={`interview-reading interview-recording ${scrollState}`}
      title={<Wordmark />}
      leftAction={<IconButton label="離開錄製" onClick={onAbort}><X size={22} strokeWidth={1.3} /></IconButton>}
      bodyRef={scrollRef}
      footer={(
        <footer
          className="interview-foot"
          key={live && phase !== "user" ? "live" : phase}
          /* 打字時按按鈕不搶走輸入框的焦點：一失焦底部留白會變回來，按鈕往上跳，這一下就按空了 */
          onMouseDown={(e) => { if ((e.target as Element).tagName !== "TEXTAREA") e.preventDefault(); }}
        >
          {phase === "user" ? (
            <>
              <div className="interview-reply-box">
                <textarea
                  rows={1}
                  aria-label="你的回應"
                  value={userInput}
                  onChange={(e) => onUserInputChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      onSubmitUserAnswer();
                    }
                  }}
                  placeholder="輪到你說了"
                />
                <button type="button" className="interview-new" disabled={!userInput.trim()} aria-label="傳送回應" onClick={onSubmitUserAnswer}>
                  <i aria-hidden="true"><ArrowUp size={18} strokeWidth={1.5} /></i>
                </button>
              </div>
              {canWrap && <button type="button" className="interview-quiet" onClick={onWrap}>提前結稿</button>}
            </>
          ) : phase === "done" ? (
            <ActionBar label="結稿成刊" icon={<ArrowRight size={18} strokeWidth={1.5} />} onClick={onWrap} />
          ) : phase === "error" && canWrap && (composeFailed || !canContinue) ? (
            <>
              <ActionBar strong label="重試出刊" icon={<RotateCcw size={16} strokeWidth={1.5} />} onClick={onWrap} />
              {canContinue ? <button type="button" className="interview-quiet" onClick={onContinue}>回去繼續錄製</button> : null}
            </>
          ) : phase === "paused" || phase === "error" ? (
            <>
              {phase === "paused" || canContinue ? (
                <ActionBar label="繼續錄製" icon={<Mic size={16} strokeWidth={1.5} />} onClick={onContinue} />
              ) : null}
              {canWrap ? <button type="button" className="interview-quiet" onClick={onWrap}>保留實錄並成刊</button> : null}
            </>
          ) : (
            <div className="interview-live">
              <span>{pendingLabel || "準備中"}<span className="interview-meter" aria-hidden="true"><i /><i /><i /><i /><i /></span></span>
              <button type="button" className="interview-new" onClick={onPause} aria-label="暫停錄製" title="暫停錄製">
                <i aria-hidden="true"><Pause size={15} strokeWidth={1.6} /></i>
              </button>
            </div>
          )}
        </footer>
      )}
    >
      <div className="interview-sheet interview-session">
        <div className="interview-studio" aria-hidden="true" />
        <Opening
          label={<span className="interview-phase" key={PHASE_TITLES[phase]} role="status"><i className="interview-lamp" data-live={live ? "" : undefined} aria-hidden="true" />{composeFailed && phase === "error" ? "出刊失敗" : PHASE_TITLES[phase]}</span>}
          side={`第 ${turns} 回／共 ${maxCharacterTurns} 回`}
        />
        <CoverTitle text={theme} />

        <p className="interview-session-credits"><IssueCredits guests={guestLabel} user="你" /></p>

        <div className="interview-script">
          {messages.map((message) => {
            if (message.role === "host") {
              const aside = message.kind === "intro" || message.kind === "outro";
              return (
                <div key={message.id} className="interview-line" data-role={aside ? "aside" : "host"}>
                  {aside ? null : (
                    <small>
                      {INTERVIEW_MAGAZINE_HOST_NAME}
                      {message.kind === "question" ? <span>問 {message.target === "user" ? "你" : message.targetCharacterName || "嘉賓"}</span> : null}
                    </small>
                  )}
                  <p>{message.content}</p>
                </div>
              );
            }
            if (message.role === "user") {
              return (
                <div key={message.id} className="interview-line" data-role="user">
                  <small>你</small>
                  <p>{message.content}</p>
                </div>
              );
            }
            const speaker = message.speakerCharacterId ? characterById[message.speakerCharacterId] : characters[0];
            const speakerName = message.speakerName || speaker?.name || guestLabel;
            return (
              <div key={message.id} className="interview-line" data-role="guest">
                <Avatar src={speaker?.avatar} name={speakerName} />
                <div>
                  <small>{speakerName}</small>
                  <p>{message.content}</p>
                </div>
              </div>
            );
          })}

          {phase === "paused" && <p className="interview-notice">錄製先停在這裡。按「繼續錄製」，從中斷的位置接著說。</p>}
          {phase !== "error" && error ? <p className="interview-notice" role="status">{error}</p> : null}
          {phase === "error" && (
            <div className="interview-notice" data-tone="error" role="alert">
              <strong>{composeFailed ? "出刊失敗" : "錄製中斷"}</strong>
              <p>{error}</p>
            </div>
          )}
        </div>
      </div>
    </PageShell>
  );
}

function GeneratingScreen({ theme, issueNumber, onBack }: { theme: string; issueNumber: number; onBack: () => void }) {
  return (
    <PageShell
      className="interview-home interview-press"
      title={<Wordmark />}
      onBack={onBack}
      footer={(
        <footer className="interview-foot interview-home-foot">
          <button type="button" className="interview-foot-link" onClick={onBack}>取消排版</button>
        </footer>
      )}
    >
      <CoverFace
        number={issueNumber}
        quote={{ text: "正在排版，請稍候。", quoted: false, speaker: "" }}
        theme={theme || "這一期正在成形"}
        credits="實錄正在整理成刊，印好就會翻開。"
      >
        <div className="interview-press-line" role="status" aria-label="排版中" />
      </CoverFace>
    </PageShell>
  );
}

function ArticleScreen({
  issue,
  onBack,
}: {
  issue: InterviewIssue;
  onBack: () => void;
}) {
  const guestNames = getIssueGuestNames(issue);
  const guestLabel = guestNames.join("、") || issue.characterName;
  const title = issue.article.title || issue.theme;
  const guests = issue.guestSnapshots?.length
    ? issue.guestSnapshots.map((guest) => ({ id: guest.characterId, name: guest.characterName, avatar: guest.characterSnapshot?.avatar }))
    : [{ id: issue.characterId, name: issue.characterName, avatar: issue.characterSnapshot?.avatar }];
  const quote = getIssueQuote(issue);
  const qa = issue.article.qa ?? [];
  // 正文存成一整段字串的刊物也要翻得開
  const paragraphs = ([] as string[]).concat(issue.article.body ?? []).filter((p) => typeof p === "string");
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const scrollState = useScrollState(bodyRef, 0.48);

  return (
    <>
      <PageShell title={<Wordmark />} onBack={onBack} bodyRef={bodyRef} className={`interview-reading ${scrollState}`}>
        <article className="interview-sheet interview-article">
          <div className="interview-studio" aria-hidden="true" />
          <Opening caps={`ISSUE NO. ${issueNo(issue.issueNumber)}`} label="人物特寫" side={formatDate(issue.createdAt)} />
          <CoverTitle as="h1" text={title} />
          {issue.article.subtitle ? <Deck text={issue.article.subtitle} /> : null}

          <div className="interview-credits">
            <span className="interview-faces">{guests.slice(0, 4).map((guest) => <Avatar key={guest.id} src={guest.avatar} name={guest.name} />)}</span>
            <span>
              <strong><IssueCredits guests={guestLabel} user={getUserLabel(issue.userName)} /></strong>
              <small>本期主題　{issue.theme}</small>
            </span>
          </div>

          <div className="interview-prose">
            {paragraphs.map((p, i) => <p key={i}>{p}</p>)}
          </div>

          {(issue.article.pullQuote || quote.quoted) && (
            <blockquote>
              <CoverQuote text={quote.text} quoted={quote.quoted} full />
              {quote.quoted ? <cite>{quote.speaker}</cite> : null}
            </blockquote>
          )}

          {qa.length > 0 && (
            <section className="interview-qa">
              <Strip left="快問快答" right="Q & A" />
              {qa.map((item, i) => (
                <dl key={i}>
                  <dt>{item.q}</dt>
                  <dd>{item.a}</dd>
                </dl>
              ))}
            </section>
          )}

          <details>
            <summary>原始訪談實錄<ChevronRight size={17} strokeWidth={1.3} aria-hidden="true" /></summary>
            <pre>{formatInterviewTranscript(issue.transcript, issue.characterName, issue.userName, getIssueCharacterNameMap(issue))}</pre>
          </details>

          <p className="interview-end">PRESENCE</p>
        </article>
      </PageShell>
      {/* 打開時封面往左翻開 */}
      <div className="interview-leaf interview-home" aria-hidden="true">
        <div className="page-header">
          <div className="page-header-safe-area" />
          <div className="page-header-content"><span /><span className="page-title"><Wordmark /></span><span /></div>
        </div>
        <CoverFace
          number={issue.issueNumber}
          quote={getIssueQuote(issue)}
          theme={title}
          credits={<IssueCredits guests={guestLabel} user={getUserLabel(issue.userName)} />}
        >
          <div className="interview-read"><button type="button" tabIndex={-1} disabled><span>閱讀專訪 <LongArrow /></span></button></div>
        </CoverFace>
        <div className="interview-foot interview-home-foot"><span className="interview-foot-link">未完成錄製</span></div>
      </div>
    </>
  );
}

export default InterviewMagazineApp;
