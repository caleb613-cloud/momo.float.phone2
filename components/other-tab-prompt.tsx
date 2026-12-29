"use client";

import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/modal";
import { isOtherTabWriting, setOtherTabPrompt } from "@/lib/generation-runs";

const CHECK_MS = 2000;
type Ask = { key: string; answer: (resend: boolean) => void };

/** 別的分頁正在寫同一件事：預設等它寫完（只看進度，不送出），要另外送一次得自己按，並先說會多算一次。 */
export function OtherTabPromptHost() {
  const [asks, setAsks] = useState<Ask[]>([]);
  const [writing, setWriting] = useState(true);
  const current = asks[0];
  const pendingRef = useRef(new Set<Ask>());

  useEffect(() => {
    const pending = pendingRef.current;
    setOtherTabPrompt(nextKey => new Promise(resolve => {
      const ask: Ask = { key: nextKey, answer: resend => { pending.delete(ask); resolve(resend); } };
      pending.add(ask);
      setAsks(prev => [...prev, ask]);
    }));
    return () => {
      setOtherTabPrompt(null);
      // 視窗收掉了就當作不再送一次，不讓呼叫端一直等
      pending.forEach(ask => ask.answer(false));
    };
  }, []);

  useEffect(() => {
    if (!current) return;
    let live = true;
    setWriting(true);
    const timer = window.setInterval(() => {
      void isOtherTabWriting(current.key).then(next => { if (live) setWriting(next); });
    }, CHECK_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, [current]);

  if (!current) return null;
  const answer = (resend: boolean) => {
    current.answer(resend);
    setAsks(prev => prev.filter(ask => ask !== current));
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
