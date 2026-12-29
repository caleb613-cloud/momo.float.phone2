// components/real-world/world-view-fields.tsx — 一個角色的世界觀選項、世界觀補充和能不能見面。資料只有「現實世界」那一份。
"use client";

import { AutoResizingTextarea } from "@/components/ui/auto-resizing-textarea";
import { MEET_OPTIONS, defaultMeetModeForView } from "@/lib/real-world/relationship";
import { MEET_NOTE_MAX, WORLD_NOTE_MAX, WORLD_VIEWS, type WorldViewValue } from "@/lib/real-world/types";

const noteHint = (length: number) => length >= WORLD_NOTE_MAX ? `已經到上限 ${WORLD_NOTE_MAX} 字，再多放不進去`
  : length > 0 ? `跟其他規則寫的不同時，照這裡。${length}/${WORLD_NOTE_MAX} 字`
  : `沒填就照上面選的，最多 ${WORLD_NOTE_MAX} 字`;

/** look：照所在頁面自己的樣式。card＝角色編輯那頁 */
type FieldsProps = { value: WorldViewValue; onChange: (patch: Partial<WorldViewValue>) => void; look?: "world" | "card" };

/** 一排放得下就一排，放不下就整齊排成每排 perRow 個；字不斷行。fit＝全部字加間距要的寬度，跟著字級變 */
const rowsOf = (perRow: number, fit: string) => ({ whiteSpace: "nowrap" as const, flexBasis: `clamp(44px, calc((${fit} - 100%) * 999), ${Math.floor(100 / perRow) - 3}%)` });

export function WorldViewFields({ value, onChange, look = "world" }: FieldsProps) {
  const note = { maxLength: WORLD_NOTE_MAX, value: value.worldNote, onChange: (worldNote: string) => onChange({ worldNote }), placeholder: "例：抽到卡才算見面", label: "世界觀補充" };
  if (look === "card") return (
    <>
      <h3>世界觀</h3>
      <small>{WORLD_VIEWS.find(v => v.id === value.worldView)?.desc}</small>
      <div className="cs-choices">
        {WORLD_VIEWS.map(v => (
          <button key={v.id} type="button" style={rowsOf(3, "14.6em + 92px")} aria-pressed={value.worldView === v.id} onClick={() => onChange({ worldView: v.id })}>{v.label}</button>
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

export function MeetFields({ value, onChange, look = "world" }: FieldsProps) {
  const apart = value.worldView === "parallel" || value.worldView === "aware_fiction";
  const unchosen = !value.meetMode && apart;
  const hint = value.worldView === "ai_self" ? "本體只能透過手機相處，不能見面" : unchosen ? "還沒選：目前當作不能見面，請選一個" : "";
  const current = unchosen ? "" : value.meetMode || defaultMeetModeForView(value.worldView);
  const note = { value: value.meetNote, maxLength: MEET_NOTE_MAX, placeholder: "例：只能在夢裡見面", label: "怎麼見面", minHeight: 44, onChange: (text: string) => onChange({ meetNote: text.replace(/\n/g, "") }) }; // 只有一段話，不收換行
  const unwritten = value.meetNote.trim() ? "" : "還沒填：寫下怎麼見面，他才知道有這個限制";
  if (look === "card") return (
    <>
      <h4>能不能見面</h4>
      <small>{hint || (current === "special" ? unwritten || `自己描述怎麼見，最多 ${MEET_NOTE_MAX} 字` : MEET_OPTIONS.find(o => o.id === current)?.desc)}</small>
      {value.worldView !== "ai_self" && (
        <div className="cs-choices">
          {MEET_OPTIONS.map(o => (
            <button key={o.id} type="button" style={rowsOf(2, "16.6em + 60px")} aria-pressed={current === o.id} onClick={() => onChange({ meetMode: o.id })}>{o.label}</button>
          ))}
        </div>
      )}
      {value.worldView !== "ai_self" && value.meetMode === "special" && <AutoResizingTextarea {...note} />}
    </>
  );
  return (
    <>
      {hint && <p className="rw-hint">{hint}</p>}
      {value.worldView !== "ai_self" && (
        <div className="rw-views">
          {MEET_OPTIONS.map(o => (
            <button key={o.id} type="button" className="rw-view" aria-pressed={current === o.id} onClick={() => onChange({ meetMode: o.id })}>
              <span className="rw-view-name">{o.label}</span>
              <span className="rw-view-desc">{o.desc}</span>
            </button>
          ))}
        </div>
      )}
      {value.worldView !== "ai_self" && value.meetMode === "special" && (
        <div className="rw-field">
          <AutoResizingTextarea {...note} className="rw-input" />
          {unwritten && <p className="rw-hint">{unwritten}</p>}
        </div>
      )}
    </>
  );
}
