"use client";

// 「生成配角」視窗的另外兩個來源：匯入角色卡、選已有的角色。
// 選好 → 填關係（可以請 AI 一次填好）→ 按下去才真的存。中途關掉什麼都不會留下。
import { useRef, useState } from "react";
import type { Character } from "@/lib/character-types";
import { BATCH_OUTCOME_LABEL, type BatchResultRow } from "@/lib/batch-import";
import { CAST_LABEL_MAX, existingCastRelations, hasCastApi, suggestCastRelations, type CastMember, type CastRelation } from "@/lib/npc-import";

export type NpcSource = "ai" | "card" | "existing";
/** plan：讀好、還沒存的卡片；選已有的是 null。dropped：她在這裡拿掉的 */
export type PickedCast = { plan: unknown; members: CastMember[]; notes: string[]; dropped?: string[] };
export type CastDone = { rows: BatchResultRow[]; members: CastMember[]; hidden: CastMember[]; relations: number };
export type CastActions = {
  /** 讀卡、問同名；還不存 */
  pickCards: (files: File[], mainId: string) => Promise<PickedCast>;
  confirm: (mainId: string, picked: PickedCast, relations: CastRelation[], allowAutoPost: boolean) => Promise<CastDone>;
  /** 正在問同名：這張紙先收起來，不疊兩層 */
  asking: boolean;
};

export function NpcSourceTabs({ value, disabled, onChange }: { value: NpcSource; disabled?: boolean; onChange: (source: NpcSource) => void }) {
  return (
    <div className="flex gap-2 mb-2" role="group" aria-label="配角從哪裡來">
      {([["ai", "AI 生成"], ["card", "匯入卡片"], ["existing", "選已有的"]] as const).map(([id, label]) => (
        <button key={id} type="button" aria-pressed={value === id} disabled={disabled} className={`wt-btn flex-1 ${value === id ? "wt-btn-primary" : ""}`} onClick={() => onChange(id)}>{label}</button>
      ))}
    </div>
  );
}

const keyOf = (from: string, to: string) => `${from}>${to}`;
const nameOf = (member: Pick<CastMember, "name">) => member.name.trim() || "未命名";
/** 配角彼此超過這麼多組時，沒寫關係的先收起來 */
const PAIRS_OPEN = 3;

