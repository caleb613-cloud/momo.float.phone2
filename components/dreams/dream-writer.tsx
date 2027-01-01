"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BackIcon } from "@/components/ui/back-icon";
import { Feather, PenLine, Send, Sparkles, Sunrise } from "lucide-react";
import { DREAM_STYLE_LABELS, DREAM_STYLE_NOTES, DREAM_STYLES, type DreamStyle } from "@/lib/style-texts";
import {
    DREAM_CUT_MESSAGES,
    DREAM_STORY_FAIL_MESSAGE,
    editDreamStoryTurn,
    generateDreamStoryTurn,
    loadDreamStories,
    loadDreamStyle,
    saveDreamStyle,
    isDreamStoryEnded,
    newDreamStory,
    patchDreamStory,
    type DreamStory,
    type DreamStoryAction,
} from "@/lib/dream-story";

import { measureDreamReadPosition, resolveDreamReadPosition, saveDreamReadPosition } from "@/lib/dream-read-position";
import { ErrorText } from "@/components/ui/error-text";
import { claimAcrossTabs, getGenerationNote, isGenerationRunning, runGenerationOnce, takeGenerationFailure } from "@/lib/generation-runs";
import { useGenerationRunning } from "@/lib/use-generation-running";
import { readPageDraft, useDraftOnHide, usePageDraft, writePageDraft } from "@/lib/use-page-draft";
import { GENERATION_INPUT_RECOVERED_EVENT, beginGenerationJournal, giveBackInput, takeRecoveredInput } from "@/lib/generation-journal";

type Props = {
    characterId: string;
    characterName: string;
    /** 打開舊的夢接著讀／接著寫；沒有就是新的一場 */
    story: DreamStory | null;
    onClose: () => void;
};


