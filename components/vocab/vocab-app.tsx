// components/vocab/vocab-app.tsx — 背單字：Leitner 間隔複習、錯題本、批次新增。
"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check, ChevronDown, Ellipsis, FileStack, Layers, Plus, RotateCw, Trash2, UsersRound, Volume2 } from "lucide-react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { PageShell } from "@/components/ui/page-shell";
import { loadCharacters } from "@/lib/character-storage";
import { visibleCharacters } from "@/lib/character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import { localDateString } from "@/lib/future-letters";
import {
  LEITNER_DAYS,
  VOCAB_CAP,
  VOCAB_KEY,
  VOCAB_SESSION_SIZE,
  addWords,
  applyAnswer,
  dueWords,
  hasVisibleText,
  loadVocab,
  readBulk,
  saveVocab,
  sayVocabCheer,
  type VocabWord,
} from "@/lib/vocab";
import { isCharacterGone } from "@/lib/gone";
import { kvReload } from "@/lib/kv-db";
import { isEnglishWord, pickEnglishVoice, splitPhonetic, type WordView } from "@/lib/vocab-speech";

type Tab = "review" | "words" | "wrong";
type AddMode = "one" | "bulk";
type CharLite = { id: string; name: string; avatar: string | null };
const LIST_PAGE = 80;
/** 沒有提示列的畫面（答題、單字庫）用全站的提示 */
const sayUnsaved = () => window.dispatchEvent(new CustomEvent("global-notice", { detail: UNREAD_NOTICE }));
const UNREAD_NOTICE = "單字庫這次沒讀到，還沒存；等一下再按一次";
const TABS = [["review", "複習"], ["words", "單字庫"], ["wrong", "錯題本"]] as const;
const pad2 = (n: number) => String(n).padStart(2, "0");
const shortDate = (date: string) => date.split("-").slice(1).map(Number).join("/");

/** 單字要占的寬度（以字高為 1）：最長的那一段放得進一行，整句太長時再縮小 */
function wordEms(text: string): number {
  const width = (part: string) => [...part].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0x2e7f ? 1.04 : /[mwMW]/.test(ch) ? 0.92 : 0.59), 0);
  return text.split(/\s+/).reduce((most, part) => Math.max(most, width(part)), Math.max(3, width(text) / 2.4));
}

function Avatar({ who }: { who: CharLite }) {
  return (
    <span className="vb-avatar" aria-hidden="true" style={who.avatar ? { backgroundImage: `url("${who.avatar}")` } : undefined}>
      {who.avatar ? "" : [...who.name][0]}
    </span>
  );
}

/** 裝置內建的英文語音；清單常常晚一點才到，有的 iPhone 不會通知，所以再補問幾次 */
function useEnglishVoice(): SpeechSynthesisVoice | null {
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(null);
  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === "undefined") return;
    const read = () => setVoice(pickEnglishVoice(synth.getVoices()));
    read();
    synth.addEventListener?.("voiceschanged", read);
    const timers = [400, 1500, 4000].map(ms => window.setTimeout(read, ms));
    return () => {
      synth.removeEventListener?.("voiceschanged", read);
      timers.forEach(clearTimeout);
    };
  }, []);
  return voice;
}

/** 小喇叭：再按一次從頭唸；換字、翻面、離開頁面就停。只停自己開口的，不動別處的聲音 */
function SpeakButton({ text, voice, off, onFail }: { text: string; voice: SpeechSynthesisVoice; off: boolean; /** 唸不出來 true；重新開始唸 false */ onFail?: (failed: boolean) => void }) {
  const [speaking, setSpeaking] = useState(false);
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  const stop = () => {
    if (!current.current) return;
    current.current = null;
    window.speechSynthesis.cancel();
    setSpeaking(false);
  };
  useEffect(() => {
    if (off) stop();
  }, [off]);
  useEffect(() => {
    const onHide = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      stop();
    };
  }, []);
  const speak = () => {
    stop();
    const said = new SpeechSynthesisUtterance(text);
    said.voice = voice;
    said.lang = voice.lang;
    said.rate = 0.9;
    const finish = (failed: boolean) => {
      if (current.current !== said) return;
      current.current = null;
      setSpeaking(false);
      if (failed) onFail?.(true);
    };
    said.onend = () => finish(false);
    // 被別的聲音打斷不算唸不出來
    said.onerror = event => finish(event.error !== "canceled" && event.error !== "interrupted");
    onFail?.(false);
    current.current = said;
    setSpeaking(true);
    window.speechSynthesis.speak(said);
  };
  return (
    <button type="button" className="vb-speak" aria-label={`唸 ${text}`} data-speaking={speaking ? "true" : undefined} disabled={off} onClick={speak}>
      <Volume2 size={23} aria-hidden="true" />
    </button>
  );
}

