"use client";

import { useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/ui/modal";
import { isOtherTabWriting, setOtherTabPrompt } from "@/lib/generation-runs";

const CHECK_MS = 2000;
type Ask = { key: string; answer: (resend: boolean) => void };

/** 別的分頁正在寫同一件事：預設等它寫完（只看進度，不送出），要另外送一次得自己按，並先說會多算一次。 */
export function OtherTabPromptHost() {
  const [asks, setAsks] = useState<Ask[]>([]);
  const [writing, setWriting] = useState(true);
  const current = asks[0];
  const key = current?.key;

  useEffect(() => {
    setOtherTabPrompt(nextKey => new Promise(resolve => setAsks(prev => [...prev, { key: nextKey, answer: resolve }])));
    return () => setOtherTabPrompt(null);
  }, []);

  useEffect(() => {
    if (!key) return;
    setWriting(true);
    const timer = window.setInterval(() => { void isOtherTabWriting(key).then(setWriting); }, CHECK_MS);
    return () => window.clearInterval(timer);
  }, [key]);

  if (!current) return null;
  const answer = (resend: boolean) => {
    current.answer(resend);
    setAsks(prev => prev.slice(1));
  };
  return (
    <ConfirmDialog
      title={writing ? "另一個分頁正在寫" : "另一個分頁寫完了"}
      message={writing
        ? "等它寫完就好，不會多算次數。在這裡再送一次，會另外多算一次 API 次數，內容也可能重複。"
        : "回到那個分頁，或重新整理這一頁就看得到。在這裡再送一次，會另外多算一次 API 次數。"}
      confirmLabel={writing ? "等它寫完" : "知道了"}
      cancelLabel=""
      extraAction={{ label: "再送一次（多算一次）", onClick: () => answer(true) }}
      onConfirm={() => answer(false)}
      onCancel={() => answer(false)}
    />
  );
}