export function NpcImportSheet({ source, characters, otherWorlds, targetId, actions, onTarget, onSource, onClose }: {
  source: "card" | "existing";
  /** 目前這個世界的角色 */
  characters: Character[];
  /** 別的世界還有沒有角色：有的話說明為什麼沒列 */
  otherWorlds: boolean;
  targetId: string;
  actions: CastActions;
  onTarget: (id: string) => void;
  onSource: (source: NpcSource) => void;
  onClose: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [picked, setPicked] = useState<PickedCast | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});
  /** 收合時照樣列出來的配角組；只在 AI 填好時更新，打字刪字不會讓那一列突然不見 */
  const [shown, setShown] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [allowAutoPost, setAllowAutoPost] = useState(false);
  const [busy, setBusy] = useState<"" | "read" | "ask" | "save">("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [done, setDone] = useState<CastDone | null>(null);

  const main = characters.find(c => c.id === targetId);
  const mainName = main?.name?.trim() || "主角";
  const others = characters.filter(c => c.id !== targetId);
  const chosen = checked.filter(id => others.some(c => c.id === id));
  const members = picked?.members ?? [];
  const people: CastMember[] = main ? [{ ...main, fresh: false }, ...members] : members;
  const known = new Map<string, string[]>();
  if (picked && main) for (const r of existingCastRelations(people.map(p => p.id))) known.set(keyOf(r.from, r.to), [...(known.get(keyOf(r.from, r.to)) ?? []), r.label]);
  const pairs = members.flatMap((a, i) => members.slice(i + 1).map(b => [a, b] as const));
  const folded = pairs.length > PAIRS_OPEN && !showAll;
  const visiblePairs = folded ? pairs.filter(([a, b]) => shown.includes(keyOf(a.id, b.id)) || known.has(keyOf(a.id, b.id)) || known.has(keyOf(b.id, a.id))) : pairs;

  function startWith(next: PickedCast) {
    setLabels({}); setShown([]); setShowAll(false); setError(""); setNote("");
    if (next.members.length > 0) setPicked(next);
    else setError(next.notes.join("\n") || "沒有選到可以當配角的角色");
  }

  async function readFiles(files: File[]) {
    if (files.length === 0 || busy || !main) return;
    setBusy("read"); setError("");
    try { startWith(await actions.pickCards(files, targetId)); }
    catch (err) { setError(err instanceof Error ? err.message : "沒有讀到角色卡，請再試一次"); }
    finally { setBusy(""); }
  }

  async function askAi() {
    if (busy) return;
    setBusy("ask"); setError(""); setNote("");
    try {
      const found = await suggestCastRelations(people);
      // 只填空著的：她自己寫的不蓋掉
      const blank = found.filter(r => !labels[keyOf(r.from, r.to)]?.trim());
      setLabels(prev => ({ ...prev, ...Object.fromEntries(blank.map(r => [keyOf(r.from, r.to), r.label])) }));
      setShown(pairs.filter(([a, b]) => [keyOf(a.id, b.id), keyOf(b.id, a.id)].some(key => labels[key]?.trim() || found.some(r => keyOf(r.from, r.to) === key))).map(([a, b]) => keyOf(a.id, b.id)));
      setNote(found.length > 0 ? `填好了 ${blank.length} 格，空著的是卡片裡沒寫到的。` : "卡片裡沒有寫到他們的關係，可以自己填。");
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(""); }
  }

  async function confirm() {
    if (!picked || busy) return;
    setBusy("save"); setError("");
    try {
      const inCast = new Set(people.map(p => p.id));
      const relations = Object.entries(labels).map(([key, label]) => { const [from, to] = key.split(">"); return { from, to, label: label.trim() }; })
        .filter(r => r.label && inCast.has(r.from) && inCast.has(r.to));
      setDone(await actions.confirm(targetId, picked, relations, allowAutoPost));
    } catch (err) { setError(err instanceof Error ? err.message : "沒有建立成功，請再試一次"); }
    finally { setBusy(""); }
  }

  const field = (from: Pick<CastMember, "id" | "name">, to: Pick<CastMember, "id" | "name">, label: string) => {
    const key = keyOf(from.id, to.id), old = known.get(key);
    return (
      <div className="flex-1 flex flex-col" style={{ minWidth: 0 }}>
        <label className="wt-paper-label" htmlFor={`npc-${key}`} style={{ overflowWrap: "anywhere" }}>{label}</label>
        <input id={`npc-${key}`} className="wt-paper-input" style={{ marginTop: "auto" }} maxLength={CAST_LABEL_MAX} disabled={Boolean(old) || busy !== ""} title={old ? "原本就有的關係，不會改" : undefined}
          value={old ? old.join("、") : labels[key] ?? ""} onChange={e => { const { value } = e.target; setLabels(prev => ({ ...prev, [key]: value })); }} />
      </div>
    );
  };

  const hiddenNames = done?.hidden.map(m => `「${nameOf(m)}」`).join("") ?? "";
  const reasons = done?.rows.filter(row => row.outcome === "fail" || row.outcome === "skip" || row.reason) ?? [];
  const canAsk = Boolean(main) && picked !== null && hasCastApi(targetId);

  return (
    <div className="wt-modal" style={actions.asking ? { display: "none" } : undefined} onClick={busy || (picked && !done) || chosen.length > 0 ? undefined : onClose}>
      <div className="wt-paper wt-paper-split" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
        <div className="wt-paper-kicker">{done ? "都加好了" : picked ? "他們的關係" : "生成配角"}</div>

        {done ? (
          <>
            <div className="wt-paper-scroll">
              <p className="wt-paper-hint" style={{ marginTop: 0, overflowWrap: "anywhere" }}>
                {done.members.map(m => `「${nameOf(m)}」`).join("")}現在是「{mainName}」的配角{done.relations > 0 ? `，連了 ${done.relations} 條關係` : ""}。
              </p>
              {done.hidden.length > 0 && <p className="wt-paper-hint">{done.hidden.length === done.members.length ? "" : hiddenNames}<span className="inline-block">不會出現在攻略本，</span><span className="inline-block">可以到「設定 › 角色顯示」改。</span></p>}
              {done.members.some(m => m.fresh) && <p className="wt-paper-hint"><span className="inline-block">主動寫信和定時日記先關著，</span><span className="inline-block">可以到「設定 › 主動功能」開。</span></p>}
              {reasons.map((row, i) => (
                <p key={i} className="wt-paper-hint" style={{ overflowWrap: "anywhere" }}>
                  {BATCH_OUTCOME_LABEL[row.outcome]}　{row.name || row.file}{row.reason ? `：${row.reason}` : ""}
                </p>
              ))}
            </div>
            <div className="wt-paper-foot"><div className="wt-paper-actions"><button className="wt-btn wt-btn-primary flex-1" onClick={onClose}>知道了</button></div></div>
          </>
        ) : !picked ? (
          <>
          <div className="wt-paper-scroll">
            <NpcSourceTabs value={source} disabled={busy !== ""} onChange={next => { setError(""); onSource(next); }} />
            <label className="wt-paper-label" htmlFor="npc-main">當誰的配角</label>
            <select id="npc-main" className="wt-paper-input" value={targetId} disabled={busy !== ""} onChange={e => onTarget(e.target.value)}>
              {characters.map(c => <option key={c.id} value={c.id}>{c.name || "未命名角色"}</option>)}
            </select>
            {source === "card" ? (
              <>
                <p className="wt-paper-hint">可以一次選好幾張 PNG 或 JSON。選好先填關係，最後按「建立」才會存。</p>
                <input ref={fileRef} type="file" multiple accept=".json,.png,image/png,application/json" className="hidden" aria-label="選角色卡"
                  onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ""; void readFiles(files); }} />
              </>
            ) : (
              <>
                <span className="wt-paper-label">選誰當配角</span>
                <div>
                  {others.map(c => (
                    <label key={c.id} className="wt-paper-check">
                      <input type="checkbox" checked={chosen.includes(c.id)} onChange={e => { const on = e.target.checked; setChecked(prev => on ? [...prev, c.id] : prev.filter(id => id !== c.id)); }} />
                      <span style={{ overflowWrap: "anywhere" }}>{c.name || "未命名角色"}</span>
                    </label>
                  ))}
                </div>
                <p className="wt-paper-hint" style={{ textWrap: "balance" }}>{others.length === 0 ? "這個世界沒有其他角色可以選。" : "只加上「配角」標籤和關係，人設和原本的關係不變。"}{otherWorlds ? "別的世界的角色，要先移到這個世界。" : ""}</p>
              </>
            )}
            {error && <p className="wt-paper-confirm mt-2" role="alert" style={{ whiteSpace: "pre-line" }}>{error}</p>}
            {characters.length === 0 && <p className="wt-paper-hint mt-2">還沒有角色，先建立一位主角。</p>}
          </div>
          <div className="wt-paper-foot">
            <div className="wt-paper-actions">
              <button className="wt-btn flex-1" onClick={onClose} disabled={busy !== ""}>取消</button>
              {source === "card"
                ? <button className="wt-btn wt-btn-primary flex-1" disabled={busy !== "" || !main} onClick={() => fileRef.current?.click()}>{busy === "read" ? "讀取中…" : "選角色卡"}</button>
                : <button className="wt-btn wt-btn-primary flex-1" disabled={chosen.length === 0 || !main} onClick={() => startWith({ plan: null, notes: [], members: chosen.map(id => ({ ...others.find(c => c.id === id)!, fresh: false })) })}>下一步</button>}
            </div>
          </div>
          </>
        ) : (
          <>
            <div className="wt-paper-scroll">
              {picked.notes.map((text, i) => <p key={i} className="wt-paper-confirm mb-2">{text}</p>)}
              <button type="button" className="wt-btn w-full" disabled={busy !== "" || !canAsk} onClick={() => void askAi()}>{busy === "ask" ? "填寫中…" : "請 AI 填關係"}</button>
              <p className="wt-paper-hint">{canAsk ? `會用 1 次 API，${members.length > 1 ? "全部卡片一起看" : "只看這張卡片和主角"}。卡片沒寫的會留空，自己填的不會被改。` : "還沒設定 API，可以先自己填；不填也可以。"}</p>
              {note && <p className="wt-paper-hint" role="status">{note}</p>}

              {members.map((member, index) => (
                <div key={member.id} className={index > 0 ? "mt-3 pt-3" : "mt-3"} style={index > 0 ? { borderTop: "1px solid var(--ui-hairline)" } : undefined}>
                  <div className="flex items-center gap-2">
                    <span className="wt-paper-kicker" style={{ marginBottom: 0, minWidth: 0, overflowWrap: "anywhere" }}>{nameOf(member)}</span>
                    <span className="wt-paper-spacer" />
                    {members.length > 1 && (
                      <button type="button" className="wt-btn wt-btn-danger wt-btn-small" style={{ borderColor: "color-mix(in srgb, var(--c-danger) 60%, transparent)" }} disabled={busy !== ""} onClick={() => setPicked({ ...picked, members: members.filter(m => m.id !== member.id), dropped: [...(picked.dropped ?? []), member.id] })}>移除</button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {main && field(member, main, `TA 是${mainName}的`)}
                    {main && field(main, member, `${mainName}是 TA 的`)}
                  </div>
                </div>
              ))}

              {pairs.length > 0 && (
                <div className="mt-4 pt-3" style={{ borderTop: "1px solid var(--ui-hairline)" }}>
                  <span className="wt-paper-kicker" style={{ marginBottom: 0 }}>配角彼此</span>
                  {visiblePairs.map(([a, b]) => (
                    <div key={keyOf(a.id, b.id)} className="flex gap-2">
                      {field(a, b, `${nameOf(a)}是${nameOf(b)}的`)}
                      {field(b, a, `${nameOf(b)}是${nameOf(a)}的`)}
                    </div>
                  ))}
                  {folded && visiblePairs.length < pairs.length && (
                    <button type="button" className="wt-btn w-full mt-3" onClick={() => setShowAll(true)}>再列出沒寫關係的 {pairs.length - visiblePairs.length} 組</button>
                  )}
                </div>
              )}

              {members.some(m => m.fresh) && (
                <label className="wt-paper-check mt-3">
                  <input type="checkbox" checked={allowAutoPost} disabled={busy !== ""} onChange={e => setAllowAutoPost(e.target.checked)} />
                  <span>加好友後允許自動發朋友圈（本批全部生效）</span>
                </label>
              )}
            </div>
            <div className="wt-paper-foot">
              {error && <p className="wt-paper-confirm mt-2" role="alert">{error}</p>}
              <div className="wt-paper-actions">
                <button className="wt-btn flex-1" onClick={onClose} disabled={busy !== ""}>取消</button>
                <button className="wt-btn wt-btn-primary flex-1" onClick={() => void confirm()} disabled={busy !== "" || !main}>{busy === "save" ? "儲存中…" : picked.plan === null ? "加成配角" : members.length > 1 ? `建立 ${members.length} 位` : "建立"}</button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
