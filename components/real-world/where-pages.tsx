// components/real-world/where-pages.tsx — 現實世界 › 我們在哪裡：跟著手機定位、角色會知道什麼、隱藏地點。
"use client";

import { useEffect, useState, type ReactNode } from "react";
import { AlertCircle, ChevronRight } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import { captureZoneCenter, fillZoneCities, formatPlace, getLocationHistory, getLocationResult, locationShare, LOCATION_UPDATED_EVENT, refreshUserLocation, type LocationResult } from "@/lib/real-world/location";
import { LOCATION_SHARE_ALL, LOCATION_SHARE_WEATHER, MAX_PRIVACY_ZONES, saveRealWorldSettings, ZONE_RADIUS_OPTIONS, type LocationShare, type RealWorldSettings, type UserLocationSettings } from "@/lib/real-world/types";

type CharLite = { id: string; name: string };
export type RealWorldEdit = { settings: RealWorldSettings; update: (fn: (s: RealWorldSettings) => RealWorldSettings) => void; flush: () => void };

/** 一行入口：名字，右邊是目前的狀態 */
export function RwLink({ label, status, onClick }: { label: ReactNode; status?: string; onClick: () => void }) {
  return (
    <button type="button" className="rw-char" onClick={onClick}>
      <span>{label}</span>
      <span className="rw-char-sub rw-link-status">{status ? <span>{status}</span> : null}<ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" /></span>
    </button>
  );
}

const radiusLabel = (m: number) => m >= 1000 ? `${m / 1000} 公里` : `${m} 公尺`;
const clock = (at: number) => new Date(at).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false });

/** 給她自己看的「現在在哪裡」，不受角色看得到什麼影響 */
export function describeHere(r: LocationResult | null, loc: UserLocationSettings): string {
  if (!r) return "還沒定位";
  if (r.kind === "fail") return r.reason;
  if (r.kind === "zone") { const city = loc.zones.find(zone => zone.name === r.zoneName)?.city; return `${r.maybe ? "可能" : ""}在${r.zoneName}附近${city ? `・${city}` : ""}`; }
  return formatPlace(r, "district");
}

function useHere() {
  const [here, setHere] = useState(() => getLocationResult());
  useEffect(() => {
    const onUpdate = () => setHere(getLocationResult());
    window.addEventListener(LOCATION_UPDATED_EVENT, onUpdate);
    return () => window.removeEventListener(LOCATION_UPDATED_EVENT, onUpdate);
  }, []);
  return [here, setHere] as const;
}
export function useHereText(settings: RealWorldSettings): string {
  const [here] = useHere();
  if (settings.location.enabled) return describeHere(here, settings.location);
  return settings.user.virtualName || settings.user.city || "還沒設定";
}

/** 馬上存（接著要定位時用，免得定位讀到舊設定） */
function saveLocationNow({ settings, update, flush }: RealWorldEdit, patch: Partial<UserLocationSettings>) {
  flush();
  saveRealWorldSettings({ ...settings, location: { ...settings.location, ...patch } });
  update(s => ({ ...s, location: { ...s.location, ...patch } }));
}

export const SHARE_ITEMS: Array<{ id: keyof LocationShare; label: string; desc: string }> = [
  { id: "outings", label: "出門和回來", desc: "知道你離開或回到隱藏地點，出門久了也知道你還在外面" },
  { id: "trips", label: "去外地和出國", desc: "知道你不在平常的城市，或人在國外" },
  { id: "where", label: "現在在哪裡", desc: "知道你在哪個城市，或在哪個隱藏地點附近" },
  { id: "weather", label: "那邊的天氣", desc: "天氣照你現在的城市查；沒開上面那項，他不會知道是哪個城市" },
];
export function shareStatus(s: RealWorldSettings): string {
  const share = locationShare(s), on = SHARE_ITEMS.filter(item => share[item.id]);
  return on.length === SHARE_ITEMS.length ? "全部" : on.length === 0 ? "都不說" : on.length === 1 && share.weather ? "只有天氣" : `${on.length} 項`;
}

