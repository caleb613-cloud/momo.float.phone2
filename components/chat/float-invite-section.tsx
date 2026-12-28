"use client";

// 私聊聊天資訊 → 他會主動做的事：主動約你、主動寫信給你，都是至少隔幾天。
// 本體角色與沒綁私聊 API 的角色不約；信的開關跟時光信 App 同一份。
import { useEffect, useState, type CSSProperties } from "react";
import { MailOpen, MapPin } from "lucide-react";
import { Input } from "@/components/ui/form";
import { HisLetterDays, HisLettersToggle } from "@/components/letters/his-letters-toggle";
import {
  FLOAT_INVITES_UPDATED_EVENT,
  INVITE_INTERVAL_MAX,
  INVITE_INTERVAL_OPTIONS,
  canInvite,
  getInviteInterval,
  inviteWayText,
  setInviteInterval,
} from "@/lib/float-invites";
import { numberLimitNote, plainDigits, readNumber } from "@/lib/number-draft";

export function FloatInviteSection({ characterId, accent }: { characterId: string; accent: string }) {
  const icon = { "--icon-color": accent } as CSSProperties;
  return (
    <div className="menu-group">
      <p className="menu-group-title">他會主動做的事</p>
      {canInvite(characterId) && <InviteRow key={characterId} characterId={characterId} icon={icon} />}
      <div className="menu-item">
        <span className="chat-info-icon" style={icon}>
          <MailOpen size={22} strokeWidth={1.75} />
        </span>
        <div className="menu-label-group">
          <span className="menu-label">他會主動寫信給你</span>
          <span className="menu-desc">跟著回覆一起寫，不多用 API</span>
          <span className="menu-desc"><HisLetterDays characterId={characterId} /></span>
        </div>
        <div className="menu-right">
          <HisLettersToggle characterId={characterId} />
        </div>
      </div>
    </div>
  );
}

function InviteRow({ characterId, icon }: { characterId: string; icon: CSSProperties }) {
  const [days, setDays] = useState<number>(() => getInviteInterval(characterId));
  const isPreset = (value: number) => (INVITE_INTERVAL_OPTIONS as readonly number[]).includes(value);
  const [draft, setDraft] = useState(() => isPreset(days) ? "" : String(days));
  const [note, setNote] = useState("");

  useEffect(() => {
    const refresh = () => {
      const next = getInviteInterval(characterId);
      setDays(next);
      setDraft(isPreset(next) ? "" : String(next));
    };
    refresh();
    window.addEventListener(FLOAT_INVITES_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(FLOAT_INVITES_UPDATED_EVENT, refresh);
  }, [characterId]);

  // 清空不算改，恢復現在的天數；超過範圍收回 1～60
  const settle = () => {
    const wanted = Math.trunc(readNumber(draft) ?? Number.NaN);
    setNote(numberLimitNote(plainDigits(draft), { min: 1, max: INVITE_INTERVAL_MAX }, "天"));
    if (Number.isFinite(wanted)) setInviteInterval(characterId, Math.min(INVITE_INTERVAL_MAX, Math.max(1, wanted)));
    else setDraft(isPreset(days) ? "" : String(days));
  };

  return (
    <div className="menu-item menu-item-stacked">
      <span className="chat-info-icon" style={icon}>
        <MapPin size={22} strokeWidth={1.75} />
      </span>
      <div className="menu-label-group">
        <span className="menu-label">他偶爾會主動約你</span>
        <span className="menu-desc">{inviteWayText(characterId)}</span>
        <span className="menu-desc">至少隔幾天（可填 1 到 {INVITE_INTERVAL_MAX}）：</span>
      </div>
      <div className="menu-right float-invite-intervals">
        {INVITE_INTERVAL_OPTIONS.map(d => (
          <button
            key={d}
            type="button"
            className={`ui-btn ${days === d ? "ui-btn-primary" : "ui-btn-ghost"}`}
            aria-pressed={days === d}
            onClick={() => setInviteInterval(characterId, d)}
          >
            {d === 0 ? "關閉" : `${d} 天`}
          </button>
        ))}
        <label className="float-invite-days">
          <span>自己填</span>
          <Input
            type="text"
            className="num-field"
            style={{ "--num-digits": 4 } as CSSProperties}
            inputMode="numeric"
            maxLength={2}
            value={draft}
            placeholder="1～60"
            aria-label={`自己填天數，1 到 ${INVITE_INTERVAL_MAX}`}
            onChange={event => { setDraft(plainDigits(event.target.value).replace(/(?!^-)\D/g, "")); setNote(""); }}
            onBlur={settle}
            onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
          />
          <span>天</span>
          {note && <span className="num-note" role="status">{note}</span>}
        </label>
      </div>
    </div>
  );
}