/** 疊在一起的紙：單字、空白頁、結果都寫在同一張卡上 */
function Paper({ children, over }: { children: ReactNode; over?: ReactNode }) {
  return <div className="vb-deck"><div className="vb-paper vb-note" data-rise={over ? "" : undefined}>{children}</div>{over}</div>;
}

function BookmarkShape({ on, size = 16 }: { on: boolean; size?: number }) {
  return (
    <svg className="vb-mark-shape" width={(size * 14.8) / 17.4} height={size} viewBox="0 0 14.8 17.4" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.05" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 .9h12.8v15.5L7.4 11.2 1 16.4z" />
    </svg>
  );
}

/** 兩層字疊出壓印：底下深色的邊，上面是帶紙紋的墨 */
function PressedWord({ text }: { text: string }) {
  return <span className="vb-word"><span className="vb-press">{text}</span><span className="vb-press is-ink" aria-hidden="true">{text}</span></span>;
}

function FrontFace({ view, mark, speaker }: { view: WordView; mark: ReactNode; speaker?: ReactNode }) {
  return (
    <>
      {mark}
      <i className="vb-gap" /><PressedWord text={view.word} /><i className="vb-gap" />
      {(view.phonetic || speaker) && <span className="vb-sound">{view.phonetic && <span className="vb-ipa">{view.phonetic}</span>}{speaker}</span>}
      <i className="vb-gap" /><span className="vb-turn" aria-hidden="true"><RotateCw size={16} />輕點翻面</span><i className="vb-gap" />
    </>
  );
}

function BackFace({ word, view, mark }: { word: VocabWord; view: WordView; mark: ReactNode }) {
  return (
    <>
      <span className="vb-small vb-corner">第 {word.box} 格</span>
      {mark}
      <span className="vb-back-word">{view.word}</span>
      <span className="vb-meaning" data-long={view.meaning.length > 20 ? "true" : undefined}>{view.meaning}</span>
      {word.example && <span className="vb-example">{word.example}</span>}
      <span className="vb-turn" aria-hidden="true"><RotateCw size={16} />翻回單字</span>
    </>
  );
}

/** 剛答完、正在離開的那張：只是畫面，不收點擊；答題和存檔都不等它 */
type Leaving = { key: number; word: VocabWord; flipped: boolean; remembered: boolean; height: number };
const LEAVE_MS = 420;
const CLOSE_MS = 170;
const isCalm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.querySelector('.phone-shell[data-ui-motion="off"]') !== null;

function LeavingCard({ card }: { card: Leaving }) {
  const view = splitPhonetic(card.word);
  const mark = <span className="vb-mark"><BookmarkShape on={Boolean(card.word.mark)} size={17.8} /></span>;
  return (
    <div className="vb-ghost" data-way={card.remembered ? "known" : "again"} aria-hidden="true" style={{ height: card.height || undefined, "--word-ems": wordEms(view.word) } as CSSProperties}>
      <div className="vb-paper vb-face">{card.flipped ? <BackFace word={card.word} view={view} mark={mark} /> : <FrontFace view={view} mark={mark} />}</div>
    </div>
  );
}

function WordRow({ word, tag, children }: { word: VocabWord; tag: string; children: ReactNode }) {
  const view = splitPhonetic(word);
  return (
    <li className="vb-row">
      <span className="vb-row-main"><span className="vb-row-word">{view.word}{word.mark && <span className="vb-row-mark" role="img" aria-label="有書籤"><BookmarkShape on size={11} /></span>}{view.phonetic && <span className="vb-small vb-row-ipa">{view.phonetic}</span>}</span><span className="vb-small">{view.meaning}</span></span>
      <span className="vb-small vb-row-tag">{tag}</span>
      {children}
    </li>
  );
}

