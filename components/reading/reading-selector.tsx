"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { clauseAt, wholeRange } from "@/lib/reading-marks";
import { boxesOf, pickAt, type PickBox, type PickRange } from "@/lib/reading-pick";
import type { ReadingMarkColor } from "@/lib/reading-types";
import { ReadingMarkMenu } from "./reading-mark-menu";
import styles from "./reading-marks.module.css";

const HOLD_MS = 450;
const SLOP = 10;

/** 長按選字。自己畫選到的範圍和兩個把手；書頁本身不讓系統選字。一次只選一段裡看得到的字 */
export function ReadingSelector({ bodyRef, vertical, paragraphOf, onBusy, onColor, onNote, onCopy }: {
    bodyRef: RefObject<HTMLDivElement | null>;
    vertical: boolean;
    paragraphOf: (chapterIndex: number, paragraphIndex: number) => string;
    /** 開始選字：這次手指滑動不算翻頁 */
    onBusy: () => void;
    onColor: (range: PickRange, color: ReadingMarkColor) => void;
    onNote: (range: PickRange) => void;
    onCopy: (text: string) => void;
}) {
    const [range, setRange] = useState<PickRange | null>(null);
    const [boxes, setBoxes] = useState<PickBox[]>([]);
    const [holding, setHolding] = useState(false);
    const layerRef = useRef<HTMLDivElement>(null);
    const now = useRef({ range, holding, vertical, paragraphOf, onBusy });
    useLayoutEffect(() => { now.current = { range, holding, vertical, paragraphOf, onBusy }; });

    const stretch = useCallback((edge: "press" | "start" | "end", x: number, y: number, from: PickRange) => {
        const body = bodyRef.current, spot = body && pickAt(body, x, y, now.current.vertical, from);
        if (!spot) return;
        const text = now.current.paragraphOf(from.chapterIndex, from.paragraphIndex);
        const next = edge === "press" ? { start: Math.min(from.start, spot.at), end: Math.max(from.end, spot.at + 1) }
            : edge === "start" ? { start: Math.min(spot.at, from.end - 1), end: from.end }
                : { start: from.start, end: Math.max(spot.at + 1, from.start + 1) };
        setRange({ ...from, ...wholeRange(text, next.start, next.end) });
    }, [bodyRef]);

    useEffect(() => {
        const body = bodyRef.current;
        if (!body) return;
        let timer = 0, down: { x: number; y: number; id: number } | null = null, first: PickRange | null = null, swallow = 0;
        const stop = () => { window.clearTimeout(timer); timer = 0; };
        const onDown = (event: PointerEvent) => {
            stop();
            const target = event.target as Element;
            if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0) || target.closest("button, a, input, textarea, [data-no-nav='true']") || !target.closest("[data-line]")) return;
            down = { x: event.clientX, y: event.clientY, id: event.pointerId };
            timer = window.setTimeout(() => {
                timer = 0;
                const spot = down && pickAt(body, down.x, down.y, now.current.vertical);
                if (!spot) return;
                const text = now.current.paragraphOf(spot.chapterIndex, spot.paragraphIndex);
                if (!text) return;
                first = { chapterIndex: spot.chapterIndex, paragraphIndex: spot.paragraphIndex, ...clauseAt(text, spot.at) };
                now.current.onBusy();
                setHolding(true);
                setRange(first);
            }, HOLD_MS);
        };
        const onMove = (event: PointerEvent) => {
            if (!down || event.pointerId !== down.id) return;
            const far = Math.hypot(event.clientX - down.x, event.clientY - down.y) > SLOP;
            if (timer && far) stop();
            if (first && far) stretch("press", event.clientX, event.clientY, first);
        };
        const onUp = (event: PointerEvent) => {
            if (down && event.pointerId !== down.id) return;
            stop();
            // 放開那一下的點擊不算翻頁、不叫出工具列
            if (first) { swallow = Date.now() + 500; setHolding(false); }
            down = null;
            first = null;
        };
        // 選字時頁面不跟著捲
        const onTouchMove = (event: TouchEvent) => { if (first && event.cancelable) event.preventDefault(); };
        const onClick = (event: MouseEvent) => {
            if (Date.now() < swallow) { swallow = 0; event.stopPropagation(); event.preventDefault(); return; }
            if (!now.current.range) return;
            setRange(null);
            event.stopPropagation();
            event.preventDefault();
        };
        const onMenu = (event: Event) => { if ((event.target as Element).closest("[data-line]")) event.preventDefault(); };
        body.addEventListener("pointerdown", onDown);
        body.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        body.addEventListener("touchmove", onTouchMove, { passive: false });
        body.addEventListener("click", onClick, true);
        body.addEventListener("contextmenu", onMenu);
        return () => {
            stop();
            body.removeEventListener("pointerdown", onDown);
            body.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
            body.removeEventListener("touchmove", onTouchMove);
            body.removeEventListener("click", onClick, true);
            body.removeEventListener("contextmenu", onMenu);
        };
    }, [bodyRef, stretch]);

    // 捲動、重新排版時框框跟著字走；翻到別頁就收起來
    useLayoutEffect(() => {
        if (!range) { setBoxes([]); return; }
        let frame = 0, last = "";
        const follow = () => {
            frame = requestAnimationFrame(follow);
            const body = bodyRef.current, layer = layerRef.current;
            if (!body || !layer) return;
            const next = boxesOf(body, range);
            if (next.length === 0) { setRange(null); return; }
            const key = next.map((box) => `${Math.round(box.left)},${Math.round(box.top)},${Math.round(box.right)},${Math.round(box.bottom)}`).join("|");
            if (key !== last) { last = key; setBoxes(next); }
        };
        follow();
        const outside = (event: PointerEvent) => {
            const target = event.target as Element | null;
            if (!target || bodyRef.current?.contains(target) || layerRef.current?.contains(target)) return;
            setRange(null);
        };
        document.addEventListener("pointerdown", outside, true);
        return () => { cancelAnimationFrame(frame); document.removeEventListener("pointerdown", outside, true); };
    }, [bodyRef, range]);

    const grab = (edge: "start" | "end") => ({
        onPointerDown: (event: ReactPointerEvent<HTMLSpanElement>) => { event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); setHolding(true); },
        onPointerMove: (event: ReactPointerEvent<HTMLSpanElement>) => { if (event.currentTarget.hasPointerCapture(event.pointerId) && range) stretch(edge, event.clientX, event.clientY, range); },
        onPointerUp: () => setHolding(false),
        onPointerCancel: () => setHolding(false),
    });

    const root = layerRef.current?.getBoundingClientRect();
    const zoom = root && layerRef.current ? root.width / layerRef.current.offsetWidth || 1 : 1;
    const view = bodyRef.current?.getBoundingClientRect();
    const at = (box: PickBox) => ({ left: (box.left - (root?.left ?? 0)) / zoom, top: (box.top - (root?.top ?? 0)) / zoom, width: (box.right - box.left) / zoom, height: (box.bottom - box.top) / zoom });
    const seen = view ? boxes.filter((box) => box.bottom > view.top && box.top < view.bottom && box.right > view.left && box.left < view.right) : [];
    const head = boxes[0], tail = boxes.at(-1);
    const knob = (box: PickBox, edge: "start" | "end") => {
        const spot = at(box);
        return vertical
            ? { left: spot.left + spot.width / 2, top: edge === "start" ? spot.top : spot.top + spot.height }
            : { left: edge === "start" ? spot.left : spot.left + spot.width, top: spot.top + spot.height / 2 };
    };
    const quote = range ? paragraphOf(range.chapterIndex, range.paragraphIndex).slice(range.start, range.end) : "";
    const finish = (run: () => void) => () => { run(); setRange(null); };
    return (
        <div ref={layerRef} className={styles.layer} data-vertical={vertical ? "" : undefined}>
            {range && seen.map((box, i) => <span key={i} className={styles.picked} style={at(box)} />)}
            {range && head && seen.includes(head) && <span className={styles.knob} data-edge="start" style={knob(head, "start")} {...grab("start")} />}
            {range && tail && seen.includes(tail) && <span className={styles.knob} data-edge="end" style={knob(tail, "end")} {...grab("end")} />}
            {range && !holding && seen.length > 0 && (
                <ReadingMarkMenu
                    // 多留一圈，選單不蓋到把手
                    near={{ left: Math.min(...seen.map((box) => box.left)) - 12, top: Math.min(...seen.map((box) => box.top)) - 12, right: Math.max(...seen.map((box) => box.right)) + 12, bottom: Math.max(...seen.map((box) => box.bottom)) + 12 }}
                    onColor={(color) => finish(() => onColor(range, color))()}
                    actions={[{ label: "寫批註", run: finish(() => onNote(range)) }, { label: "複製", run: finish(() => onCopy(quote)) }]}
                />
            )}
        </div>
    );
}
