"use client";

import { useState } from "react";
import { CharLimitInput } from "@/components/ui/char-limit-input";
import { goAndComeBack } from "@/lib/mascot-events";
import { LENGTH_APPS, loadLengthLimits, saveLengthLimit, type LengthApp, type LengthLimit } from "@/lib/length-limits";

/** 設定 › 生成字數：九個 App 的最低／最高字數放同一頁。留空就照原本的。 */
export function LengthSettings() {
  const [limits, setLimits] = useState(loadLengthLimits);
  const update = (app: LengthApp, patch: LengthLimit) => {
    saveLengthLimit(app, { ...loadLengthLimits()[app], ...patch });
    setLimits(loadLengthLimits());
  };
  return (
    <div className="length-settings">
      <p className="menu-group-desc mx-2">可填 50 到 10000 字。留空就照原本的字數（淡色數字）。聊天時你另外講了長短，就照你講的。</p>
      <div className="menu-group settings-paper">
        {LENGTH_APPS.map(app => (
          <div key={app.id} className="length-row" role="group" aria-label={app.label}>
            <span className="length-copy">
              <span className="menu-label">{app.label}</span>
              <span className="menu-desc">{app.scope}</span>
            </span>
            <span className="length-fields">
              <CharLimitInput optional label="最低" value={limits[app.id]?.minChars} placeholder={app.min ?? "不限"} onCommit={minChars => update(app.id, { minChars })} />
              <CharLimitInput optional label="最高" value={limits[app.id]?.maxChars} placeholder={app.max ?? "不限"} onCommit={maxChars => update(app.id, { maxChars })} />
            </span>
            {(limits[app.id]?.maxChars ?? Infinity) < (limits[app.id]?.minChars ?? 0) ? <span className="menu-desc length-note" role="alert">最高比最低小，會照最低的 {limits[app.id]!.minChars} 字</span> : null}
            {app.note ? <span className="menu-desc length-note">{app.note}</span> : null}
          </div>
        ))}
      </div>
      <p className="menu-group-desc mx-2">劇情的字數每個角色分開，在「劇情 › 設定」裡改。<button type="button" className="error-settings-link" onClick={() => goAndComeBack("story", undefined, "length")}>打開劇情</button></p>
    </div>
  );
}
