"use client";

import { useEffect, useState } from "react";
import { Toggle } from "@/components/ui/form";
import { FUTURE_LETTERS_UPDATED_EVENT } from "@/lib/future-letters";
import { NumberField } from "@/components/settings/number-field";
import { HIS_LETTER_DAYS_MAX, getHisLetterDays, isHisLettersOn, setHisLetterDays, setHisLettersOn } from "@/lib/his-letters";

/** 「他會主動寫信給你」的開關：聊天資訊和時光信各放一個，存的是同一份，一邊改另一邊跟著變。 */
export function HisLettersToggle({ characterId }: { characterId: string }) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const refresh = () => setOn(isHisLettersOn(characterId));
    refresh();
    window.addEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
  }, [characterId]);
  return <Toggle checked={on} onChange={next => setHisLettersOn(characterId, next)} label="他會主動寫信給你" />;
}

/** 「至少隔 ＿ 天」：跟開關、自動用 API 頁同一份；關著的時候不顯示 */
export function HisLetterDays({ characterId }: { characterId: string }) {
  const [days, setDays] = useState(0);
  useEffect(() => {
    const refresh = () => setDays(isHisLettersOn(characterId) ? getHisLetterDays(characterId) : 0);
    refresh();
    window.addEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
  }, [characterId]);
  if (!days) return null;
  return (
    <label className="his-letter-days">
      至少隔<NumberField key={characterId} integer value={days} min={1} max={HIS_LETTER_DAYS_MAX} unit="天" onCommit={next => setHisLetterDays(characterId, next)} />天（可填 1 到 {HIS_LETTER_DAYS_MAX}）
    </label>
  );
}
