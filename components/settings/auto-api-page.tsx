"use client";

// 設定 › 主動功能：角色會自己做、會用到 API 的事，一次設好。每一項都是改原本的設定，原本的入口照樣能改。
import { useState, useSyncExternalStore } from "react";
import { AppWindow, BookOpen, Bell, Brain, CalendarDays, CalendarSync, ChevronDown, ChevronRight, Cloud, Dices, HeartHandshake, HeartPulse, Hourglass, Images, MailOpen, MapPin, MessageCircleMore, MessagesSquare, PauseCircle, PhoneIncoming, Wallet, type LucideIcon } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import { DayRange, type DayRangeValue } from "@/components/settings/day-range";
import { NumberField } from "@/components/settings/number-field";
import { RandomVisitFields } from "@/components/settings/random-visit-fields";
import { FollowUpSettingsFields, TimedMessageSettings } from "@/components/chat/user-profile-panel";
import { goAndComeBack } from "@/lib/mascot-events";
import { commonValue, isAutoApiPaused, listAutoApiFeatures, loadAutoMemory, saveAutoMemory, setAutoApiPaused, type AutoApiFeature } from "@/lib/auto-api";
import { orderCharacters } from "@/lib/character-view";
import { AUTO_API_CLOUD_EVENT, autoApiCloudPending } from "@/lib/auto-api-pause";

const ICONS: Record<string, LucideIcon> = {
    invite: MapPin, letter: MailOpen, followup: MessageCircleMore, calls: PhoneIncoming, reminder: Bell, said: Hourglass, random: Dices, aftertalk: MessagesSquare, care: HeartHandshake, cloud: Cloud,
    moments: Images, diary: BookOpen, schedule: CalendarDays, calendar: CalendarSync, apps: AppWindow, mood: HeartPulse, wallet: Wallet,
};
const watchCloud = (changed: () => void) => { window.addEventListener(AUTO_API_CLOUD_EVENT, changed); return () => window.removeEventListener(AUTO_API_CLOUD_EVENT, changed); };
const GROUPS = [
    { id: "reach", title: "會主動找你" },
    { id: "life", title: "他自己的生活" },
    { id: "reply", title: "每次回覆之後" },
] as const;

type Ask = { feature: AutoApiFeature; value: number; common: number; others: number; range?: DayRangeValue; /** 只是打開：天數照每個人原本填的 */ keep?: boolean };
/** 這次真的會改到他嗎：打開時原本就開著、天數照他自己的不算 */
const willChange = (person: { id: string; value: number }, { feature, value, range, keep }: Pick<Ask, "feature" | "value" | "range" | "keep">): boolean =>
    range ? !sameRange(feature.range!.of(person.id), range) : keep ? person.value === 0 : person.value !== value;
const sameRange = (a: DayRangeValue, b: DayRangeValue) => a.min === b.min && a.max === b.max;

