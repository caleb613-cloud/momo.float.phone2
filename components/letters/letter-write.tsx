// components/letters/letter-write.tsx — 寫一封信：我寫慢信給他，或請他寫一封給未來的我。
// 請他寫信同一個角色同時只跑一次；還沒寄出的字離開也留著。
"use client";

import { useEffect, useRef, useState } from "react";
import {
  SLOW_LETTER_DEFAULT_DELAY, SLOW_LETTER_DELAYS, SLOW_LETTER_MAX_CHARS,
  letterArrivalDay, localDateString, sendSlowLetter, writeFutureLetter,
} from "@/lib/future-letters";
import { isGenerationRunning, runGenerationOnce } from "@/lib/generation-runs";
import { useGenerationFailure, useGenerationRunning } from "@/lib/use-generation-running";
import { HisLetterDays, HisLettersToggle } from "./his-letters-toggle";
import { giveBackInput, takeRecoveredInput } from "@/lib/generation-journal";
import { takePageDraft, useDraftOnHide } from "@/lib/use-page-draft";

/** 封好的那封：誰寫的、哪天到 */
export type SealedLetter = { mode: "mine" | "his"; characterId: string; date: string; /** 他寫的那封 */ letterId?: string };

/** 選好的天數跟沒寄出的字一起留著：切到別人再回來不會變回預設 */
const keptDays = new Map<string, number>();

export function LetterWrite({ characterId, name, initialMode = "mine", onSealed }: {
  characterId: string;
  name: string;
  initialMode?: SealedLetter["mode"];
  onSealed: (sealed: SealedLetter) => void;
}) {
  const [mode, setMode] = useState(initialMode);
  const [note, setNote] = useState("");
  const [body, setBody] = useState("");
  const [days, setDays] = useState<number>(() => keptDays.get(characterId) ?? SLOW_LETTER_DEFAULT_DELAY);
  const pickDays = (next: number) => { keptDays.set(characterId, next); setDays(next); };
  const [sendError, setSendError] = useState("");
  const [error, setError] = useState("");
  const runKey = `letter:${characterId}`;
  const slowKey = `slow-letter:${characterId}`;
  const writing = useGenerationRunning(runKey);

  // 他寫信要等一陣子：寫好時人已經離開這頁，就不要把畫面拉走
  const here = useRef(true);
  const modeNow = useRef(mode);
  modeNow.current = mode;
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  // 還沒寄出的字留著：切到別的角色、離開再回來都還在
  const typed = useRef({ note, body });
  typed.current = { note, body };
  // App 被收掉或重新整理也留著；送出中的那句由重送的紀錄管
  useDraftOnHide(runKey, writing ? "" : note);
  useDraftOnHide(slowKey, body);
  useEffect(() => {
    if (writing) return; // 還在寫：等有結果再說，寫成的那句不用放回來
    const saved = takeRecoveredInput(runKey) || takePageDraft(runKey);
    if (saved) setNote(current => current || saved);
  }, [runKey, writing]);
  useEffect(() => {
    const saved = takeRecoveredInput(slowKey) || takePageDraft(slowKey);
    if (saved) setBody(current => current || saved);
    return () => {
      if (typed.current.note.trim()) giveBackInput(runKey, typed.current.note);
      if (typed.current.body.trim()) giveBackInput(slowKey, typed.current.body);
    };
  }, [runKey, slowKey]);
  useGenerationFailure(runKey, setError);

  const askHim = async () => {
    if (isGenerationRunning(runKey)) return;
    setError("");
    try {
      const result = await runGenerationOnce(runKey, async () => {
        const written = await writeFutureLetter(characterId, note);
        if (!written.ok) throw new Error(written.error);
        // 信收好了：離開時收著的那句也不用再放回來
        takeRecoveredInput(runKey);
        return written;
      });
      setNote("");
      typed.current.note = "";
      // 切去寫自己的信了：也不拉走
      if (here.current && modeNow.current === "his") onSealed({ mode: "his", characterId, date: letterArrivalDay(result.letter), letterId: result.letter.id });
    } catch (err) {
      setError(err instanceof Error ? err.message : "這次沒寫成，晚點再試");
    }
  };

  const send = () => {
    setSendError("");
    const result = sendSlowLetter(characterId, body, days);
    if (result.ok) {
      setBody("");
      typed.current.body = "";
      keptDays.delete(characterId);
      onSealed({ mode: "mine", characterId, date: letterArrivalDay(result.letter) });
    } else {
      setSendError(result.error);
    }
  };

  const today = localDateString();

  return (
    <div className="letters-write">
      <div className="letters-tabs" role="tablist" aria-label="誰來寫">
        <button type="button" role="tab" aria-selected={mode === "mine"} onClick={() => setMode("mine")}><span>我寫給他</span></button>
        <button type="button" role="tab" aria-selected={mode === "his"} onClick={() => setMode("his")}><span>請他寫給我</span></button>
      </div>

      {mode === "mine" ? (
        <>
          <div className="letter-sheet">
            <time className="letter-pen-date" dateTime={today}>{today.replace(/-/g, ".")}</time>
            <p className="letter-title">給{name}</p>
            <textarea
              className="letters-paper-input"
              aria-label="信的內容"
              value={body}
              maxLength={SLOW_LETTER_MAX_CHARS}
              placeholder="想慢慢說給他聽的話"
              onChange={e => setBody(e.target.value)}
            />
          </div>
          <div className="letters-days" role="radiogroup" aria-label="幾天後送到">
            <span>幾天後送到</span>
            {SLOW_LETTER_DELAYS.map(d => (
              <button key={d} type="button" role="radio" aria-checked={days === d} onClick={() => pickDays(d)}><span>{d} 天</span></button>
            ))}
          </div>
          <p className="letters-hint">送到後他會回信，用 1 次 API</p>
          {sendError && <p className="letters-error" role="alert">{sendError}</p>}
          <button type="button" className="letter-pill" disabled={!body.trim()} onClick={send}>寄出</button>
        </>
      ) : (
        <>
          <div className="letter-sheet letters-ask">
            <p className="letter-title">請{name}寫一封給未來的信</p>
            <p className="letters-hint">他挑日子，那天早上或中午寄到，用 1 次 API</p>
            <textarea
              className="letters-paper-input"
              aria-label="想跟他說的話"
              value={note}
              maxLength={200}
              disabled={writing}
              placeholder="想跟他說的話（選填）"
              onChange={e => setNote(e.target.value)}
            />
          </div>
          {error && <p className="letters-error" role="alert">{error}</p>}
          <button type="button" className="letter-pill" disabled={writing} onClick={() => void askHim()}>{writing ? "寫信中…" : "請他寫"}</button>
          <div className="letters-auto">
            <div>他會主動寫信給你<small>跟著回覆一起寫，不多用 API</small><small><HisLetterDays characterId={characterId} /></small></div>
            <HisLettersToggle characterId={characterId} />
          </div>
        </>
      )}
    </div>
  );
}
