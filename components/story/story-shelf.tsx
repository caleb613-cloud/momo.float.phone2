"use client";

// 劇情的書架：打開劇情先到這裡。繼續上次、換一本、挑劇本、自己開一個都在這一頁，不用先進別的故事。

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { BackIcon } from "@/components/ui/back-icon";
import { ChevronRightIcon, UserGroupIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Avatar } from "@/components/ui/primitives";
import { NoOneHere } from "@/components/ui/no-one-here";
import { StoryAvatarCollage } from "@/components/story/story-pagination-manager";
import { StoryClothCover } from "@/components/story/story-cloth-cover";
import { StoryScriptCover, StoryScriptPages, type StorySheet } from "@/components/story/story-script-pages";
import type { Character } from "@/lib/character-types";
import { STORY_SCRIPT_BOOKS, type StoryScriptState } from "@/lib/story-scripts";
import { storyCastKey, storyLastLine, type StoryCast, type StoryShelfBook } from "@/lib/story-shelf";
import { loadStoryMessages } from "@/lib/story-storage";

/** 選著的那位排在很後面時，先捲到看得到 */
const showPicked = (node: HTMLElement | null) => {
  if (node?.parentElement) node.parentElement.scrollLeft = Math.max(0, node.offsetLeft - node.parentElement.offsetLeft - node.parentElement.clientWidth / 2 + 31);
};

/** 「我的故事」先列這幾本，其餘按「全部」 */
const FIRST_BOOKS = 3;

type Props = {
  books: StoryShelfBook[];
  /** 上次看的那一本 */
  lastKey: string;
  casts: StoryCast[];
  characters: Character[];
  pickable: Character[];
  generating: ReadonlySet<string>;
  formatTime: (iso: string) => string;
  chapterName: (n: number) => string;
  placeArt: (shell: HTMLElement) => void;
  onClose: () => void;
  onOpen: (book: StoryShelfBook) => void;
  onStartScript: (script: StoryScriptState, cast: StoryCast) => void;
  onStartBlank: (cast: StoryCast, options: { independent: boolean; opening: boolean }) => void;
  onCreateGroup: (characterIds: string[], name: string) => StoryCast | null;
};

const onMain = (book: StoryShelfBook) => (book.current.branchId || "main") === "main";
const branchOf = (book: StoryShelfBook) => (onMain(book) ? "主線劇情" : book.current.branchName || "分線劇情");