export function MyLocationCard(props: RealWorldEdit & { cityHint: ReactNode; virtualHint: string; onOpenKnow: () => void; onOpenZones: () => void }) {
  const { settings, update } = props, loc = settings.location;
  const [here, setHere] = useHere();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);

  const relocate = async () => {
    setBusy(true);
    try { setHere(await refreshUserLocation({ fresh: true })); void fillZoneCities(); } finally { setBusy(false); }
  };
  const start = (share?: LocationShare) => {
    setAsking(false);
    saveLocationNow(props, { enabled: true, ...(share ? { share, weatherFollow: share.weather } : {}) });
    // 打開時才向手機要定位
    void relocate();
  };
  const toggle = (on: boolean) => {
    if (!on) { setAsking(false); if (loc.enabled) saveLocationNow(props, { enabled: false }); }
    else if (loc.share) start();
    else setAsking(true);
  };
  const { successAt, failure } = getLocationHistory();

  return (
    <div className="rw-card">
      <h3 className="rw-title">我</h3>
      <div className="rw-row">
        <span className="rw-label">跟著手機定位</span>
        <Toggle label="跟著手機定位" checked={loc.enabled || asking} onChange={toggle} />
      </div>
      {asking && !loc.enabled ? (
        <div className="rw-field">
          <p className="rw-hint">要讓角色知道多少？之後隨時可以改。</p>
          <div className="rw-views">
            <button type="button" className="rw-view" onClick={() => start({ ...LOCATION_SHARE_WEATHER })}>
              <span className="rw-view-name">只知道天氣</span>
              <span className="rw-view-desc">知道你那邊的天氣，不知道你在哪、有沒有出門</span>
            </button>
            <button type="button" className="rw-view" onClick={() => start({ ...LOCATION_SHARE_ALL })}>
              <span className="rw-view-name">也知道我去哪</span>
              <span className="rw-view-desc">也知道你出門、回來、去旅遊，和大概在哪裡</span>
            </button>
          </div>
        </div>
      ) : null}
      {loc.enabled ? (
        <>
          <div className="rw-row">
            <span className="rw-hint">{busy ? "定位中…" : `現在：${describeHere(here, loc)}`}</span>
            <button type="button" className="rw-btn rw-btn-ghost" disabled={busy} onClick={() => { props.flush(); void relocate(); }}>重新定位</button>
          </div>
          {failure && failure.at > successAt && here?.kind !== "fail" ? <p className="rw-hint">{`最近失敗 ${clock(failure.at)}：${failure.reason}`}</p> : null}
        </>
      ) : (
        <div className="rw-field">
          <span className="rw-label">我住的城市</span>
          <input className="rw-input" value={settings.user.city} placeholder="例：東京" onChange={e => update(s => ({ ...s, user: { ...s.user, city: e.target.value } }))} />
          {props.cityHint}
        </div>
      )}
      <div className="rw-field">
        <span className="rw-label">角色看到的地名（選填）</span>
        <input className="rw-input" value={settings.user.virtualName} placeholder="例：花圃區" onChange={e => update(s => ({ ...s, user: { ...s.user, virtualName: e.target.value } }))} />
        <p className="rw-hint">{props.virtualHint}</p>
      </div>
      {loc.enabled ? (
        <div className="rw-links">
          <RwLink label="角色會知道什麼" status={shareStatus(settings)} onClick={props.onOpenKnow} />
          <RwLink label="隱藏地點" status={loc.zones.length ? `${loc.zones.length} 個` : "還沒設"} onClick={props.onOpenZones} />
        </div>
      ) : null}
    </div>
  );
}

