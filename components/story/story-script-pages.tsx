"use client";

// 劇情 App 的內頁：選劇本、開局、故事檔案（記下的事、他以為的、世界狀態）、結局。
// 疊在正文上面，不拆掉正文，關掉就回到原本讀到的地方。

import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { addStoryFileItem, buildStoryFile, editStoryFileItem, STORY_FILE_SECTIONS, type StoryEnding, type StoryFileEdit, type StoryFileItem, type StoryFileKind } from "@/lib/story-file";
import { cleanScriptAnswer, rollStoryDice, STORY_PACES, STORY_SCRIPT_BOOKS, storyScriptBook, storyScriptCover, type StoryPace, type StoryScriptState } from "@/lib/story-scripts";
import type { StoryMessage, StorySession } from "@/lib/story-storage";
import { buildStoryWorld, lockStoryWorldItem, removeStoryWorldItem, saveStoryWorldItem, STORY_WORLD_SECTIONS, type StoryWorldCheck, type StoryWorldEdit, type StoryWorldItem, type StoryWorldValue } from "@/lib/story-world";

export type StorySheet =
  | { kind: "scripts" }
  | { kind: "script"; bookId: string; /** 直接從書架點開：返回到書架，不經過劇本清單 */ from?: "shelf" }
  | { kind: "file"; tab?: "belief" | "world" }
  | { kind: "ending"; messageId: string };

/** 這一頁現在用不用夜晚的圖：「夜讀」一律用，「紙白」跟著深色模式 */
const nightArt = (theme: string) => theme === "night"
  || (theme === "paper" && typeof document !== "undefined" && document.documentElement.dataset.floatTheme === "dark" && document.documentElement.dataset.floatDark !== undefined);

export function StoryScriptCover({ bookId, theme, titled = false }: { bookId: string; theme: string; titled?: boolean }) {
  return (
    <span className="story-script-cover">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={storyScriptCover(bookId, nightArt(theme))} alt="" width={420} height={640} loading="lazy" decoding="async" draggable={false} />
      {titled ? <span>{storyScriptBook(bookId)?.title}</span> : null}
    </span>
  );
}

const Icon = ({ d }: { d: string }) => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const PEN = "M4 20l1-4L16.5 4.500a2 2 0 0 1 3 3L8 19z";
const LOCK = "M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3";

function GrowField({ value, onChange, placeholder, label, autoFocus, maxLength = 120 }: { value: string; onChange: (value: string) => void; placeholder?: string; label: string; autoFocus?: boolean; maxLength?: number }) {
  return (
    <span className="story-grow" data-value={value || placeholder}>
      <textarea rows={1} value={value} placeholder={placeholder} aria-label={label} autoFocus={autoFocus} maxLength={maxLength}
        onChange={(event) => onChange(event.target.value.replace(/([^\s])\n+(?=\S)/g, "$1 ").replace(/\n/g, ""))} />
    </span>
  );
}

function BeliefPage({ items }: { items: StoryFileItem[] }) {
  const beliefs = items.filter((item) => item.kind === "belief");
  return (
    <div className="story-belief">
      {beliefs.length ? beliefs.map((item) => (
        <p key={item.id} className="story-sheet-line">
          {item.done ? <s>{item.text}</s> : item.old ? <><s>{item.old.text}</s><em>{item.text}</em>{item.old.why ? <small>{item.old.why}</small> : null}</> : item.text}
        </p>
      )) : <p className="story-sheet-none">還沒有。故事往下走，會記在這裡。</p>}
    </div>
  );
}