export function VocabApp({ onClose }: { onClose: () => void }) {
  const [words, setWords] = useState<VocabWord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>("review");
  const [adding, setAdding] = useState<AddMode | null>(null);
  const [panel, setPanel] = useState<"menu" | "companion" | null>(null);
  const [closing, setClosing] = useState(false);
  const [leaving, setLeaving] = useState<Leaving[]>([]);
  /** 換分頁時內容從哪一邊進來 */
  const [side, setSide] = useState(0);
  const [box, setBox] = useState(0);
  const [onlyMarked, setOnlyMarked] = useState(false);
  const [chars, setChars] = useState<CharLite[]>([]);
  const [charId, setCharId] = useState("");
  // null＝還沒按第一個字：先把今天的第一張擺出來，按了才固定這一輪
  const [queue, setQueue] = useState<string[] | null>(null);
  /** 翻到背面的是哪一張：換了一張就一定是正面 */
  const [flippedId, setFlippedId] = useState<string | null>(null);
  /** 唸不出來的是哪一張 */
  const [muteId, setMuteId] = useState<string | null>(null);
  const [stats, setStats] = useState({ done: 0, forgot: 0 });
  // 這一輪誰陪了幾個：背到一半換人時，後來的人只算他陪的
  const withRef = useRef<Record<string, { done: number; forgot: number }>>({});
  const [cheer, setCheer] = useState<{ who: CharLite; line: string | null } | null>(null);
  const [wordIn, setWordIn] = useState("");
  const [meaningIn, setMeaningIn] = useState("");
  const [exampleIn, setExampleIn] = useState("");
  const [bulkIn, setBulkIn] = useState("");
  const [notice, setNotice] = useState("");
  const [shown, setShown] = useState(LIST_PAGE);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  useEffect(() => {
    setWords(loadVocab());
    const list = visibleCharacters("vocab", loadCharacters()).map(c => ({ id: c.id, name: c.name, avatar: c.avatar ?? null }));
    setChars(list);
    setCharId(pickDefaultCharacterId(list));
    setLoaded(true);
  }, []);

  // 別的分頁可能加過、刪過字：切回來時讀最新的
  useEffect(() => {
    const onShow = () => { if (!document.hidden) void kvReload(VOCAB_KEY).then(() => setWords(loadVocab())); };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, []);

  const timers = useRef(new Set<number>());
  const later = (run: () => void, ms: number) => {
    const id = window.setTimeout(() => { timers.current.delete(id); run(); }, ms);
    timers.current.add(id);
  };
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(id => clearTimeout(id));
  }, []);

  const closeTimer = useRef(0);
  const openPanel = (next: "menu" | "companion") => {
    clearTimeout(closeTimer.current);
    setClosing(false);
    setPanel(next);
  };
  const closePanel = () => {
    clearTimeout(closeTimer.current);
    if (isCalm()) {
      setPanel(null);
      return;
    }
    setClosing(true);
    closeTimer.current = window.setTimeout(() => { setClosing(false); setPanel(null); }, CLOSE_MS);
  };
  useEffect(() => () => clearTimeout(closeTimer.current), []);

  useEffect(() => {
    if (!panel) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closePanel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel]);

  const today = localDateString();
  const due = useMemo(() => dueWords(words, today), [words, today]);
  const wrongList = useMemo(
    () => words.filter(w => w.wrong > 0).sort((a, b) => (b.wrongAt ?? "").localeCompare(a.wrongAt ?? "")),
    [words],
  );
  const byId = useMemo(() => new Map(words.map(w => [w.id, w])), [words]);
  const boxCounts = useMemo(() => LEITNER_DAYS.map((_, i) => words.filter(w => w.box === i + 1).length), [words]);
  const markedCount = useMemo(() => words.filter(w => w.mark).length, [words]);
  const listed = useMemo(() => [...words].reverse().filter(w => (box === 0 || w.box === box) && (!onlyMarked || w.mark)), [words, box, onlyMarked]);
  const bulkRows = useMemo(() => readBulk(bulkIn).filter(item => item.row).length, [bulkIn]);
  const next = useMemo(() => {
    const date = words.reduce((min, w) => (w.due > today && (!min || w.due < min) ? w.due : min), "");
    return date ? { date, count: words.filter(w => w.due === date).length } : null;
  }, [words, today]);

  const tabCounts = { review: due.length, words: words.length, wrong: wrongList.length };

  /** 每次都從最新的存檔改起：拿畫面上那份整個存回去，會蓋掉別處剛加的、把別處刪掉的帶回來 */
  const commit = (change: (latest: VocabWord[]) => VocabWord[]): boolean => {
    const list = change(loadVocab());
    if (saveVocab(list) === false) return false;
    setWords(list);
    return true;
  };

  const goTab = (to: Tab) => {
    const order = TABS.map(([k]) => k);
    setSide(Math.sign(order.indexOf(to) - order.indexOf(tab)));
    setLeaving([]);
    setTab(to);
    setShown(LIST_PAGE);
    setNotice("");
    setConfirmId(null);
  };

  const openAdd = (mode: AddMode) => {
    clearTimeout(closeTimer.current);
    setClosing(false);
    setPanel(null);
    setLeaving([]);
    setNotice("");
    setAdding(mode);
  };

  const addOne = () => {
    if (!wordIn.trim() || !meaningIn.trim()) return;
    if (!hasVisibleText(wordIn) || !hasVisibleText(meaningIn)) {
      setNotice(`${hasVisibleText(wordIn) ? "意思" : "單字"}裡只有看不見的字，請重打一次`);
      return;
    }
    let full = false;
    const saved = commit(latest => {
      const added = addWords(latest, [{ word: wordIn, meaning: meaningIn, example: exampleIn }]);
      full = added.left.length > 0;
      return added.words;
    });
    if (full || !saved) {
      setNotice(full ? `最多 ${VOCAB_CAP} 個，先刪掉一些再加` : UNREAD_NOTICE);
      return;
    }
    setWordIn("");
    setMeaningIn("");
    setExampleIn("");
    setNotice("加進來了");
  };

  const addBulk = () => {
    const lines = readBulk(bulkIn);
    const rows = lines.flatMap(item => item.row ?? []);
    if (rows.length === 0) {
      setNotice("沒有看懂，每行寫「單字：意思」");
      return;
    }
    let left: typeof rows = [];
    const saved = commit(latest => {
      const added = addWords(latest, rows);
      left = added.left;
      return added.words;
    });
    if (!saved) {
      setNotice(UNREAD_NOTICE);
      return;
    }
    // 看不懂的、放不下的照原本貼的那一行留在輸入框，不改寫
    const kept = lines.filter(item => !item.row || left.includes(item.row));
    const unread = kept.length - left.length;
    setBulkIn(kept.map(item => item.line).join("\n"));
    setNotice((left.length > 0
      ? `最多 ${VOCAB_CAP} 個，加了 ${rows.length - left.length} 個，剩 ${left.length} 個放不下`
      : `加了 ${rows.length} 個`)
      + (unread > 0 ? `，${unread} 行看不懂，還留在框裡；每行寫「單字：意思」` : ""));
  };

  // 沒書籤的字不留這個欄位，跟舊資料一樣
  const toggleMark = (id: string) => commit(latest => latest.map(w => {
    if (w.id !== id) return w;
    const { mark, ...rest } = w;
    return mark ? rest : { ...rest, mark: true };
  }));

  const removeWord = (id: string) => {
    if (confirmId !== id) {
      setConfirmId(id);
      return;
    }
    setConfirmId(null);
    if (!commit(latest => latest.filter(w => w.id !== id))) { sayUnsaved(); return; }
    // 刪掉的是這一輪最後還沒答的那個：照已經答過的收尾
    if (queue !== null && stats.done > 0 && round.length === 1 && round[0] === id) sayCheer();
  };

  // 上一輪的那句晚到時，不要跑到新一輪的結尾
  const roundRef = useRef(0);
  const newRound = () => {
    roundRef.current += 1;
    setQueue(null);
    setFlippedId(null);
    setStats({ done: 0, forgot: 0 });
    withRef.current = {};
    setCheer(null);
  };

  // 背到一半去單字庫刪掉的字，這一輪就跳過
  const round = (queue ?? due.slice(0, VOCAB_SESSION_SIZE).map(w => w.id)).filter(id => byId.has(id));
  const card = round.length > 0 ? byId.get(round[0]) : undefined;
  const flipped = card !== undefined && flippedId === card.id;
  const roundSize = stats.done + round.length;
  const finished = queue !== null && !card && stats.done > 0;

  const deckRef = useRef<HTMLDivElement>(null);
  const leaveKey = useRef(0);
  const sayCheer = () => {
    const who = chars.find(c => c.id === charId);
    const tally = withRef.current[charId];
    if (!who || !tally || isCharacterGone(who.id)) return;
    const current = roundRef.current;
    setCheer({ who, line: null });
    void sayVocabCheer(who.id, tally.done, tally.forgot).then(line => { if (roundRef.current === current) setCheer({ who, line }); });
  };
  const answer = (remembered: boolean) => {
    if (!card) return;
    // 照答題的那一刻算日子：畫面可能是昨天開的
    const now = localDateString();
    let stale = false;
    if (!commit(latest => {
      // 別的分頁剛刪掉、或今天已經答過的：這一題不算，跳過
      stale = !latest.some(w => w.id === card.id && w.due <= now);
      return stale ? latest : latest.map(w => (w.id === card.id ? applyAnswer(w, remembered, now) : w));
    })) { sayUnsaved(); return; }
    if (stale) {
      const left = round.slice(1);
      setFlippedId(null);
      setQueue(left.length > 0 || stats.done > 0 ? left : null);
      if (left.length === 0 && stats.done > 0) sayCheer();
      return;
    }
    if (!isCalm()) {
      const key = ++leaveKey.current;
      const gone: Leaving = { key, word: card, flipped, remembered, height: deckRef.current?.offsetHeight ?? 0 };
      // 連按時前面幾張各走各的，最多留三張
      setLeaving(list => [...list.slice(-2), gone]);
      later(() => setLeaving(list => list.filter(c => c.key !== key)), LEAVE_MS);
    }
    const rest = round.slice(1);
    const tally = { done: stats.done + 1, forgot: stats.forgot + (remembered ? 0 : 1) };
    setStats(tally);
    const mine = withRef.current[charId] ?? { done: 0, forgot: 0 };
    withRef.current[charId] = { done: mine.done + 1, forgot: mine.forgot + (remembered ? 0 : 1) };
    setFlippedId(null);
    setQueue(rest);
    if (rest.length === 0) sayCheer();
  };

  const voice = useEnglishVoice();
  const view = card && splitPhonetic(card);
  const speakable = Boolean(voice && view && isEnglishWord(view.word));

  const companion = chars.find(c => c.id === charId);
  const companionRow = chars.length === 0 ? (
    <p className="vb-small vb-companion"><NoOneHere hidden={loaded && loadCharacters().length > 0}>還沒有角色，也可以直接背</NoOneHere></p>
  ) : companion && (
    <button type="button" className="vb-companion" aria-haspopup="dialog" aria-label={`誰陪你背：${companion.name}`} onClick={() => openPanel("companion")}>
      <Avatar who={companion} /><span className="vb-companion-name">{companion.name}</span><span className="vb-companion-tail">陪你背</span><ChevronDown size={16} aria-hidden="true" />
    </button>
  );

  const markButton = (back: boolean) => card && view && (
    <button type="button" className="vb-mark" aria-label={`${card.mark ? "取消書籤" : "加書籤"} ${view.word}`} aria-pressed={Boolean(card.mark)} disabled={back !== flipped} onClick={() => toggleMark(card.id)}>
      <BookmarkShape on={Boolean(card.mark)} size={17.8} />
    </button>
  );

  // 每一格各有幾個字；點一下到單字庫看那一格
  const spreadPeak = Math.max(...boxCounts, 1);
  const spread = words.length > 0 && (
    <section className="vb-spread">
      <h3 className="vb-small"><span>單字分布</span><span>全部 {words.length} 個</span></h3>
      <div className="vb-spread-row">
        {boxCounts.map((count, i) => (
          <button key={i} type="button" aria-label={`第 ${i + 1} 格，${count} 個`} onClick={() => { goTab("words"); setBox(i + 1); setOnlyMarked(false); }}>
            <strong>{count}</strong>
            <i aria-hidden="true"><b style={{ transform: `scaleX(${count / spreadPeak})` }} /></i>
            <span>{i + 1} 格</span>
          </button>
        ))}
      </div>
    </section>
  );

  const ghosts = leaving.length > 0 ? leaving.map(c => <LeavingCard key={c.key} card={c} />) : null;

  const review = (
    <div className="vb-review">
      <section className="vb-progress">
        <h2>今日複習</h2>
        {roundSize > 0 && <span className="vb-count" aria-hidden="true">{pad2(stats.done)} / {pad2(roundSize)}</span>}
        <div className="vb-line" role="progressbar" aria-label="本輪已複習" aria-valuemin={0} aria-valuemax={roundSize} aria-valuenow={stats.done}><i style={{ transform: `translateX(${roundSize ? (stats.done / roundSize) * 100 - 100 : -100}%)` }} /></div>
        <p className="vb-small" aria-live="polite">
          {card && <span className="vb-hush">還剩 {round.length} 個</span>}
          {card && muteId === card.id ? "這次唸不出來，再按一次喇叭試試" : card && queue === null && due.length > roundSize && `今天共 ${due.length} 個，這一輪先背 ${roundSize} 個`}
        </p>
      </section>

      {card && view ? (
        <>
          <div className="vb-deck" ref={deckRef}>
            {/* 換下一個字時整張換新（key），不會先看到下一個字的意思。翻面鈕鋪在紙底下、紙本身不收點擊，喇叭才不會連帶翻面 */}
            <div key={`${card.id}-${stats.done}`} className="vb-flash" data-rise={ghosts ? "" : undefined} data-flipped={flipped ? "true" : undefined}>
              <button type="button" className="vb-flip" onClick={() => setFlippedId(flipped ? null : card.id)} aria-label={flipped ? `${view.word}：${view.meaning}，翻回單字` : `${view.word}，看意思`} />
              <div className="vb-flash-inner" style={{ "--word-ems": wordEms(view.word) } as CSSProperties}>
                <div className="vb-paper vb-face">
                  <FrontFace view={view} mark={markButton(false)} speaker={speakable && voice ? <SpeakButton text={view.word} voice={voice} off={flipped} onFail={failed => setMuteId(failed ? card.id : null)} /> : undefined} />
                </div>
                <div className="vb-paper vb-face is-back" aria-hidden={!flipped}><BackFace word={card} view={view} mark={markButton(true)} /></div>
              </div>
            </div>
            {ghosts}
          </div>
          <div className="vb-actions">
            <button type="button" className="vb-pill" onClick={() => answer(false)}><RotateCw size={20} aria-hidden="true" />再練一次</button>
            <button type="button" className="vb-pill is-main" onClick={() => answer(true)}><Check size={22} aria-hidden="true" />記住了</button>
          </div>
          {companionRow}
          {spread}
        </>
      ) : finished ? (
        <>
          <Paper over={ghosts}>
            <h2 className="vb-note-title">這一輪完成</h2>
            <dl className="vb-score">
              <div><dt>記住了</dt><dd>{stats.done - stats.forgot}</dd></div>
              <div><dt>再練一次</dt><dd>{stats.forgot}</dd></div>
            </dl>
            <p className="vb-small">{stats.forgot > 0 ? "要再練的，明天會再出現" : `複習了 ${stats.done} 個，全都記得`}</p>
            {cheer && (
              <div className="vb-cheer" aria-live="polite">
                <Avatar who={cheer.who} />
                <p><span className="vb-small">{cheer.who.name}</span>{cheer.line ? <span className="vb-said">{cheer.line}</span> : <span className="vb-wait" role="status" aria-label="正在想一句話"><i /><i /><i /></span>}</p>
              </div>
            )}
          </Paper>
          <div className="vb-actions">
            <button type="button" className="vb-pill" onClick={() => goTab(stats.forgot > 0 ? "wrong" : "words")}>{stats.forgot > 0 ? "看錯題本" : "看單字庫"}</button>
            <button type="button" className="vb-pill is-main" onClick={newRound}>{due.length > 0 ? `再背 ${Math.min(due.length, VOCAB_SESSION_SIZE)} 個` : "回首頁"}</button>
          </div>
          {spread}
        </>
      ) : words.length === 0 ? (
        <>
          <Paper>
            <h2 className="vb-note-title">還沒有單字</h2>
            <p>加幾個想記的字，今天就能開始背</p>
          </Paper>
          <div className="vb-actions">
            <button type="button" className="vb-pill" onClick={() => openAdd("bulk")}><FileStack size={17} aria-hidden="true" />一次貼很多</button>
            <button type="button" className="vb-pill is-main" onClick={() => openAdd("one")}><Plus size={18} aria-hidden="true" />加單字</button>
          </div>
          {companionRow}
        </>
      ) : (
        <>
          <Paper>
            <h2 className="vb-note-title">今天都記完了</h2>
            {next && <p>下次複習是 {shortDate(next.date)}，有 {next.count} 個</p>}
          </Paper>
          <div className="vb-actions">
            <button type="button" className="vb-pill" onClick={() => goTab("words")}>看單字庫</button>
            <button type="button" className="vb-pill is-main" onClick={() => openAdd("one")}><Plus size={18} aria-hidden="true" />加單字</button>
          </div>
          {companionRow}
          {spread}
        </>
      )}
    </div>
  );

  const moreButton = <button type="button" className="vb-pill vb-more" onClick={() => setShown(s => s + LIST_PAGE)}>再看更多</button>;
  const peak = Math.max(...boxCounts, 1);

  const library = words.length === 0 ? (
    <div className="vb-list-empty">
      <Paper><h2 className="vb-note-title">單字庫是空的</h2><p>可以一個一個加，也可以一次貼很多</p></Paper>
      <div className="vb-actions">
        <button type="button" className="vb-pill" onClick={() => openAdd("bulk")}><FileStack size={17} aria-hidden="true" />一次貼很多</button>
        <button type="button" className="vb-pill is-main" onClick={() => openAdd("one")}><Plus size={18} aria-hidden="true" />加單字</button>
      </div>
    </div>
  ) : (
    <div className="vb-page">
      <div className="vb-boxes" role="group" aria-label="依分格看單字">
        {[words.length, ...boxCounts].map((count, i) => (
          <button key={i} type="button" className="vb-box" aria-pressed={box === i} aria-label={i === 0 ? `全部，${count} 個` : `第 ${i} 格，${count} 個`} onClick={() => { setBox(i); setShown(LIST_PAGE); setConfirmId(null); }}>
            <span className="vb-bar" aria-hidden="true"><i style={{ transform: `scaleY(${i === 0 ? 1 : count ? Math.max(0.08, count / peak) : 0})` }} /></span>
            <strong>{count}</strong>
            <span>{i === 0 ? "全部" : `${i} 格`}</span>
          </button>
        ))}
      </div>
      <div className="vb-lead-row">
        <p className="vb-small vb-lead">{box === 0 ? `全部 ${words.length} 個，新加的在最上面` : `第 ${box} 格，隔 ${LEITNER_DAYS[box - 1]} 天複習`}</p>
        <button type="button" className="vb-only" aria-pressed={onlyMarked} onClick={() => { setOnlyMarked(v => !v); setShown(LIST_PAGE); setConfirmId(null); }}><BookmarkShape on={onlyMarked} size={13} />書籤 {markedCount}</button>
      </div>
      {listed.length === 0 ? <p className="vb-blank">{onlyMarked ? (markedCount === 0 ? "還沒有加書籤，單字卡右上角可以加" : "這一格沒有加書籤的字") : "這一格現在沒有單字"}</p> : (
        <ul key={`${box}-${onlyMarked}`} className="vb-paper vb-list vb-swap">
          {listed.slice(0, shown).map(w => (
            <WordRow key={w.id} word={w} tag={`第 ${w.box} 格`}>
              <button type="button" className="vb-row-btn" data-armed={confirmId === w.id ? "1" : "0"} aria-label={confirmId === w.id ? undefined : `刪除 ${w.word}`} onClick={() => removeWord(w.id)} onBlur={() => setConfirmId(c => (c === w.id ? null : c))}>
                {confirmId === w.id ? "確定刪？" : <Trash2 size={17} aria-hidden="true" />}
              </button>
            </WordRow>
          ))}
        </ul>
      )}
      {listed.length > shown && moreButton}
    </div>
  );

  const mistakes = wrongList.length === 0 ? (
    <div className="vb-list-empty"><Paper><h2 className="vb-note-title">錯題本是空的</h2><p>現在沒有要再練的字</p></Paper></div>
  ) : (
    <div className="vb-page">
      <div className="vb-progress">
        <h2>忘過的字</h2>
        <span className="vb-count">{wrongList.length} 個</span>
      </div>
      <ul className="vb-paper vb-list">
        {wrongList.slice(0, shown).map(w => (
          <WordRow key={w.id} word={w} tag={`忘過 ${w.wrong} 次`}>
            <button type="button" className="vb-row-btn" aria-label={`把 ${w.word} 移出錯題本`} onClick={() => commit(latest => latest.map(x => (x.id === w.id ? { ...x, wrong: 0, wrongAt: undefined } : x)))}>移出</button>
          </WordRow>
        ))}
      </ul>
      {wrongList.length > shown && moreButton}
      <p className="vb-small vb-lead">移出只是從錯題本拿掉，單字還在</p>
    </div>
  );

  const addPage = (
    <div className="vb-page vb-add">
      <div className="vb-switch" role="group" aria-label="怎麼加">
        {([["one", "加一個"], ["bulk", "一次貼很多"]] as const).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={adding === k} onClick={() => { setAdding(k); setNotice(""); }}>{label}</button>
        ))}
      </div>
      {adding === "one" ? (
        <div className="vb-paper vb-form">
          <label>單字<input value={wordIn} autoCapitalize="none" onChange={e => setWordIn(e.target.value)} /></label>
          <label>意思<input value={meaningIn} onChange={e => setMeaningIn(e.target.value)} /></label>
          <label>例句（可不填）<input value={exampleIn} onChange={e => setExampleIn(e.target.value)} /></label>
        </div>
      ) : (
        <div className="vb-paper vb-form">
          <label>每行一個，單字和意思中間用「：」或「-」隔開
            <textarea rows={9} autoCapitalize="none" placeholder={"例如\napple：蘋果\nbanana - 香蕉"} value={bulkIn} onChange={e => { setBulkIn(e.target.value); setNotice(""); }} />
          </label>
        </div>
      )}
      <p role="status" className="vb-small vb-notice">{notice || (adding === "bulk" && bulkIn.trim() ? `看得懂 ${bulkRows} 個` : "")}</p>
      {adding === "one"
        ? <button type="button" className="vb-pill is-main vb-submit" disabled={!wordIn.trim() || !meaningIn.trim()} onClick={addOne}>加進來</button>
        : <button type="button" className="vb-pill is-main vb-submit" disabled={!bulkIn.trim()} onClick={addBulk}>全部加入</button>}
    </div>
  );

  const actions = (
    <>
      <button type="button" className="page-back-btn" aria-label="加單字" onClick={() => openAdd("one")}><Plus size={24} strokeWidth={1.4} /></button>
      <button type="button" className="page-back-btn" aria-label="更多" aria-haspopup="dialog" aria-expanded={panel === "menu"} onClick={() => openPanel("menu")}><Ellipsis size={22} strokeWidth={1.7} /></button>
    </>
  );

  return (
    <PageShell
      className="vb-app"
      title={adding ? "加單字" : "背單字"}
      onBack={adding ? () => { setAdding(null); setNotice(""); } : onClose}
      rightAction={adding ? undefined : actions}
      footer={
        <>
          <ArtBackdrop src="/art/vocab/leaf-shadows.webp" darkSrc="/art/vocab/leaf-shadows-dark.webp" tone="#e9ede4" />
          {!adding && (
            <nav className="vb-tabs" aria-label="背單字分頁">
              {TABS.map(([k, label]) => (
                <button key={k} type="button" aria-current={tab === k ? "page" : undefined} onClick={() => goTab(k)}>{label}{tabCounts[k] > 0 && <span className="vb-tab-count">{tabCounts[k]}</span>}</button>
              ))}
              <i className="vb-dot" aria-hidden="true" style={{ transform: `translateX(${TABS.findIndex(([k]) => k === tab) * 100}%)` }} />
            </nav>
          )}
          {panel && (
            <div className="vb-overlay" data-panel={panel} data-closing={closing ? "" : undefined} onClick={closePanel}>
              {panel === "menu" ? (
                <div className="vb-paper vb-menu" role="dialog" aria-label="更多" onClick={e => e.stopPropagation()}>
                  <button type="button" onClick={() => openAdd("bulk")}><FileStack size={18} aria-hidden="true" />一次貼很多</button>
                  <button type="button" onClick={() => { closePanel(); setBox(0); setOnlyMarked(false); goTab("words"); }}><Layers size={18} aria-hidden="true" />單字分布</button>
                  {chars.length > 0 && <button type="button" onClick={() => setPanel("companion")}><UsersRound size={18} aria-hidden="true" />誰陪你背</button>}
                </div>
              ) : (
                <div className="vb-paper vb-sheet" role="dialog" aria-label="誰陪你背" onClick={e => e.stopPropagation()}>
                  <h2>誰陪你背</h2>
                  <div className="vb-people">
                    {chars.map(c => (
                      <button key={c.id} type="button" aria-pressed={c.id === charId} onClick={() => { setCharId(c.id); closePanel(); }}>
                        <Avatar who={c} /><span>{c.name}</span>{c.id === charId && <Check size={18} aria-hidden="true" />}
                      </button>
                    ))}
                  </div>
                  <button type="button" className="vb-pill" onClick={closePanel}>關閉</button>
                </div>
              )}
            </div>
          )}
        </>
      }
    >
      {loaded && <div key={adding ? "add" : tab} className="vb-view" style={{ "--side": adding ? 0 : side, "--rise": adding ? 1 : 0 } as CSSProperties}>{adding ? addPage : tab === "review" ? review : tab === "words" ? library : mistakes}</div>}
    </PageShell>
  );
}
