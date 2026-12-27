"use client";

import { useEffect, useState } from "react";
import { WRITES_BUSY_EVENT, hasBusyWrites } from "@/lib/durable-table";

/** 一大批資料還在寫的時候，畫面上方留一行字。iPhone 不會在離開前先問，只能靠這行。平常傳訊息不會出現。 */
export function SavingGuard() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      if (!hasBusyWrites()) { setShow(false); return; }
      // 一下子就寫完的不閃
      timer = window.setTimeout(() => setShow(hasBusyWrites()), 500);
    };
    check();
    window.addEventListener(WRITES_BUSY_EVENT, check);
    return () => { window.clearTimeout(timer); window.removeEventListener(WRITES_BUSY_EVENT, check); };
  }, []);
  return show ? <div className="saving-guard" role="status">還在存，先別關掉</div> : null;
}
