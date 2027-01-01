"use client";

// components/letters/letter-finish.tsx — 他的信停在半路：說一聲，按「接著寫」才接在同一封後面（信封好了那頁和信裡共用）
import { useState } from "react";
import { ErrorText } from "@/components/ui/error-text";
import { finishLetter, finishSlowLetterReply, isLetterCut, isLetterReplyCut, isUserLetter, letterFinishRunKey, letterReplyRunKey, type FutureLetter } from "@/lib/future-letters";
import { useGenerationRunning } from "@/lib/use-generation-running";

export function LetterFinish({ letter }: { letter: FutureLetter }) {
  const reply = isUserLetter(letter);
  const running = useGenerationRunning(reply ? letterReplyRunKey(letter.id) : letterFinishRunKey(letter.id));
  const [error, setError] = useState("");
  const writing = running && !!(reply ? letter.replyCut : letter.cut);
  if (!writing && !(reply ? isLetterReplyCut(letter) : isLetterCut(letter))) return null;
  const go = async () => {
    setError("");
    try { await (reply ? finishSlowLetterReply(letter.id) : finishLetter(letter.id)); }
    catch (err) { setError(err instanceof Error ? err.message : "這次沒寫成，再試一次"); }
  };
  return (
    <div className="letter-finish">
      <p className="letters-when">信停在半路，還沒寫完</p>
      <button type="button" className="letter-link" disabled={writing} onClick={() => void go()}><span>{writing ? "正在寫…" : "接著寫"}</span></button>
      {error && <p className="letters-error" role="alert"><ErrorText text={error} /></p>}
    </div>
  );
}