export function AutoApiPage({ opened = null, onOpened, onOpenPush, onOpenVoice }: { /** 去別頁再回來：剛才點開的還開著 */ opened?: string | null; onOpened?: (id: string | null) => void; onOpenPush?: () => void; onOpenVoice?: () => void } = {}) {
    const [features, setFeatures] = useState(listAutoApiFeatures);
    const [memory, setMemory] = useState(loadAutoMemory);
    const [paused, setPaused] = useState(isAutoApiPaused);
    const cloudPending = useSyncExternalStore(watchCloud, autoApiCloudPending, () => false);
    const [open, setOpenId] = useState<string | null>(opened);
    const setOpen = (id: string | null) => { setOpenId(id); onOpened?.(id); };
    const [ask, setAsk] = useState<Ask | null>(null);
    /** 取消統一改天數：那兩格回到原本的數字 */
    const [rangeReset, setRangeReset] = useState(0);
    const refresh = () => setFeatures(listAutoApiFeatures());

    const apply = ({ feature, value, common, range, keep }: Ask, everyone: boolean) => {
        if (range) {
            const people = (feature.people ?? []).filter(person => everyone || sameRange(feature.range!.of(person.id), feature.range!.common));
            feature.range!.set(people.map(person => person.id), range);
            setAsk(null);
            refresh();
            return;
        }
        for (const person of feature.people ?? []) if (everyone || person.value === common) feature.setPerson?.(person.id, keep ? feature.days!.keep!(person.id) : value);
        setAsk(null);
        refresh();
    };
    /** 套用全部：先問清楚會改到幾個人 */
    const askAll = (feature: AutoApiFeature, value: number, keep = false) => {
        const people = feature.people ?? [];
        if (!people.some(person => willChange(person, { feature, value, keep }))) return;
        const common = commonValue(people);
        setAsk({ feature, value, common, keep, others: people.filter(person => person.value !== common && willChange(person, { feature, value, keep })).length });
    };
    const askRange = (feature: AutoApiFeature, range: DayRangeValue) => {
        const people = feature.people ?? [], { of, common } = feature.range!;
        if (people.every(person => sameRange(of(person.id), range))) return;
        setAsk({ feature, value: 1, common: 0, range, others: people.filter(person => !sameRange(of(person.id), common) && !sameRange(of(person.id), range)).length });
    };
    const say = (feature: AutoApiFeature, value: number) => value === 0 ? "關閉" : feature.days ? `至少隔 ${value} 天` : "打開";

    const goRow = (label: string, go: () => void) => (
        <button type="button" className="auto-api-line auto-api-go" onClick={go}><span>{label}</span><ChevronRight size={16} aria-hidden="true" /></button>
    );
    const row = (feature: AutoApiFeature) => {
        const Icon = ICONS[feature.id];
        const expanded = open === feature.id;
        const people = feature.people ?? [];
        const common = commonValue(people);
        // 上下限跟框用的是同一份；關著、只有一位角色也看得到
        const dayLimit = feature.days || feature.range ? `可填 1 到 ${(feature.days ?? feature.range)!.max} 天` : "";
        // 開著的都缺：寫一次就好；只有幾位缺才寫在他那一行
        const inUse = people.filter(person => person.value > 0), lacking = feature.lacks ? (inUse.length ? inUse : people).filter(person => feature.lacks!.of(person.id)) : [];
        const allLack = lacking.length > 0 && lacking.length === (inUse.length || people.length);
        const lackLine = feature.lacks && lacking.length > 0 && <p className="auto-api-limit auto-api-lack">{feature.lacks.text}{onOpenVoice && <button type="button" className="ui-btn" onClick={onOpenVoice}>{feature.lacks.action}</button>}</p>;
        const detail = people.length > 0 || feature.number || feature.body || feature.go;
        return (
            <div key={feature.id} className="auto-api-item" data-off={paused || !feature.on ? "" : undefined}>
                <div className="menu-item settings-row auto-api-row">
                    <button type="button" className="auto-api-open" disabled={!detail} aria-expanded={detail ? expanded : undefined} onClick={() => setOpen(expanded ? null : feature.id)}>
                        <span className="settings-row-icon" aria-hidden="true"><Icon size={19} strokeWidth={1.75} /></span>
                        <span className="settings-tools-menu-copy">
                            <span className="menu-label">{feature.name}</span>
                            <span className="menu-desc settings-tools-menu-desc">{feature.desc}</span>
                            <span className="menu-desc settings-tools-menu-desc auto-api-cost">{paused ? "暫停中" : feature.cost}</span>
                        </span>
                        {!feature.toggle && <span className="settings-row-status">{feature.status}</span>}
                        {detail && <ChevronDown size={16} className="auto-api-chevron" data-open={expanded || undefined} aria-hidden="true" />}
                    </button>
                    {feature.toggle && <Toggle checked={feature.on} label={feature.name} onChange={next => { feature.toggle!(next); refresh(); }} />}
                </div>
                {expanded && (
                    <div className="auto-api-detail" data-body={feature.body}>
                        {feature.number && (
                            <div className="auto-api-line">
                                <span>{feature.number.label}</span>
                                <span className="auto-api-number"><NumberField integer value={feature.number.value} min={feature.number.min} max={feature.number.max} unit={feature.number.unit} onCommit={value => { feature.number!.set(value); refresh(); }} />{feature.number.unit}</span>
                            </div>
                        )}
                        {feature.number && <p className="auto-api-limit">可填 {feature.number.min} 到 {feature.number.max} {feature.number.unit}</p>}
                        {people.length > 1 && (
                            <div className="auto-api-line auto-api-all">
                                <span>全部角色</span>
                                <span className="auto-api-value">
                                    {feature.days && common > 0 && <span className="auto-api-number">至少隔<NumberField integer value={common} min={1} max={feature.days.max} unit="天" onCommit={value => askAll(feature, value)} />天</span>}
                                    <Toggle checked={people.every(person => person.value > 0)} label={`全部角色${feature.name}`} onChange={next => askAll(feature, next ? common || (feature.days?.preset ?? 1) : 0, next && !!feature.days?.keep)} />
                                </span>
                            </div>
                        )}
                        {allLack && lackLine}
                        {dayLimit && <p className="auto-api-limit">{dayLimit}</p>}
                        {people.length > 1 && feature.range && common > 0 && <div className="auto-api-range"><DayRange key={rangeReset} value={feature.range.common} limit={feature.range.max} onCommit={range => askRange(feature, range)} /></div>}
                        {orderCharacters(people).map(person => (
                            <div key={person.id} className="auto-api-person"><div className="auto-api-line">
                                <span className="auto-api-name"><span title={person.name}>{person.name}</span>{people.length > 1 && !feature.note && (person.value !== common || (person.value > 0 && feature.range && !sameRange(feature.range.of(person.id), feature.range.common))) && <em>另外設定</em>}{feature.note?.(person.id) && <em>{feature.note(person.id)}</em>}</span>
                                <span className="auto-api-value">
                                    {feature.days && person.value > 0 && <span className="auto-api-number">至少隔<NumberField integer value={person.value} min={1} max={feature.days.max} unit="天" onCommit={value => { feature.setPerson?.(person.id, value); refresh(); }} />天</span>}
                                    <Toggle checked={person.value > 0} label={`${person.name}${feature.name}`} onChange={next => { feature.setPerson?.(person.id, next ? feature.days?.keep?.(person.id) ?? feature.days?.preset ?? 1 : 0); refresh(); }} />
                                </span>
                            </div>
                            {!allLack && lacking.includes(person) && person.value > 0 && lackLine}
                            {feature.range && person.value > 0 && <div className="auto-api-range"><DayRange value={feature.range.of(person.id)} limit={feature.range.max} onCommit={range => { feature.range!.set([person.id], range); refresh(); }} /></div>}
                            {feature.body === "visit" && person.value > 0 && <RandomVisitFields characterId={person.id} name={person.name} onChanged={refresh} />}
                            </div>
                        ))}
                        {feature.body === "visit" && <p className="auto-api-limit random-visit-note">有的日子不來，時段照你的時間。</p>}
                        {feature.body === "followup" && <div className="profile-settings-menu auto-api-embed"><FollowUpSettingsFields onChanged={refresh} /></div>}
                        {feature.body === "timed" && (
                            <div className="profile-settings-menu auto-api-embed">
                                <TimedMessageSettings paper embed onChanged={refresh} />
                                {onOpenPush && goRow("離線推送和安靜時段", onOpenPush)}
                            </div>
                        )}
                        {feature.go && goRow(feature.go.label, () => goAndComeBack(feature.go!.app, undefined, "autoApi"))}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="auto-api-page">
            <section className="settings-section auto-api-pause">
                <div className="menu-group settings-paper">
                    <div className="menu-item settings-row">
                        <span className="settings-row-icon" aria-hidden="true"><PauseCircle size={19} strokeWidth={1.75} /></span>
                        <span className="settings-tools-menu-copy">
                            <span className="menu-label">全部暫停</span>
                            <span className="menu-desc settings-tools-menu-desc">{paused ? "設定都還在，關掉就照原本的" : "先都停下來，原本的設定會留著"}</span>
                            {paused && cloudPending && <span className="menu-desc settings-tools-menu-desc auto-api-cost" role="status">雲端先排好的還沒撤掉，連上後會自動再撤</span>}
                        </span>
                        <span className="menu-right settings-tools-menu-toggle"><Toggle checked={paused} label="全部暫停" onChange={next => { setAutoApiPaused(next); setPaused(next); }} /></span>
                    </div>
                </div>
            </section>
            {GROUPS.map(group => (
                <section key={group.id} className="settings-section">
                    <h3 className="settings-menu-section-title">{group.title}</h3>
                    <div className="menu-group settings-paper">{features.filter(feature => feature.group === group.id).map(row)}</div>
                </section>
            ))}
            <section className="settings-section">
                <h3 className="settings-menu-section-title">記憶</h3>
                <div className="menu-group settings-paper">
                    <div className="menu-item settings-row">
                        <span className="settings-row-icon" aria-hidden="true"><Brain size={19} strokeWidth={1.75} /></span>
                        <span className="settings-tools-menu-copy">
                            <span className="menu-label">自動整理記憶</span>
                            <span className="menu-desc settings-tools-menu-desc">關了記不住新的事，不隨暫停停</span>
                            <span className="menu-desc settings-tools-menu-desc auto-api-cost">{memory.on ? `每滿 ${memory.every} 則用 1 次，偶爾多幾次` : "目前不會用"}</span>
                        </span>
                        <span className="menu-right settings-tools-menu-toggle"><Toggle checked={memory.on} label="自動整理記憶" onChange={next => { saveAutoMemory(next); setMemory(loadAutoMemory()); }} /></span>
                    </div>
                </div>
            </section>
            {ask && (
                <ConfirmDialog
                    title={ask.range ? `全部改成隔 ${ask.range.min}～${ask.range.max} 天？` : `全部改成${ask.keep ? "打開" : say(ask.feature, ask.value)}？`}
                    message={`「${ask.feature.name}」會改到 ${ask.feature.people!.filter(person => willChange(person, ask)).length} 位角色。${ask.others ? `其中 ${ask.others} 位你另外設定過。` : ""}`}
                    confirmLabel="全部一起改"
                    extraAction={ask.others && (ask.range || ask.common !== ask.value) ? { label: `留著另外設定的 ${ask.others} 位`, onClick: () => apply(ask, false) } : undefined}
                    onConfirm={() => apply(ask, true)}
                    onCancel={() => { setAsk(null); setRangeReset(n => n + 1); }}
                />
            )}
        </div>
    );
}