function FilePage({ items, edits, hideSpoilers, onEdits }: { items: StoryFileItem[]; edits: StoryFileEdit[]; hideSpoilers: boolean; onEdits: (edits: StoryFileEdit[]) => void }) {
  const [editing, setEditing] = useState<{ item?: StoryFileItem; kind: StoryFileKind; text: string } | null>(null);
  const done = (text: string | null) => {
    if (!editing) return;
    const next = text?.replace(/\s+/g, " ").trim();
    if (editing.item) {
      if (text === null) onEdits(editStoryFileItem(edits, editing.item, null));
      else if (next && next !== editing.item.text) onEdits(editStoryFileItem(edits, editing.item, next));
    } else if (next) onEdits(addStoryFileItem(edits, editing.kind, next));
    setEditing(null);
  };
  const editor = editing ? (
    <div className="story-sheet-edit" key="editor">
      <GrowField autoFocus label={editing.item ? "修改這條" : "補一條"} value={editing.text} placeholder={editing.item ? undefined : STORY_FILE_SECTIONS.find((section) => section.kind === editing.kind)?.add}
        onChange={(text) => setEditing({ ...editing, text })} />
      <div onMouseDown={(event) => event.preventDefault()}>
        {editing.item ? <button type="button" onClick={() => done(null)}>刪掉這條</button> : null}
        <button type="button" onClick={() => setEditing(null)}>取消</button>
        <button type="button" data-on="" disabled={!editing.text.trim()} onClick={() => done(editing.text)}>{editing.item ? "改好了" : "補好了"}</button>
      </div>
    </div>
  ) : null;
  return (
    <>
      {STORY_FILE_SECTIONS.filter((section) => section.kind !== "open" || !hideSpoilers).map((section) => {
        const rows = items.filter((item) => item.kind === section.kind);
        return (
          <section key={section.kind}>
            <h2>{section.title}<button type="button" aria-label={`${section.title}補一條`} onClick={() => setEditing({ kind: section.kind, text: "" })}>＋ 補一條</button></h2>
            {rows.map((item) => editing?.item?.id === item.id ? editor : (
              <button type="button" key={item.id} className="story-sheet-line" onClick={() => setEditing({ item, kind: item.kind, text: item.text })}>
                <span>{item.done ? <s>{item.text}</s> : item.text}</span><Icon d={PEN} />
              </button>
            ))}
            {editing && !editing.item && editing.kind === section.kind ? editor : null}
            {!rows.length && !(editing && editing.kind === section.kind) ? <p className="story-sheet-none">還沒有。</p> : null}
          </section>
        );
      })}
    </>
  );
}

type WorldDraft = { value: StoryWorldValue; item?: StoryWorldItem; check?: StoryWorldCheck };

/** 一條寫成畫面上的樣子：上面是現在怎樣，下面小字是誰、哪一段改的 */
function worldRow(item: StoryWorldItem): { text: string; note: string } {
  if (item.kind === "scene") return { text: item.text, note: "" };
  if (item.kind === "person") return { text: `${item.who}：${item.text}`, note: item.to ?? "" };
  if (item.kind === "relation") return { text: item.text, note: `${item.who}對${item.to}` };
  if (item.kind === "secret") return { text: item.who, note: `知道的人：${item.text}` };
  if (item.kind === "item") return { text: `${item.who}：${item.text}`, note: "" };
  return { text: item.who, note: item.text };
}

