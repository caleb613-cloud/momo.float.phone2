// components/real-world/world-view-fields.tsx — 一個角色的世界觀選項和世界觀補充。資料只有「現實世界」那一份。
"use client";

import { AutoResizingTextarea } from "@/components/ui/auto-resizing-textarea";
import { WORLD_NOTE_MAX, WORLD_VIEWS, type WorldView } from "@/lib/real-world/types";

export type WorldViewValue = { worldView: WorldView; worldNote: string };

const noteHint = (length: number) => length >= WORLD_NOTE_MAX ? `已經到上限 ${WORLD_NOTE_MAX} 字，再多放不進去`
  : length > 0 ? `跟其他規則寫的不同時，照這裡。${length}/${WORLD_NOTE_MAX} 字`
  : `沒填就照上面選的，最多 ${WORLD_NOTE_MAX} 字`;

export function WorldViewFields({ value, onChange }: { value: WorldViewValue; onChange: (patch: Partial<WorldViewValue>) => void }) {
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
        <AutoResizingTextarea className="rw-input" minHeight={44} maxLength={WORLD_NOTE_MAX} value={value.worldNote} onChange={worldNote => onChange({ worldNote })} placeholder="例：抽到卡才算見面" label="世界觀補充" />
        <p className="rw-hint">{noteHint(value.worldNote.length)}</p>
      </div>
    </>
  );
}
