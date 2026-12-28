"use client";

import { useEffect, useState } from "react";
import { UNSAVED_CHANGED_EVENT, WRITES_BUSY_EVENT, hasBusyWrites, stuckWrites } from "@/lib/durable-table";
import type { StorageFailureKind } from "@/lib/storage-health";

const STUCK: Record<StorageFailureKind, string> = {
  full: "手機空間滿了，剛才的還沒存好。到「設定 › 資料管理」清掉用不到的圖片，會自動補存",
  unavailable: "剛才的還沒存進手機，正在重試。如果開了兩個 Float，先關掉另一個",
  other: "剛才的還沒存進手機，正在重試。如果開了兩個 Float，先關掉另一個",
};

/** 一大批資料還在寫、或補寫過還是存不進去的時候，畫面上方留一行字；存好就消失。iPhone 不會在離開前先問，只能靠這行。平常傳訊息不會出現。 */
export function SavingGuard() {
  const [show, setShow] = useState("");
  useEffect(() => {
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      const stuck = stuckWrites();
      if (stuck) { setShow(STUCK[stuck]); return; }
      if (!hasBusyWrites()) { setShow(""); return; }
      // 一下子就寫完的不閃
      timer = window.setTimeout(() => setShow(hasBusyWrites() ? "還在存，先別關掉" : ""), 500);
    };
    check();
    const events = [WRITES_BUSY_EVENT, UNSAVED_CHANGED_EVENT];
    events.forEach(name => window.addEventListener(name, check));
    return () => { window.clearTimeout(timer); events.forEach(name => window.removeEventListener(name, check)); };
  }, []);
  return show ? <div className="saving-guard" role="status">{show}</div> : null;
}
