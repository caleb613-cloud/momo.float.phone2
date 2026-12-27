"use client";

import { useEffect, useState } from "react";
import { Toggle } from "@/components/ui/form";
import { FUTURE_LETTERS_UPDATED_EVENT } from "@/lib/future-letters";
import { isHisLettersOn, setHisLettersOn } from "@/lib/his-letters";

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
