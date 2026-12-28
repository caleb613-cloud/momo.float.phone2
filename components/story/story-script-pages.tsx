"use client";

// 劇情 App 的內頁：選劇本、開局、他現在以為的、故事檔案、結局。
// 疊在正文上面，不拆掉正文，關掉就回到原本讀到的地方。

import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { addStoryFileItem, buildStoryFile, editStoryFileItem, STORY_FILE_SECTIONS, type StoryEnding, type StoryFileEdit, type StoryFileItem, type StoryFileKind } from "@/lib/story-file";
import { cleanScriptAnswer, rollStoryDice, STORY_PACES, STORY_SCRIPT_BOOKS, storyScriptBook, storyScriptCover, type StoryPace, type StoryScriptState } from "@/lib/story-scripts";
import type { StoryMessage, StorySession } from "@/lib/story-storage";

export type StorySheet =
  | { kind: "scripts" }
  | { kind: "script"; bookId: string }
  | { kind: "know" }
  | { kind: "file" }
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

function GrowField({ value, onChange, placeholder, label, autoFocus, maxLength = 120 }: { value: string; onChange: (value: string) => void; placeholder?: string; label: string; autoFocus?: boolean; maxLength?: number }) {
  return (
    <span className="story-grow" data-value={value || placeholder}>
      <textarea rows={1} value={value} placeholder={placeholder} aria-label={label} autoFocus={autoFocus} maxLength={maxLength}
        onChange={(event) => onChange(event.target.value.replace(/\n/g, ""))} />
    </span>
  );
}

function KnowPage({ items, onHide }: { items: StoryFileItem[]; onHide: () => void }) {
  const beliefs = items.filter((item) => item.kind === "belief");
  const open = items.filter((item) => item.kind === "open");
  return (
    <div className="story-sheet-body">
      <h2>他相信的事</h2>
      {beliefs.length ? beliefs.map((item) => (
        <p key={item.id} className="story-sheet-line">
          {item.old ? <><s>{item.old.text}</s><em>{item.text}</em>{item.old.why ? <small>{item.old.why}</small> : null}</> : item.text}
        </p>
      )) : <p className="story-sheet-none">還沒有。故事往下走，會記在這裡。</p>}
      <h2>還沒解開的事</h2>
      {open.length ? open.map((item) => <p key={item.id} className="story-sheet-line">{item.done ? <s>{item.text}</s> : item.text}</p>)
        : <p className="story-sheet-none">目前沒有。</p>}
      <label className="story-sheet-hide story-settings-toggle-row">
        <span>顯示會劇透的內容<small>關掉後，這一頁和故事檔案的「還沒解開的事」都會藏起來。想看再到劇情設定打開。</small></span>
        <input type="checkbox" checked onChange={onHide} />
      </label>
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
    <div className="story-sheet-body">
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
    </div>
  );
}

type Props = {
  sheet: StorySheet | null;
  onSheet: (sheet: StorySheet | null) => void;
  session: StorySession;
  messages: StoryMessage[];
  theme: string;
  /** 有沒有書頁底圖；她自己設了背景時沒有 */
  showArt: boolean;
  wallpaper?: string;
  style?: CSSProperties;
  hideSpoilers: boolean;
  onHideSpoilers: () => void;
  onEdits: (edits: StoryFileEdit[]) => void;
  onStart: (script: StoryScriptState) => void;
  onShelve: () => void;
  onContinue: () => void;
};

export function StoryScriptPages({ sheet, onSheet, session, messages, theme, showArt, wallpaper, style, hideSpoilers, onHideSpoilers, onEdits, onStart, onShelve, onContinue }: Props) {
  // 填到一半退出去再回來還在；關掉劇情才清
  const [drafts, setDrafts] = useState<Record<string, { answers: Record<string, string>; pace: StoryPace }>>({});
  const needsFile = sheet?.kind === "know" || sheet?.kind === "file";
  const items = useMemo(() => (needsFile ? buildStoryFile(messages, session.fileEdits) : []), [needsFile, messages, session.fileEdits]);
  if (!sheet) return null;

  const close = () => onSheet(sheet.kind === "script" ? { kind: "scripts" } : null);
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
    foot = <><button type="button" onClick={() => start(true)}>隨機開始</button><button type="button" data-on="" onClick={() => start(false)}>照這樣開始</button></>;
  } else if (sheet.kind === "know") {
    title = "他現在以為的";
    body = <KnowPage items={items} onHide={() => { onHideSpoilers(); onSheet(null); }} />;
  } else if (sheet.kind === "file") {
    title = "故事檔案";
    body = <FilePage items={items} edits={session.fileEdits ?? []} hideSpoilers={hideSpoilers} onEdits={onEdits} />;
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
      className={`story-app-shell story-sheet story-session-${session.id}`}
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
            <div className="story-header-left"><button type="button" className="story-top-btn" onClick={close} aria-label={sheet.kind === "script" ? "返回劇本" : "返回劇情"}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 4.5 7.500 12l7.500 7.500" /></svg>
            </button></div>
            <div className="story-header-center"><span className="story-header-name">{title}</span></div>
            <div className="story-header-right" />
          </div>
        </div>
        <div className="story-stage" key={sheet.kind === "script" ? sheet.bookId : sheet.kind}><div className="story-stage-inner">{body}</div></div>
        {/* 還在打字就按：先不收鍵盤，不然按鈕會跟著移動、點空 */}
        {foot ? <div className="story-sheet-foot" onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()}>{foot}</div> : null}
      </div>
    </div>
  );
}

function StoryPageArt({ theme, ending }: { theme: string; ending: boolean }) {
  const [day, night] = ending ? ["/art/story-scripts/ending.webp", "/art/story-scripts/ending-dark.webp"] : ["/art/story/book.webp", "/art/story/book-dark.webp"];
  if (theme === "night") return <ArtBackdrop src={night} darkSrc={night} />;
  return <ArtBackdrop src={day} darkSrc={theme === "paper" ? night : undefined} />;
}