/** 寫一場夢：開頭可給主題或第一句（或留空），之後每輪她寫一步、或按「繼續」讓夢自己往下。 */
export function DreamWriter({ characterId, characterName, story: initial, onClose }: Props) {
    const [story, setStory] = useState<DreamStory | null>(initial);
    // 還沒開始就返回，主題留著（每個角色分開，開始後清掉）
    const [seed, setSeed] = usePageDraft<string>(`dream-seed:${characterId}`, "");
    // 新的一場照夢境劇場上次選的；打開舊的照那場自己的
    const [style, setStyle] = useState<DreamStyle>(() => initial?.style ?? loadDreamStyle());
    // 他知不知道這是夢：開場選，開始後固定
    const [aware, setAware] = useState<boolean>(initial?.aware === true);
    // 接著寫的那句還沒送出就離開：照這場夢記著，回來還在
    const inputDraftKey = (id: string) => `dream-input:${id}`;
    const [input, setInput] = useState<string>(() => initial ? readPageDraft(inputDraftKey(initial.id), "") : "");
    const started = Boolean(story && story.turns.length > 0);
    const ended = isDreamStoryEnded(story);
    // 關掉這頁也會寫完存好；回來照樣看得到正在寫，不會再送一次
    const runKey = `dream-write:${characterId}`;
    // 沒寫成的退回原本那一場；新的一場（主題）用角色記。跟底稿的名字同一個
    const inputKeyOf = (id: string | undefined) => `dream:${id ?? characterId}`;
    const inputKey = inputKeyOf(started ? story!.id : undefined);
    const busy = useGenerationRunning(runKey);
    const [waking, setWaking] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const mountedRef = useRef(true);
    const typedRef = useRef("");
    typedRef.current = started ? input : seed;
    const runningStoryRef = useRef<string | undefined>(undefined);
    /** 離開時要記住的那句；正在送出的不記，沒寫成會另外退回來 */
    const unsentRef = useRef({ id: "", text: "" });
    const sendingRef = useRef(false);
    unsentRef.current = { id: started ? story!.id : "", text: ended ? "" : input };
    useDraftOnHide(unsentRef.current.id ? inputDraftKey(unsentRef.current.id) : "", sendingRef.current ? "" : unsentRef.current.text);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            const { id, text } = unsentRef.current;
            if (id) writePageDraft(inputDraftKey(id), sendingRef.current ? "" : text);
        };
    }, []);
    useEffect(() => {
        if (busy) {
            runningStoryRef.current = getGenerationNote(runKey);
            return;
        }
        // 離開期間寫完的那段接回來；沒寫成就說原因
        const finishedId = runningStoryRef.current;
        runningStoryRef.current = undefined;
        const saved = finishedId ? loadDreamStories().find(item => item.id === finishedId) : undefined;
        if (saved && (!story || story.id === saved.id || story.turns.length === 0)) {
            setStory(saved);
            setStyle(saved.style);
        }
        const failure = takeGenerationFailure(runKey);
        if (failure) setError(failure);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [busy, runKey]);
    // 沒收到就中斷（失敗、重新整理、被關掉）：她寫的放回輸入框
    useEffect(() => {
        const restore = () => {
            // 沒有地方放的先留著
            if (ended) return;
            // 已經在寫別的：退回來的先留著，下次打開再放回去
            if (typedRef.current.trim()) return;
            const text = takeRecoveredInput(inputKey);
            if (text && started) setInput(text);
            else if (text) setSeed(text);
        };
        restore();
        window.addEventListener(GENERATION_INPUT_RECOVERED_EVENT, restore);
        return () => window.removeEventListener(GENERATION_INPUT_RECOVERED_EVENT, restore);
    }, [inputKey, started, ended]);
    // 長按（或右鍵）一段 → 選單 → 編輯：比照私聊
    const [menuIndex, setMenuIndex] = useState<number | null>(null);
    const [editIndex, setEditIndex] = useState<number | null>(null);
    const [editText, setEditText] = useState("");
    const pressTimer = useRef<number | null>(null);
    const pressStart = useRef<{ x: number; y: number } | null>(null);

    function clearPress() {
        if (pressTimer.current !== null) window.clearTimeout(pressTimer.current);
        pressTimer.current = null;
        pressStart.current = null;
    }
    function turnPressProps(i: number) {
        return {
            onPointerDown: (e: React.PointerEvent) => {
                clearPress(); // 又多一指按下來：前一個不算長按
                if (busy || editIndex !== null || e.isPrimary === false) return;
                pressStart.current = { x: e.clientX, y: e.clientY };
                pressTimer.current = window.setTimeout(() => { setMenuIndex(i); clearPress(); }, 500);
            },
            onPointerMove: (e: React.PointerEvent) => {
                const s = pressStart.current;
                if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) clearPress();
            },
            onPointerUp: clearPress,
            onPointerCancel: clearPress,
            onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); if (!busy && editIndex === null) setMenuIndex(i); },
        };
    }
    function startEdit(i: number) {
        setMenuIndex(null);
        setEditIndex(i);
        setEditText(story?.turns[i]?.text ?? "");
    }
    function saveEdit() {
        if (!story || editIndex === null) return;
        try {
            const updated = editDreamStoryTurn(story, editIndex, editText);
            setStory(updated);
            setEditIndex(null);
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : "存不了，再試一次");
        }
    }
    function renderTurnMenu(i: number) {
        if (menuIndex !== i) return null;
        return (
            <div className="dream-turn-menu" role="menu" onPointerDown={e => e.stopPropagation()}>
                <button type="button" role="menuitem" className="dream-turn-menu-btn" onClick={() => startEdit(i)}>編輯</button>
                <button type="button" role="menuitem" className="dream-turn-menu-btn" onClick={() => setMenuIndex(null)}>取消</button>
            </div>
        );
    }
    function renderEditor(i: number) {
        return (
            <div className="dream-edit">
                <textarea className="dream-input dream-edit-input" value={editText} autoFocus
                    onChange={e => setEditText(e.target.value)} rows={Math.min(14, Math.max(4, editText.split("\n").length + 2))}
                    aria-label="編輯這一段" />
                <div className="dream-edit-actions">
                    <button type="button" className="dream-btn" onClick={() => setEditIndex(null)}>取消</button>
                    <button type="button" className="dream-btn dream-btn-primary" onClick={saveEdit} disabled={!editText.trim()}>儲存</button>
                </div>
            </div>
        );
    }
    const scrollRef = useRef<HTMLDivElement>(null);
    // 打開編輯時只捲正文，讓「取消／儲存」露出來
    useEffect(() => {
        const el = scrollRef.current;
        const actions = editIndex === null ? null : el?.querySelector(".dream-edit-actions");
        if (!el || !actions) return;
        const hidden = actions.getBoundingClientRect().bottom + 12 - el.getBoundingClientRect().bottom;
        if (hidden > 0) el.scrollTop += hidden;
    }, [editIndex]);
    const turnCount = story?.turns.length ?? 0;
    const lastCut = story?.turns[story.turns.length - 1]?.cut;

    // 生成完捲到新內容的開頭（段首對齊上方、留一點空間），不追到段尾；她自己滑過就不搶
    const scrollAnchorRef = useRef<{ index: number; resumeFrom?: number } | null>(null);
    const userScrolledRef = useRef(false);

    // 讀到哪裡：捲動停下、切到背景、離開時記下來，回來停在原處
    const storyIdRef = useRef(story?.id);
    storyIdRef.current = turnCount > 0 ? story?.id : undefined;
    const readTimerRef = useRef<number | null>(null);
    const rememberPosition = useCallback(() => {
        if (readTimerRef.current !== null) window.clearTimeout(readTimerRef.current);
        readTimerRef.current = null;
        const el = scrollRef.current;
        const id = storyIdRef.current;
        // 畫面收起來時量不到高度，不要把位置記成最上面
        if (!el || !id || el.clientHeight === 0) return;
        const base = el.getBoundingClientRect().top - el.scrollTop;
        const turns = [...el.querySelectorAll<HTMLElement>("[data-turn]")].map(node => {
            const rect = node.getBoundingClientRect();
            return { top: rect.top - base, height: rect.height };
        });
        const position = measureDreamReadPosition(turns, el.scrollTop);
        if (position) saveDreamReadPosition(id, position);
    }, []);
    const onReadScroll = () => {
        if (readTimerRef.current !== null) window.clearTimeout(readTimerRef.current);
        readTimerRef.current = window.setTimeout(rememberPosition, 200);
    };
    useLayoutEffect(() => {
        const el = scrollRef.current;
        if (el && initial && initial.turns.length > 0) {
            const { turn, ratio } = resolveDreamReadPosition(initial.id, initial.turns.length);
            const place = () => {
                const node = el.querySelector<HTMLElement>(`[data-turn="${turn}"]`);
                if (!node) return;
                const rect = node.getBoundingClientRect();
                const top = rect.top - el.getBoundingClientRect().top + el.scrollTop;
                el.scrollTop = Math.max(0, Math.round(top + ratio * rect.height - 16));
            };
            place();
            // 進場動畫或字型載入後高度會變：下一格再對一次
            requestAnimationFrame(place);
        }
        // 捲動停下就記過了；離開網頁那一刻畫面會變形、量不準，只有剛捲完還沒記的才補記
        const flush = () => { if (readTimerRef.current !== null) rememberPosition(); };
        const onHide = () => { if (document.visibilityState === "hidden") flush(); };
        document.addEventListener("visibilitychange", onHide);
        window.addEventListener("pagehide", flush);
        return () => {
            document.removeEventListener("visibilitychange", onHide);
            window.removeEventListener("pagehide", flush);
            rememberPosition();
        };
        // 只在打開這場夢時定位一次
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const markUserScroll = () => { if (busy) userScrolledRef.current = true; };

    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        if (busy) {
            // 剛按下：讓「正在寫」的提示出現在眼前
            if (!userScrolledRef.current) el.scrollTo({ top: el.scrollHeight, behavior: "auto" });
            return;
        }
        const anchor = scrollAnchorRef.current;
        scrollAnchorRef.current = null;
        if (!anchor || userScrolledRef.current) return;
        const turnEl = el.querySelector<HTMLElement>(`[data-turn="${anchor.index}"]`);
        if (!turnEl) return;
        const offset = turnEl.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
        // 接著寫：停在接上去的地方，往上留兩行讓她接得上前文
        const target = anchor.resumeFrom !== undefined ? offset + Math.max(0, anchor.resumeFrom - 56) : offset - 16;
        el.scrollTo({ top: Math.max(0, target), behavior: "auto" });
    }, [turnCount, busy, story]);

    function changeStyle(next: DreamStyle) {
        setStyle(next);
        saveDreamStyle(next);
        if (story && story.turns.length > 0 && story.style !== next) {
            setStory(patchDreamStory(story.id, stored => ({ ...stored, style: next })) ?? { ...story, style: next });
        }
    }

    async function run(action: DreamStoryAction) {
        if (isGenerationRunning(runKey)) return;
        // 改到一半沒存就往下寫，會照舊的那段寫
        if (editIndex !== null && editText !== story?.turns[editIndex]?.text) {
            setError("有一段改到一半，先按儲存或取消");
            return;
        }
        setEditIndex(null);
        sendingRef.current = action.kind === "user";
        setWaking(action.kind === "wake");
        const base = story && story.turns.length > 0 ? { ...story, style } : newDreamStory(characterId, seed, style, aware);
        userScrolledRef.current = false;
        if (action.kind === "resume" && base.turns.length > 0) {
            const lastIndex = base.turns.length - 1;
            const lastEl = scrollRef.current?.querySelector<HTMLElement>(`[data-turn="${lastIndex}"]`);
            scrollAnchorRef.current = { index: lastIndex, resumeFrom: lastEl?.offsetHeight ?? 0 };
        } else {
            scrollAnchorRef.current = { index: base.turns.length };
        }
        setError(null);
        const written = action.kind === "user" ? action.text.trim() : base.turns.length === 0 ? base.seed : "";
        const ownerId = base.turns.length > 0 ? base.id : characterId;
        try {
            const next = await runGenerationOnce(runKey, async () => {
                // 輪到這頁寫了才留底稿，而且拿著底稿的鎖：別的分頁不會拿走，這頁也不會清到別頁的
                const release = await claimAcrossTabs(inputKeyOf(ownerId));
                const journal = release ? beginGenerationJournal("dream", ownerId, written || undefined) : null;
                try {
                    return await generateDreamStoryTurn(base, action);
                } finally {
                    journal?.end();
                    release?.();
                }
            }, base.id);
            setStory(next);
            if (action.kind === "user") setInput("");
            if (base.turns.length === 0) setSeed("");
        } catch (e) {
            if (!mountedRef.current && written) giveBackInput(inputKeyOf(ownerId), written);
            setError(e instanceof Error ? e.message : DREAM_STORY_FAIL_MESSAGE);
        } finally {
            sendingRef.current = false;
        }
    }

    return (
        <div className="dream-writer" role="dialog" aria-modal="true" aria-label="寫一場夢">
            <div className="dream-header">
                <button className="dream-back-btn" onClick={onClose} aria-label="返回"><BackIcon /></button>
                <h2 className="dream-title">寫一場夢</h2>
                <div className="dream-seg" role="radiogroup" aria-label="寫法">
                    {DREAM_STYLES.map(s => (
                        <button key={s} role="radio" aria-checked={style === s} className="dream-seg-btn" data-active={style === s}
                            onClick={() => changeStyle(s)} disabled={busy}>
                            {DREAM_STYLE_LABELS[s]}
                        </button>
                    ))}
                </div>
            </div>
            <p className="style-note dream-writer-note" aria-live="polite">{DREAM_STYLE_NOTES[style]}</p>

            <div className="dream-writer-scroll" ref={scrollRef} onScroll={onReadScroll} onWheel={markUserScroll} onTouchMove={markUserScroll}>
                {!started ? (
                    <div className="dream-writer-start">
                        <p className="dream-intro">和{characterName}一起做一場夢。夢裡什麼都可能發生，醒來後只留在夢境劇場。</p>
                        <textarea className="dream-input dream-seed-input" value={seed} onChange={e => setSeed(e.target.value)}
                            placeholder="主題或第一句（留空就讓他自己夢）" maxLength={300} rows={3} disabled={busy} />
                        <div className="dream-seg dream-aware-seg" role="radiogroup" aria-label={`${characterName}知不知道這是夢`}>
                            {([false, true] as const).map(v => (
                                <button key={String(v)} role="radio" aria-checked={aware === v} className="dream-seg-btn" data-active={aware === v}
                                    onClick={() => setAware(v)} disabled={busy}>
                                    {v ? "他知道這是夢" : "他以為是真的"}
                                </button>
                            ))}
                        </div>
                        <button className="dream-btn dream-btn-primary dream-generate-btn" onClick={() => run({ kind: "start" })} disabled={busy}>
                            <Sparkles size={16} />{busy ? "正在入夢…" : "開始做夢"}
                        </button>
                    </div>
                ) : (
                    <div className="dream-prose">
                        {story!.seed && <p className="dream-prose-seed">{story!.seed}</p>}
                        {story!.turns.map((t, i) => editIndex === i ? (
                            <div key={i} data-turn={i}>{t.role === "wake" && <div className="dream-wake-divider">醒來之後</div>}{renderEditor(i)}</div>
                        ) : t.role === "user" ? (
                            <div key={i} data-turn={i} className="dream-turn" data-menu={menuIndex === i} {...turnPressProps(i)}>
                                <p className="dream-prose-user">{t.text}</p>
                                {renderTurnMenu(i)}
                            </div>
                        ) : t.role === "wake" ? (
                            <div key={i} data-turn={i} className="dream-turn dream-prose-char dream-prose-wake" data-menu={menuIndex === i} {...turnPressProps(i)}>
                                <div className="dream-wake-divider">醒來之後</div>
                                {t.text.split(/\n+/).filter(p => p.trim()).map((p, j) => <p key={j}>{p}</p>)}
                                {renderTurnMenu(i)}
                            </div>
                        ) : (
                            <div key={i} data-turn={i} className="dream-turn dream-prose-char" data-menu={menuIndex === i} {...turnPressProps(i)}>
                                {t.text.split(/\n+/).filter(p => p.trim()).map((p, j) => <p key={j}>{p}</p>)}
                                {renderTurnMenu(i)}
                            </div>
                        ))}
                    </div>
                )}
                {lastCut && !busy && (
                    <div className="dream-cut" role="status">
                        <span>{DREAM_CUT_MESSAGES[lastCut]}，這段還沒寫完。</span>
                        <button className="dream-btn dream-btn-primary" onClick={() => run({ kind: "resume" })}>
                            <PenLine size={15} />接著寫
                        </button>
                    </div>
                )}
                {busy && <div className="dream-loading" role="status"><span className="dream-loading-dot" />{waking ? "正在醒來" : "夢正在往下走"}</div>}
                {error && <div className="dream-error" role="alert"><ErrorText text={error} /></div>}
            </div>

            {started && !ended && (
                <div className="dream-writer-bar">
                    <textarea className="dream-input dream-turn-input" value={input} onChange={e => setInput(e.target.value)}
                        placeholder="在夢裡做什麼、說什麼…" rows={2} maxLength={500} disabled={busy} />
                    <div className="dream-writer-actions">
                        <button className="dream-btn" onClick={() => run({ kind: "wake" })} disabled={busy}>
                            <Sunrise size={15} />醒來
                        </button>
                        <button className="dream-btn" onClick={() => run({ kind: "continue" })} disabled={busy}>
                            <Feather size={15} />繼續
                        </button>
                        <button className="dream-btn dream-btn-primary" onClick={() => run({ kind: "user", text: input })} disabled={busy}>
                            <Send size={15} />送出
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
