"use client";

// 調整順序的底部視窗：按住左邊的點拖，或用右邊的上下。放開就存，每一份清單共用這一個。
import { useState, type PointerEvent, type TouchEvent } from "react";
import { ArrowUpToLine, ChevronDown, ChevronUp, GripVertical } from "lucide-react";
import { BottomSheet } from "@/components/ui/modal";
import { useTouchSort } from "@/lib/use-touch-sort";

export type SortItem = { id: string; name: string; note?: string };

/** 照新的先後排這幾個，其他的留在原本的位置：清單只列出一部分時，沒列的不會被動到 */
export function applySortOrder<T extends { id: string }>(all: readonly T[], ids: readonly string[]): T[] {
    const byId = new Map(all.map(item => [item.id, item]));
    const next = ids.filter(id => byId.has(id)), moving = new Set(next);
    let at = 0;
    return all.map(item => moving.has(item.id) ? byId.get(next[at++])! : item);
}

export function SortSheet({ title, items, onSort, onClose }: { title: string; items: readonly SortItem[]; onSort: (ids: string[]) => void; onClose: () => void }) {
    const [ids, setIds] = useState(() => items.map(item => item.id));
    const list = ids.flatMap(id => items.find(item => item.id === id) ?? []);
    const move = (from: number, to: number) => {
        const next = list.map(item => item.id);
        next.splice(to, 0, ...next.splice(from, 1));
        setIds(next);
        onSort(next);
    };
    const { containerRef, onTouchStart, onTouchMove, onTouchEnd } = useTouchSort(move, 0);
    // 手指和滑鼠走同一條
    const grip = (event: PointerEvent) => ({ touches: [{ clientX: event.clientX, clientY: event.clientY }], cancelable: false }) as unknown as TouchEvent;
    return (
        <BottomSheet title={title} onClose={onClose} onDone={onClose}>
            <div className="sort-sheet-list" ref={containerRef}>
                {list.map((item, index) => (
                    <div key={item.id} className="character-view-row" data-sort-item={item.id}>
                        <span
                            className="character-view-grip"
                            aria-hidden="true"
                            onPointerDown={event => {
                                if (event.button) return;
                                event.preventDefault();
                                event.currentTarget.setPointerCapture(event.pointerId);
                                onTouchStart(index, grip(event));
                            }}
                            onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) onTouchMove(grip(event)); }}
                            onPointerUp={onTouchEnd}
                            onPointerCancel={onTouchEnd}
                        ><GripVertical size={18} strokeWidth={1.5} /></span>
                        <span className="flex min-w-0 flex-1 flex-col">
                            <span className="menu-label character-view-name !flex-none">{item.name}</span>
                            {item.note ? <span className="menu-desc truncate !mt-0">{item.note}</span> : null}
                        </span>
                        <span className="character-view-moves">
                            <button type="button" aria-label={`${item.name}移到最前`} disabled={index === 0} onClick={() => move(index, 0)}><ArrowUpToLine size={18} strokeWidth={1.5} /></button>
                            <button type="button" aria-label={`${item.name}上移`} disabled={index === 0} onClick={() => move(index, index - 1)}><ChevronUp size={20} strokeWidth={1.5} /></button>
                            <button type="button" aria-label={`${item.name}下移`} disabled={index === list.length - 1} onClick={() => move(index, index + 1)}><ChevronDown size={20} strokeWidth={1.5} /></button>
                        </span>
                    </div>
                ))}
            </div>
        </BottomSheet>
    );
}