export function StoryShelf(props: Props) {
  const { books, casts, placeArt } = props;
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [sheet, setSheet] = useState<StorySheet | null>(null);
  const [ownOpen, setOwnOpen] = useState(false);
  const [independent, setIndependent] = useState(false);
  const last = books.find((book) => book.key === props.lastKey) ?? books[0];
  const [castKey, setCastKey] = useState(() => last?.key ?? (casts.length === 1 ? storyCastKey(casts[0]) : ""));
  /** 打開時就選好的那位；之後自己點的不再捲 */
  const [openedWith] = useState(castKey);
  const cast = casts.find((item) => storyCastKey(item) === castKey);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [groupName, setGroupName] = useState("");
  const lastId = last?.current.id ?? "", lastAt = last?.lastAt ?? "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const line = useMemo(() => (lastId ? storyLastLine(loadStoryMessages(lastId)) : ""), [lastId, lastAt]);

  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    placeArt(shell);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => placeArt(shell));
    observer.observe(shell);
    return () => observer.disconnect();
  }, [placeArt]);

  /** 「第一章・」；沒寫過的主線不算章，就不寫 */
  const chapterOf = (book: StoryShelfBook, dot = onMain(book)) => (book.chapter ? `第${props.chapterName(book.chapter)}章${dot ? "・" : ""}` : "");
  const writing = (book: StoryShelfBook) => book.sessions.some((session) => props.generating.has(session.id));
  const membersOf = (item: StoryCast) => item.characterIds.map((id) => props.characters.find((character) => character.id === id)).filter((member): member is Character => Boolean(member));

  const createGroup = () => {
    if (groupIds.length < 2) return;
    const fallback = groupIds.map((id) => props.characters.find((character) => character.id === id)?.name).filter(Boolean).join("、");
    const made = props.onCreateGroup(groupIds, groupName.trim() || fallback || "多人劇情");
    if (made) setCastKey(storyCastKey(made));
    setGroupOpen(false);
  };

  const picker = casts.length ? (
    <div className="story-meeting-characters story-cast-picker" role="group" aria-label="跟誰">
      {casts.map((item) => (
        <button key={storyCastKey(item)} type="button" ref={storyCastKey(item) === openedWith ? showPicked : undefined} aria-pressed={storyCastKey(item) === castKey} data-active={storyCastKey(item) === castKey ? "true" : undefined} onClick={() => setCastKey(storyCastKey(item))}>
          <StoryAvatarCollage characters={membersOf(item)} />
          <span>{item.name}</span>
        </button>
      ))}
      {props.pickable.length > 1 ? (
        <button type="button" onClick={() => { setGroupIds([]); setGroupName(""); setGroupOpen(true); }}>
          <i className="story-cast-more" aria-hidden="true"><UserGroupIcon width={20} strokeWidth={1.2} /></i>
          <span>找幾個人</span>
        </button>
      ) : null}
    </div>
  ) : (
    <p className="story-settings-note"><NoOneHere hidden={props.characters.length > 0}>還沒有角色卡，先建立或匯入一位。</NoOneHere></p>
  );

  const groupDialog = groupOpen ? (
    <div className="story-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setGroupOpen(false); }}>
      <section className="story-dialog" role="dialog" aria-modal="true" aria-label="找幾個人一起">
        <header><strong>找幾個人一起</strong><button type="button" aria-label="關閉" onClick={() => setGroupOpen(false)}><XMarkIcon width={16} /></button></header>
        <label className="story-settings-field"><span>這一組的名稱</span><input value={groupName} onChange={(event) => setGroupName(event.target.value)} placeholder="例如：週末小隊" /></label>
        <div className="story-group-picker">
          {props.pickable.map((character) => {
            const checked = groupIds.includes(character.id);
            return (
              <label key={character.id} data-selected={checked ? "true" : undefined}>
                <input type="checkbox" checked={checked} onChange={(event) => setGroupIds((current) => event.target.checked ? [...current, character.id] : current.filter((id) => id !== character.id))} />
                <Avatar src={character.avatar || undefined} name={character.name} size="md" />
                <span>{character.name}</span>
              </label>
            );
          })}
        </div>
        <p className="story-settings-note">至少選兩位。這一組有自己的故事，不會跟單人的混在一起。</p>
        <footer><button type="button" onClick={() => setGroupOpen(false)}>取消</button><button type="button" className="story-settings-primary" disabled={groupIds.length < 2} onClick={createGroup}>選好了</button></footer>
      </section>
    </div>
  ) : null;

  const shown = showAll ? books : books.slice(0, FIRST_BOOKS);
  return (
    <div className="story-app-shell story-shelf-shell" data-story-theme="paper" data-art="page" ref={shellRef}>
      <div className="story-settings-page story-shelf">
        <header className="story-settings-header">
          <button type="button" onClick={props.onClose} aria-label="關閉劇情"><BackIcon /></button>
          <strong>劇情</strong>
          <span />
        </header>
        <main className="story-settings-scroll">
          {last ? (
            <section className="story-settings-card">
              <h2>繼續上次</h2>
              <button type="button" className="story-shelf-last" onClick={() => props.onOpen(last)}>
                <span className="story-shelf-cover">
                  {last.current.script && !last.cover ? <StoryScriptCover bookId={last.current.script.bookId} theme="paper" /> : <StoryClothCover image={last.cover} name={last.cast.name} />}
                </span>
                <span>
                  <strong>{onMain(last) ? last.cast.name : branchOf(last)}</strong>
                  <small>{onMain(last) ? "" : `${last.cast.name}・`}{chapterOf(last)}{onMain(last) ? "主線劇情" : ""}</small>
                  {props.generating.has(last.current.id) ? <em role="status">撰寫中…</em> : line ? <q>{line}</q> : <small>還沒寫</small>}
                </span>
              </button>
            </section>
          ) : null}

          <section className="story-settings-card">
            <div className="story-shelf-head">
              <h2>我的故事</h2>
              {books.length > FIRST_BOOKS ? <button type="button" onClick={() => setShowAll((open) => !open)}>{showAll ? "收起" : `全部 ${books.length} 本`}</button> : null}
            </div>
            {books.length ? (
              <div className="story-shelf-list">
                {shown.map((book) => (
                  <button type="button" key={book.key} onClick={() => props.onOpen(book)}>
                    <span className="story-shelf-cover"><StoryClothCover image={book.cover} name={book.cast.name} /></span>
                    <span>
                      <strong>{book.cast.name}</strong>
                      {book.cast.ownerType === "group" ? <small>{membersOf(book.cast).map((member) => member.name).join("、")}</small> : null}
                      <small>{chapterOf(book, true)}{branchOf(book)}{book.sessions.length > 1 ? `・共 ${book.sessions.length} 章` : ""}</small>
                      {writing(book) ? <em role="status">撰寫中…</em> : <small>{book.lastAt ? props.formatTime(book.lastAt) : "還沒寫"}</small>}
                    </span>
                    <ChevronRightIcon width={16} aria-hidden="true" />
                  </button>
                ))}
              </div>
            ) : (
              <p className="story-settings-note">
                {props.pickable.length ? "還沒有。挑一本劇本，或自己開一個。" : <NoOneHere hidden={props.characters.length > 0}>還沒有角色卡，先建立或匯入一位，再來開始故事。</NoOneHere>}
              </p>
            )}
          </section>

          <section className="story-settings-card">
            <div className="story-shelf-head"><h2>劇本</h2><button type="button" onClick={() => setSheet({ kind: "scripts" })}>全部 {STORY_SCRIPT_BOOKS.length} 本</button></div>
            <div className="story-shelf-scripts">
              {STORY_SCRIPT_BOOKS.map((book) => (
                <button type="button" key={book.id} aria-label={book.title} onClick={() => setSheet({ kind: "script", bookId: book.id, from: "shelf" })}><StoryScriptCover bookId={book.id} theme="paper" titled /></button>
              ))}
            </div>
          </section>

          <button type="button" className="story-settings-row-button story-settings-entry story-shelf-own" onClick={() => setOwnOpen(true)}>
            <span><strong>自己開一個</strong><small>選好跟誰，從空白的一頁開始</small></span><ChevronRightIcon width={17} aria-hidden="true" />
          </button>
        </main>
      </div>

      {ownOpen ? (
        <div className="story-settings-page story-shelf-own-page" role="dialog" aria-label="自己開一個">
          <header className="story-settings-header">
            <button type="button" onClick={() => setOwnOpen(false)} aria-label="返回書架"><BackIcon /></button>
            <strong>自己開一個</strong>
            <span />
          </header>
          <main className="story-settings-scroll">
            <section className="story-settings-card"><h2>跟誰</h2>{picker}</section>
            <section className="story-settings-card">
              <label className="story-settings-toggle-row">
                <span><strong>獨立劇情分線</strong><small>{independent ? "不看他的記憶，寫的也不會進他的記憶" : "接著你們的記憶寫，寫的會進他的記憶"}</small></span>
                <input type="checkbox" checked={independent} onChange={(event) => setIndependent(event.target.checked)} />
              </label>
            </section>
          </main>
          <div className="story-sheet-foot">
            <button type="button" disabled={!cast} onClick={() => cast && props.onStartBlank(cast, { independent, opening: true })}>讓他先開場</button>
            <button type="button" data-on="" disabled={!cast} onClick={() => cast && props.onStartBlank(cast, { independent, opening: false })}>從空白開始</button>
          </div>
        </div>
      ) : null}

      <StoryScriptPages
        sheet={sheet}
        onSheet={setSheet}
        placeArt={placeArt}
        messages={[]}
        theme="paper"
        showArt
        cast={{ picker, ready: Boolean(cast) }}
        onStart={(script) => { if (cast) props.onStartScript(script, cast); }}
      />
      {groupDialog}
    </div>
  );
}
