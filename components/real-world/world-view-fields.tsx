// components/real-world/world-view-fields.tsx — 一個角色的世界觀選項和世界觀補充。資料只有「現實世界」那一份。
"use client";

import { AutoResizingTextarea } from "@/components/ui/auto-resizing-textarea";
import { WORLD_NOTE_MAX, WORLD_VIEWS, type WorldViewValue } from "@/lib/real-world/types";

const noteHint = (length: number) => length >= WORLD_NOTE_MAX ? `已經到上限 ${WORLD_NOTE_MAX} 字，再多放不進去`
  : length > 0 ? `跟其他規則寫的不同時，照這裡。${length}/${WORLD_NOTE_MAX} 字`
  : `沒填就照上面選的，最多 ${WORLD_NOTE_MAX} 字`;

/** look：照所在頁面自己的樣式。card＝角色編輯那頁 */
export function WorldViewFields({ value, onChange, look = "world" }: { value: WorldViewValue; onChange: (patch: Partial<WorldViewValue>) => void; look?: "world" | "card" }) {
  const note = { maxLength: WORLD_NOTE_MAX, value: value.worldNote, onChange: (worldNote: string) => onChange({ worldNote }), placeholder: "例：抽到卡才算見面", label: "世界觀補充" };
  if (look === "card") return (
    <>
      <h3>世界觀</h3>
      <small>{WORLD_VIEWS.find(v => v.id === value.worldView)?.desc}</small>
      <div className="cs-choices">
        {WORLD_VIEWS.map(v => (
          <button key={v.id} type="button" aria-pressed={value.worldView === v.id} onClick={() => onChange({ worldView: v.id })}>{v.label}</button>
        ))}
      </div>
      <h4>世界觀補充（選填）</h4>
      <small>{noteHint(value.worldNote.length)}</small>
      <AutoResizingTextarea {...note} minHeight={72} />
    </>
  );
  return (
    <>
      <div className="rw-views">
        {WORLD_VIEWS.map(v => (
          <button key={v.id} type="button" className="rw-view" aria-pressed={value.worldView === v.id} onClick={() => onChange({ worldView: v.id })}>
            <span className="rw-view-name">{v.label}</span>
            <span className="rw-view-desc">{v.desc}</span>
          </button>
        ))}
      </div>
      <div className="rw-field">
        <span className="rw-label">世界觀補充（選填）</span>
        <AutoResizingTextarea {...note} className="rw-input" minHeight={44} />
        <p className="rw-hint">{noteHint(value.worldNote.length)}</p>
      </div>
    </>
  );
}
