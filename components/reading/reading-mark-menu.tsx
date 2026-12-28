"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { placeAnnotationMenu, type Box } from "@/lib/reading-annotation-menu";
import { MARK_COLORS } from "@/lib/reading-marks";
import type { ReadingMarkColor } from "@/lib/reading-types";
import styles from "./reading-marks.module.css";

/** 選字和點劃線共用的小選單：上排顏色，下排動作。near：選到的字在畫面上的範圍 */
export function ReadingMarkMenu({ near, color, actions, onColor }: {
    near: Box;
    color?: ReadingMarkColor;
    actions: { label: string; danger?: boolean; run: () => void }[];
    onColor: (color: ReadingMarkColor) => void;
}) {
    const ref = useRef<HTMLDivElement>(null);
    const [spot, setSpot] = useState<{ left: number; top: number } | null>(null);
    useLayoutEffect(() => {
        const menu = ref.current, root = menu?.closest<HTMLElement>(".reading-app-surface"), body = root?.querySelector<HTMLElement>("[data-ui='body']");
        if (!menu || !root || !body) return;
        const rootBox = root.getBoundingClientRect(), scale = rootBox.width / (root.offsetWidth || rootBox.width) || 1;
        const bounds = body.getBoundingClientRect();
        const footer = root.dataset.immersive === "true" ? null : root.querySelector(".reading-footer")?.getBoundingClientRect();
        const next = placeAnnotationMenu(near, { left: bounds.left, right: bounds.right, top: bounds.top, bottom: Math.min(bounds.bottom, footer?.top ?? Infinity) },
            { width: menu.offsetWidth * scale, height: menu.offsetHeight * scale }, { x: (near.left + near.right) / 2, y: (near.top + near.bottom) / 2 });
        setSpot(next && { left: Math.round((next.left - rootBox.left) / scale), top: Math.round((next.top - rootBox.top) / scale) });
    }, [near.left, near.top, near.right, near.bottom]); // eslint-disable-line react-hooks/exhaustive-deps
    return (
        <div ref={ref} className={`ctx-menu reading-annotation-menu ${styles.menu}`} data-no-nav="true" style={spot ?? { left: 0, top: 0, visibility: "hidden" }}
            onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} onContextMenu={(event) => event.preventDefault()}>
            <div className={styles.colors} role="group" aria-label="劃線顏色">
                {MARK_COLORS.map((item) => (
                    <button key={item.id} type="button" aria-label={`劃線：${item.label}`} aria-pressed={color === item.id} onClick={() => onColor(item.id)}>
                        <span className={styles.dot} data-color={item.id}>{color === item.id && <Check size={13} strokeWidth={1.6} />}</span>
                    </button>
                ))}
            </div>
            <div className={styles.actions}>
                {actions.map((action) => <button key={action.label} type="button" className={`ctx-menu-btn${action.danger ? " ctx-menu-btn-danger" : ""}`} onClick={action.run}>{action.label}</button>)}
            </div>
        </div>
    );
}
