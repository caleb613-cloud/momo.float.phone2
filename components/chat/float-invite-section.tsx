"use client";

// 私聊聊天資訊 → 他會主動做的事：主動約你（幾天一次）、主動寫信給你。
// 本體角色與沒綁私聊 API 的角色不約；信的開關跟時光信 App 同一份。
import { useEffect, useState, type CSSProperties } from "react";
import { MailOpen, MapPin } from "lucide-react";
import { Input } from "@/components/ui/form";
import { HisLettersToggle } from "@/components/letters/his-letters-toggle";
import {
  FLOAT_INVITES_UPDATED_EVENT,
  INVITE_INTERVAL_MAX,
  INVITE_INTERVAL_OPTIONS,
  canInvite,
  getInviteInterval,
  inviteWayText,
  setInviteInterval,
} from "@/lib/float-invites";

export function FloatInviteSection({ characterId, accent }: { characterId: string; accent: string }) {
  const icon = { "--icon-color": accent } as CSSProperties;
  return (
    <>
      <div className="px-4 pt-3 pb-2 ts-12 font-medium text-[var(--c-text-title)] opacity-80">他會主動做的事</div>
      <div className="menu-group">
        {canInvite(characterId) && <InviteRow key={characterId} characterId={characterId} icon={icon} />}
        <div className="menu-item">
          <span className="chat-info-icon" style={icon}>
            <MailOpen size={22} strokeWidth={1.75} />
          </span>
          <div className="menu-label-group">
            <span className="menu-label">他會主動寫信給你</span>
            <span className="menu-desc">一週最多一封，不多用 API</span>
          </div>
          <div className="menu-right">
            <HisLettersToggle characterId={characterId} />
          </div>
        </div>
      </div>
    </>
  );
}

function InviteRow({ characterId, icon }: { characterId: string; icon: CSSProperties }) {
  const [days, setDays] = useState<number>(() => getInviteInterval(characterId));
  const isPreset = (value: number) => (INVITE_INTERVAL_OPTIONS as readonly number[]).includes(value);
  const [draft, setDraft] = useState(() => isPreset(days) ? "" : String(days));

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
    const wanted = Number.parseInt(draft, 10);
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
        <span className="menu-desc">最多隔幾天一次：</span>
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
            onChange={event => setDraft(event.target.value.replace(/\D/g, ""))}
            onBlur={settle}
            onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
          />
          <span>天</span>
        </label>
      </div>
    </div>
  );
}
