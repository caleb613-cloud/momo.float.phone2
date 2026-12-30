"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { placeAnnotationMenu, type Box } from "@/lib/reading-annotation-menu";

export type AnnotationPress = { id: string; x: number; y: number };

const boxOf = (element: Element): Box => element.getBoundingClientRect();
const slipOf = (root: HTMLElement, id: string) =>
    [...root.querySelectorAll<HTMLElement>("[data-annotation-id]")].find((slip) => slip.dataset.annotationId === id && slip.offsetWidth > 0);

/** 複製／刪除選單。放在閱讀畫面最外層，紙條的旋轉、直排、頁面裁切都影響不到；紙條大小或捲動位置變了會跟著走 */
export function ReadingAnnotationMenu({ press, onCopy, onEdit, onDelete, onClose }: { press: AnnotationPress; onCopy: () => void; /** 自己寫的才能改 */ onEdit?: () => void; onDelete: () => void; onClose: () => void }) {
    const menuRef = useRef<HTMLDivElement | null>(null);
    const closeRef = useRef(onClose);
    closeRef.current = onClose;
    /** 選單出現後真的又按下去才算；長按放開那一下不算 */
    const armedRef = useRef(false);
    const [spot, setSpot] = useState<{ left: number; top: number } | null>(null);

    useLayoutEffect(() => {
        const menu = menuRef.current;
        const root = menu?.closest<HTMLElement>(".reading-app-surface");
        const body = root?.querySelector<HTMLElement>("[data-ui='body']");
        const first = root && slipOf(root, press.id);
        if (!menu || !root || !body || !first) { closeRef.current(); return; }
        // 記手指離紙條左上多遠：捲動之後還是同一個地方
        const start = boxOf(first), from = { x: press.x - start.left, y: press.y - start.top };
        let frame = 0;
        let last = "";
        const follow = () => {
            frame = requestAnimationFrame(follow);
            const slip = slipOf(root, press.id);
            if (!slip) { closeRef.current(); return; }
            const rootBox = root.getBoundingClientRect(), scale = rootBox.width / (root.offsetWidth || rootBox.width) || 1;
            const bounds = { ...pick(boxOf(body)) };
            bounds.left = Math.max(bounds.left, rootBox.left);
            bounds.right = Math.min(bounds.right, rootBox.right);
            // 工具列叫出來時，選單放在它上面
            const footer = root.querySelector<HTMLElement>(".reading-footer");
            if (footer && root.dataset.immersive !== "true") bounds.bottom = Math.min(bounds.bottom, footer.getBoundingClientRect().top);
            const box = boxOf(slip);
            const next = placeAnnotationMenu(box, bounds, { width: menu.offsetWidth * scale, height: menu.offsetHeight * scale }, { x: box.left + from.x, y: box.top + from.y });
            if (!next) { closeRef.current(); return; }
            const left = Math.round((next.left - rootBox.left) / scale), top = Math.round((next.top - rootBox.top) / scale);
            if (last === `${left},${top}`) return;
            last = `${left},${top}`;
            setSpot({ left, top });
        };
        follow();
        // 點頁面以外的地方也收起來；頁面裡的點擊由閱讀畫面自己收（那一下不翻頁）
        const outside = (event: PointerEvent) => {
            const target = event.target as Element | null;
            if (!target || menu.contains(target) || body.contains(target)) return;
            closeRef.current();
        };
        document.addEventListener("pointerdown", outside, true);
        return () => { cancelAnimationFrame(frame); document.removeEventListener("pointerdown", outside, true); };
    }, [press]);

    const run = (action: () => void) => (event: React.MouseEvent) => {
        event.stopPropagation();
        if (armedRef.current || event.detail === 0) action();
    };
    return (
        <div
            ref={menuRef}
            className="ctx-menu reading-annotation-menu"
            data-no-nav="true"
            style={spot ?? { left: 0, top: 0, visibility: "hidden" }}
            onPointerDown={(event) => { event.stopPropagation(); armedRef.current = true; }}
            onClick={(event) => event.stopPropagation()}
            onContextMenu={(event) => event.preventDefault()}
        >
            <button type="button" className="ctx-menu-btn" onClick={run(onCopy)}>複製</button>
            {onEdit && <button type="button" className="ctx-menu-btn" onClick={run(onEdit)}>編輯</button>}
            <button type="button" className="ctx-menu-btn ctx-menu-btn-danger" onClick={run(onDelete)}>刪除</button>
        </div>
    );
}

const pick = ({ left, top, right, bottom }: Box): Box => ({ left, top, right, bottom });