export function KnowPage({ settings, chars, update }: RealWorldEdit & { chars: CharLite[] }) {
  const loc = settings.location, share = locationShare(settings);
  const setLoc = (patch: Partial<UserLocationSettings>) => update(s => ({ ...s, location: { ...s.location, ...patch } }));
  const onlySome = loc.visibleTo !== null, visible = new Set(loc.visibleTo ?? []);
  return (
    <>
      <div className="rw-card">
        {SHARE_ITEMS.map(item => (
          <div key={item.id} className="rw-share">
            <div className="rw-row">
              <span className="rw-label">{item.label}</span>
              <Toggle label={item.label} checked={share[item.id]} onChange={on => { const next = { ...share, [item.id]: on }; setLoc({ share: next, weatherFollow: next.weather }); }} />
            </div>
            <p className="rw-hint">{item.desc}</p>
          </div>
        ))}
      </div>
      {share.where ? (
        <div className="rw-card">
          <h3 className="rw-title">地點說到多細</h3>
          <div className="rw-views">
            {([["city", "只到城市", "例：臺北市"], ["district", "城市＋區", "例：臺北市大安區"]] as const).map(([id, label, desc]) => (
              <button key={id} type="button" className="rw-view" aria-pressed={loc.precision === id} onClick={() => setLoc({ precision: id })}>
                <span className="rw-view-name">{label}</span>
                <span className="rw-view-desc">{desc}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="rw-card">
        <h3 className="rw-title">哪些角色看得到</h3>
        <div className="rw-views">
          <button type="button" className="rw-view" aria-pressed={!onlySome} onClick={() => setLoc({ visibleTo: null })}><span className="rw-view-name">所有角色</span></button>
          <button type="button" className="rw-view" aria-pressed={onlySome} onClick={() => setLoc({ visibleTo: loc.visibleTo ?? [] })}><span className="rw-view-name">只有選的</span></button>
        </div>
        {onlySome ? (
          <div className="rw-location-chars">
            {chars.length === 0 ? <p className="rw-hint">還沒有角色，先到「角色」建一個</p> : null}
            {chars.map(c => (
              <label key={c.id} className="rw-row rw-location-char">
                <span>{c.name}</span>
                <input type="checkbox" checked={visible.has(c.id)} onChange={e => {
                  const next = new Set(visible);
                  if (e.target.checked) next.add(c.id); else next.delete(c.id);
                  setLoc({ visibleTo: [...next] });
                }} />
              </label>
            ))}
            <p className="rw-hint">新角色預設看不到</p>
          </div>
        ) : null}
      </div>
    </>
  );
}

export function ZonesPage(props: RealWorldEdit) {
  const { settings, update } = props, loc = settings.location;
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(loc.zones.length ? "" : "家");
  const [radius, setRadius] = useState(500);
  const [message, setMessage] = useState("");
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const setLoc = (patch: Partial<UserLocationSettings>) => update(s => ({ ...s, location: { ...s.location, ...patch } }));

  const addHere = async () => {
    setBusy(true);
    setMessage("");
    try {
      const { lat, lng } = await captureZoneCenter();
      const label = name.trim().slice(0, 12) || "隱藏地點";
      saveLocationNow(props, { zones: [...loc.zones, { id: `zone-${Date.now()}`, name: label, lat, lng, radiusM: radius }] });
      setMessage(`已把現在的位置設為「${label}」`);
      setName("");
      await fillZoneCities();
      void refreshUserLocation({ fresh: true });
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "拿不到定位");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rw-card">
      <p className="rw-hint">在圈裡就不查你在哪條街，角色只知道「在家附近」。定位誤差碰到圈邊也算在圈裡。</p>
      {loc.zones.map(zone => (
        <div key={zone.id} className="rw-row rw-zone">
          <span className="rw-zone-name">{zone.name}{zone.city ? <span className="rw-char-sub">・{zone.city}</span> : null}</span>
          <select className="rw-input rw-zone-radius" value={zone.radiusM} aria-label={`${zone.name}的範圍`} onChange={e => setLoc({ zones: loc.zones.map(item => (item.id === zone.id ? { ...item, radiusM: Number(e.target.value) } : item)) })}>
            {[...new Set([...ZONE_RADIUS_OPTIONS, zone.radiusM])].sort((a, b) => a - b).map(m => <option key={m} value={m}>{radiusLabel(m)}</option>)}
          </select>
          <button type="button" className="rw-btn rw-btn-ghost" onClick={() => setDeleting({ id: zone.id, name: zone.name })}>刪除</button>
        </div>
      ))}
      {loc.zones.length < MAX_PRIVACY_ZONES ? (
        <>
          <div className="rw-row rw-zone-add">
            <input className="rw-input" value={name} maxLength={12} placeholder="名字，例：家、公司" onChange={e => setName(e.target.value)} />
            <select className="rw-input rw-zone-radius" value={radius} aria-label="範圍" onChange={e => setRadius(Number(e.target.value))}>
              {ZONE_RADIUS_OPTIONS.map(m => <option key={m} value={m}>{radiusLabel(m)}</option>)}
            </select>
          </div>
          <button type="button" className="rw-btn rw-btn-block" disabled={busy} onClick={() => void addHere()}>{busy ? "定位中…" : "把現在的位置設為隱藏地點"}</button>
        </>
      ) : null}
      {message ? <p className="rw-hint">{message}</p> : null}
      <p className="rw-hint">名字別寫真實地址。這些城市都算你平常會待的地方，在它們之間來回不算出遠門。</p>
      {deleting ? (
        <ConfirmDialog
          title={`刪除隱藏地點「${deleting.name}」？`}
          message="刪掉後，你在那裡時會照平常查地名，角色看得到你在哪一帶。無法復原，要再隱藏得回到那裡重新設定。"
          icon={AlertCircle}
          variant="danger"
          confirmLabel="刪除"
          onConfirm={() => { setLoc({ zones: loc.zones.filter(zone => zone.id !== deleting.id) }); setDeleting(null); }}
          onCancel={() => setDeleting(null)}
        />
      ) : null}
    </div>
  );
}

export function PrivacyCard() {
  return (
    <div className="rw-card">
      <h3 className="rw-title">隱私說明</h3>
      <p className="rw-hint">座標不給模型、不進紀錄。平常的座標只在手機記憶體裡留幾分鐘；隱藏地點的圓心存在這台手機，會跟著備份，換手機還原後保護還在。</p>
      <p className="rw-hint">在隱藏地點以外，手機會把座標直接送給免費的 BigDataCloud 查城市和區，不經過 Float 的伺服器；誤差超過約 1 公里就不查。</p>
      <p className="rw-hint">每個隱藏地點會查一次在哪個城市，送出去的座標先粗到約 1 公里。在圈裡時不會再查。</p>
      <p className="rw-hint">查天氣只送城市名字。</p>
    </div>
  );
}