function WorldPage({ messages, session, hideSpoilers, onWorld }: { messages: StoryMessage[]; session: StorySession; hideSpoilers: boolean; onWorld: (updates: Pick<StorySession, "worldOn"> | Pick<StorySession, "worldEdits">) => void }) {
  const [draft, setDraft] = useState<WorldDraft | null>(null);
  const edits = useMemo(() => session.worldEdits ?? [], [session.worldEdits]);
  const { items, checks } = useMemo(() => buildStoryWorld(messages, edits), [messages, edits]);
  // 第幾段：跟書頁下面的數字同一個算法
  const pages = useMemo(() => new Map(messages.filter((message) => message.role !== "system").map((message, index) => [message.id, { page: index + 1, message }])), [messages]);
  const save = (next: StoryWorldEdit[]) => { onWorld({ worldEdits: next }); setDraft(null); };
  const source = (item: { from?: string; mine?: boolean }) => {
    const hit = item.from ? pages.get(item.from) : undefined;
    return item.mine ? "你寫的" : hit ? `第 ${hit.page} 段` : "";
  };
  const editor = (current: WorldDraft) => {
    const { value, item, check } = current;
    const section = STORY_WORLD_SECTIONS.find((entry) => entry.kind === value.kind)!;
    const slot = value.kind === "scene" ? "who" : "to";
    const patch = (next: Partial<StoryWorldValue>) => setDraft({ ...current, value: { ...value, ...next } });
    const clean = (text = "") => text.replace(/\s+/g, " ").trim();
    const next: StoryWorldValue = { kind: value.kind, who: clean(value.who), ...(value.to ? { to: clean(value.to) } : {}), text: clean(value.text) };
    const ready = Boolean(next.who && (next.text || value.kind === "open") && (next.to || (value.kind !== "person" && value.kind !== "relation")));
    /** 改了字還沒按「改好了」就鎖：連改的一起鎖 */
    const edited = item && ready && (next.who !== item.who || (next.to ?? "") !== (item.to ?? "") || next.text !== item.text) ? { ...item, ...next, mine: true } : item;
    const from = item?.from && !item.mine ? pages.get(item.from)?.message : check ? pages.get(check.from)?.message : undefined;
    return (
      <div className="story-sheet-edit story-world-edit" key="editor">
        {check ? (
          <div className="story-world-pick" role="group" aria-label="記在哪一類">
            {STORY_WORLD_SECTIONS.map((entry) => <button type="button" key={entry.kind} aria-pressed={entry.kind === value.kind}
              onClick={() => patch({ kind: entry.kind, who: entry.choices && entry.kind === "scene" ? entry.choices[0] : value.kind === "scene" ? "" : value.who, to: entry.kind === "person" ? entry.choices![0] : undefined })}>{entry.title}</button>)}
          </div>
        ) : null}
        {section.choices ? (
          <div className="story-world-pick" role="group" aria-label={`${section.title}的哪一項`}>
            {section.choices.map((choice) => <button type="button" key={choice} aria-pressed={value[slot] === choice} onClick={() => patch({ [slot]: choice })}>{choice}</button>)}
          </div>
        ) : null}
        {section.who ? <GrowField label={section.who} autoFocus={!item && !check} value={value.who} placeholder={section.who} onChange={(who) => patch({ who })} /> : null}
        {section.to ? <GrowField label={section.to} value={value.to ?? ""} placeholder={section.to} onChange={(to) => patch({ to })} /> : null}
        <GrowField label={section.text} autoFocus={Boolean(item) || (!section.who && !check)} value={value.text} placeholder={section.text} onChange={(text) => patch({ text })} />
        {from ? <p className="story-world-from">第 {pages.get(from.id)?.page} 段：{(from.renderedContent || from.rawContent).replace(/<[^>]*>/g, "").replace(/[*_#]/g, "").replace(/\s+/g, " ").trim().replace(/^([\s\S]{60})[\s\S]+$/, "$1…")}</p> : null}
        <div onMouseDown={(event) => event.preventDefault()}>
          {item ? <button type="button" onClick={() => save(removeStoryWorldItem(edits, item))}>刪掉</button> : null}
          {item ? <button type="button" aria-pressed={Boolean(item.locked)} onClick={() => save(lockStoryWorldItem(edits, edited!, !item.locked))}>{item.locked ? "解開鎖" : "鎖住"}</button> : null}
          {check ? <button type="button" onClick={() => save(removeStoryWorldItem(edits, check))}>不用記</button> : null}
          <button type="button" onClick={() => setDraft(null)}>取消</button>
          <button type="button" data-on="" disabled={!ready} onClick={() => save(saveStoryWorldItem(check ? removeStoryWorldItem(edits, check) : edits, items, next, item?.id))}>{item ? "改好了" : "記下來"}</button>
        </div>
      </div>
    );
  };
  const toggle = (
    <label className="story-sheet-hide story-settings-toggle-row">
      <span>記住這一局的世界狀態<small>{session.worldOn ? "跟著每一段一起更新，續寫時照著寫。關掉後不再更新，記過的會留著。" : "從下一段開始記，前面寫過的不會改。只用在這一局，不進角色記憶，也不帶到聊天。"}</small></span>
      <input type="checkbox" checked={Boolean(session.worldOn)} onChange={(event) => { setDraft(null); onWorld({ worldOn: event.target.checked }); }} />
    </label>
  );
  if (!session.worldOn && !items.length && !checks.length) return <><p className="story-sheet-none">這一局還沒開始記。</p>{toggle}</>;
  const visibleChecks = hideSpoilers ? checks.filter((check) => check.guess?.kind !== "secret" && check.guess?.kind !== "open" && !/^[\s\p{P}\p{S}]*(?:秘密|祕密|未了)/u.test(check.raw)) : checks;
  return (
    <>
      {visibleChecks.length ? (
        <section>
          <h2>待核對</h2>
          <p className="story-world-from">這幾條沒寫完或看不懂，還沒算數，原本的沒有動。</p>
          {visibleChecks.map((check) => draft?.check?.id === check.id ? editor(draft) : (
            <button type="button" key={check.id} className="story-sheet-line" onClick={() => setDraft({ check, value: check.guess ?? { kind: "person", who: "", to: "在哪", text: check.raw } })}>
              <span>{check.raw.replace(/\s*[｜|]\s*/g, "，")}<small>{source(check)}</small></span><Icon d={PEN} />
            </button>
          ))}
        </section>
      ) : null}
      {STORY_WORLD_SECTIONS.filter((section) => !hideSpoilers || (section.kind !== "secret" && section.kind !== "open")).map((section) => {
        const rows = items.filter((item) => item.kind === section.kind);
        // 場景照地點、時間排；人物同一個人放一起
        if (section.kind === "scene") rows.sort((a, b) => section.choices!.indexOf(a.who) - section.choices!.indexOf(b.who));
        const grouped = section.kind === "person" ? [...new Set(rows.map((item) => item.who))].flatMap((who) => rows.filter((item) => item.who === who)) : rows;
        const adding = draft && !draft.item && !draft.check && draft.value.kind === section.kind;
        return (
          <section key={section.kind}>
            <h2>{section.title}<button type="button" aria-label={`${section.title}補一條`} onClick={() => setDraft({ value: { kind: section.kind, who: section.kind === "scene" ? section.choices![0] : "", ...(section.kind === "person" ? { to: section.choices![0] } : {}), text: "" } })}>＋ 補一條</button></h2>
            {grouped.map((item) => {
              if (draft?.item?.id === item.id) return editor(draft);
              const { text, note } = worldRow(item);
              return (
                <button type="button" key={item.id} className="story-sheet-line" onClick={() => setDraft({ item, value: item })}>
                  <span>{text}<small>{[note, source(item), item.locked ? "鎖住" : ""].filter(Boolean).join("・")}</small></span><Icon d={item.locked ? LOCK : PEN} />
                </button>
              );
            })}
            {adding ? editor(draft) : null}
            {!rows.length && !adding ? <p className="story-sheet-none">還沒有。</p> : null}
          </section>
        );
      })}
      {toggle}
    </>
  );
}

type Props = {
  sheet: StorySheet | null;
  onSheet: (sheet: StorySheet | null) => void;
  /** 書頁邊緣落在哪裡，跟正文那本同一套算法 */
  placeArt: (shell: HTMLElement) => void;
  /** 在書架上挑劇本時還沒有 */
  session?: StorySession;
  messages: StoryMessage[];
  /** 開局頁最上面選跟誰 */
  cast?: { picker: ReactNode; ready: boolean };
  theme: string;
  /** 有沒有書頁底圖；她自己設了背景時沒有 */
  showArt: boolean;
  wallpaper?: string;
  style?: CSSProperties;
  hideSpoilers?: boolean;
  onEdits?: (edits: StoryFileEdit[]) => void;
  onWorld?: (updates: Pick<StorySession, "worldOn"> | Pick<StorySession, "worldEdits">) => void;
  onStart?: (script: StoryScriptState) => void;
  onShelve?: () => void;
  onContinue?: () => void;
};
const nothing = () => undefined;

export function StoryScriptPages({ sheet, onSheet, placeArt, session, messages, cast, theme, showArt, wallpaper, style, hideSpoilers = false, onEdits = nothing, onWorld = nothing, onStart = nothing, onShelve = nothing, onContinue = nothing }: Props) {
  // 填到一半退出去再回來還在；關掉劇情才清
  const [drafts, setDrafts] = useState<Record<string, { answers: Record<string, string>; pace: StoryPace }>>({});
  const needsFile = sheet?.kind === "file" && sheet.tab !== "world";
  const items = useMemo(() => (needsFile ? buildStoryFile(messages, session?.fileEdits) : []), [needsFile, messages, session?.fileEdits]);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const open = Boolean(sheet);
  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!open || !shell) return;
    placeArt(shell);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => placeArt(shell));
    observer.observe(shell);
    return () => observer.disconnect();
  }, [open, placeArt]);
  if (!sheet) return null;

  const close = () => onSheet(sheet.kind === "script" && sheet.from !== "shelf" ? { kind: "scripts" } : null);
  let title = "", body: ReactNode = null, foot: ReactNode = null;

  if (sheet.kind === "scripts") {
    title = "劇本";
    body = (
      <div className="story-sheet-body">
        <p className="story-sheet-lead">挑一本。他還是他，只是換個開頭。</p>
        <div className="story-script-shelf">
          {STORY_SCRIPT_BOOKS.map((book) => (
            <button type="button" key={book.id} onClick={() => onSheet({ kind: "script", bookId: book.id })}>
              <StoryScriptCover bookId={book.id} theme={theme} titled />
              <small>{book.blurb[0]}<br />{book.blurb[1]}</small>
            </button>
          ))}
        </div>
      </div>
    );
  } else if (sheet.kind === "script") {
    const book = storyScriptBook(sheet.bookId) ?? STORY_SCRIPT_BOOKS[0];
    const draft = drafts[book.id] ?? { answers: {}, pace: "normal" as StoryPace };
    const patch = (next: Partial<typeof draft>) => setDrafts((all) => ({ ...all, [book.id]: { ...draft, ...next } }));
    const start = (random: boolean) => {
      const answers = Object.fromEntries(Object.entries(draft.answers).map(([id, text]) => [id, cleanScriptAnswer(text)]).filter(([, text]) => text));
      setDrafts((all) => { const { [book.id]: _used, ...rest } = all; return rest; });
      onStart({ bookId: book.id, answers, pace: draft.pace, ...(random ? { dice: rollStoryDice() } : {}) });
    };
    title = book.title;
    body = (
      <div className="story-sheet-body">
        <div className="story-script-top">
          <p className="story-sheet-lead">想到什麼填什麼，<br />空著的會替你想好。</p>
          <StoryScriptCover bookId={book.id} theme={theme} />
        </div>
        <p className="story-sheet-lead">這是另外的故事：不看他的記憶，寫的也不會進他的記憶，回到聊天他不記得。想讓他記得，寫完到「目錄」按「結束並加入記憶」。</p>
        {cast ? <div className="story-script-field story-script-cast"><span>跟誰</span>{cast.picker}</div> : null}
        {book.fields.map((field) => (
          <label key={field.id} className="story-script-field">
            <span>{field.label}</span>
            <GrowField label={field.label} value={draft.answers[field.id] ?? ""} placeholder={`例如：${field.hint}`} onChange={(text) => patch({ answers: { ...draft.answers, [field.id]: text } })} />
          </label>
        ))}
        <div className="story-script-field">
          <span>步調</span>
          <div className="story-script-pace" role="group" aria-label="步調">
            {STORY_PACES.map((pace) => <button type="button" key={pace.id} aria-pressed={draft.pace === pace.id} onClick={() => patch({ pace: pace.id })}>{pace.label}</button>)}
          </div>
        </div>
      </div>
    );
    const waiting = Boolean(cast && !cast.ready);
    foot = <><button type="button" disabled={waiting} onClick={() => start(true)}>隨機開始</button><button type="button" data-on="" disabled={waiting} onClick={() => start(false)}>照這樣開始</button></>;
  } else if (!session) {
    return null;
  } else if (sheet.kind === "file") {
    title = "故事檔案";
    // 關掉劇透時沒有「他以為的」，停在那一頁的回到記下的事
    const tab = sheet.tab === "belief" && hideSpoilers ? undefined : sheet.tab;
    const tabs = [[undefined, "記下的事"], ["belief", "他以為的"], ["world", "世界狀態"]] as const;
    body = (
      <div className="story-sheet-body">
        <div className="story-script-pace story-file-tabs" role="group" aria-label="看哪一種">
          {tabs.filter(([id]) => id !== "belief" || !hideSpoilers).map(([id, label]) => (
            <button type="button" key={label} aria-pressed={tab === id} onClick={() => onSheet({ kind: "file", tab: id })}>{label}</button>
          ))}
        </div>
        {tab === "world" ? <WorldPage key={session.id} messages={messages} session={session} hideSpoilers={hideSpoilers} onWorld={onWorld} />
          : tab === "belief" ? <BeliefPage items={items} />
          : <FilePage items={items} edits={session.fileEdits ?? []} hideSpoilers={hideSpoilers} onEdits={onEdits} />}
      </div>
    );
  } else {
    const ending: StoryEnding | undefined = messages.find((message) => message.id === sheet.messageId)?.ending;
    if (!ending) return null;
    // 結局後面已經接著寫了：按鈕只是回去讀，不會再寫一段
    const isLast = [...messages].reverse().find((message) => message.role !== "system")?.id === sheet.messageId;
    title = session.branchName || storyScriptBook(session.script?.bookId)?.title || "結局";
    body = (
      <div className="story-sheet-body story-ending">
        <small>結局</small>
        <h1>{ending.title}</h1>
        <hr />
        {/* 一個短句一塊：換行只換在標點後面，不把詞拆開 */}
        {ending.text.split("\n").map((line, index) => <p key={index}>{line.split(/(?<=[，。；？！、])/).map((part, i) => <span key={i}>{part}</span>)}</p>)}
      </div>
    );
    foot = <>
      <button type="button" aria-pressed={Boolean(session.shelvedAt)} onClick={onShelve}>{session.shelvedAt ? "移出書架" : "收進書架"}</button>
      <button type="button" data-on="" onClick={() => { onSheet(null); if (isLast) onContinue(); }}>{isLast ? "接著寫之後的日子" : "回到故事"}</button>
    </>;
  }

  return (
    <div
      ref={shellRef}
      className={`story-app-shell story-sheet${session ? ` story-session-${session.id}` : ""}`}
      data-story-theme={theme}
      data-art={showArt ? "on" : "off"}
      data-sheet={sheet.kind}
      data-foot={foot ? "" : undefined}
      style={style}
      role="dialog"
      aria-label={title}
      // 正文有左右滑關閉，在這一頁滑動不要帶到它
      onTouchStart={(event) => event.stopPropagation()}
      onTouchMove={(event) => event.stopPropagation()}
      onTouchEnd={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onMouseMove={(event) => event.stopPropagation()}
      onMouseUp={(event) => event.stopPropagation()}
    >
      {showArt ? <StoryPageArt theme={theme} ending={sheet.kind === "ending" || sheet.kind === "file"} /> : null}
      {wallpaper ? <div className="story-wallpaper-layer" style={{ backgroundImage: `url(${wallpaper})` }} /> : null}
      {sheet.kind === "file" ? <div className="story-file-paper" aria-hidden="true" /> : null}
      <div className="story-shell-inner">
        <div className="story-header">
          <div className="story-header-safe-area" />
          <div className="story-header-content">
            <div className="story-header-left"><button type="button" className="story-top-btn" onClick={close} aria-label={sheet.kind === "script" && sheet.from !== "shelf" ? "返回劇本" : session ? "返回劇情" : "返回書架"}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 4.5 7.500 12l7.500 7.500" /></svg>
            </button></div>
            <div className="story-header-center"><span className="story-header-name">{title}</span></div>
            <div className="story-header-right" />
          </div>
        </div>
        <div className="story-stage" key={sheet.kind === "script" ? sheet.bookId : sheet.kind === "file" ? sheet.tab ?? "file" : sheet.kind}><div className="story-stage-inner">{body}</div></div>
        {/* 還在打字就按：先不收鍵盤，不然按鈕會跟著移動、點空 */}
        {foot ? <div className="story-sheet-foot" onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()}>{foot}</div> : null}
      </div>
    </div>
  );
}

function StoryPageArt({ theme, ending }: { theme: string; ending: boolean }) {
  const [day, night] = ending ? ["/art/story-scripts/ending.webp", "/art/story-scripts/ending-dark.webp"] : ["/art/story/book.webp", "/art/story/book-dark-read.webp"];
  const className = ending ? undefined : "story-book-art";
  if (theme === "night") return <ArtBackdrop className={className} src={night} darkSrc={night} />;
  return <ArtBackdrop className={className} src={day} darkSrc={theme === "paper" ? night : undefined} />;
}
