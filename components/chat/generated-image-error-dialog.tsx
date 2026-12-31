"use client";

import { useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { mascotNavigate } from "@/lib/mascot-events";
import { settingsPageForMessage } from "@/lib/provider-error-text";
import { CLOSE_MESSAGE_MENU_EVENT } from "@/lib/chat-menu-event";
import { RoomSheetPortal } from "./room-sheet";

/**
 * 生圖失敗提示：只在失敗發生的那一刻彈一次，關掉即消失。
 * 之前是在氣泡下面掛一行紅字，會一直留在會話裡，滾回去還能看到。
 */
export function GeneratedImageErrorDialog({
    message,
    className = "",
    onClose,
}: {
    message: string;
    className?: string;
    onClose: () => void;
}) {
    // 長按選單還開著的話先關，不然會疊在視窗後面
    useLayoutEffect(() => { window.dispatchEvent(new Event(CLOSE_MESSAGE_MENU_EVENT)); }, []);
    if (typeof document === "undefined") return null;
    const page = settingsPageForMessage(message);
    const dialog = (
        <div
            className={`modal-overlay ${className}`}
            data-ui="modal"
            onPointerDown={e => e.stopPropagation()}
            onPointerUp={e => e.stopPropagation()}
            onPointerCancel={e => e.stopPropagation()}
            onPointerMove={e => e.stopPropagation()}
            onContextMenu={e => e.stopPropagation()}
            onClick={e => {
                e.stopPropagation();
                onClose();
            }}
        >
            <div
                className="modal-dialog chat-generated-image-error-dialog"
                data-ui="modal-dialog"
                onClick={e => e.stopPropagation()}
            >
                <div className="modal-header" data-ui="modal-header">
                    <h3 className="modal-title">圖片生成失敗</h3>
                </div>
                <div className="modal-body" data-ui="modal-body">
                    <p className="chat-generated-image-error-text">{message}</p>
                </div>
                <div className="modal-footer" data-ui="modal-footer">
                    <button className={`ui-btn ${page ? "ui-btn-ghost" : "ui-btn-primary"}`} onClick={onClose}>知道了</button>
                    {page && (
                        <button className="ui-btn ui-btn-primary" onClick={() => { onClose(); mascotNavigate("settings", page); }}>去設定</button>
                    )}
                </div>
            </div>
        </div>
    );
    // 帶自己樣式的（朋友圈）直接掛在 body：多包一層 .room-sheet 會對不到 body > .moments-modal，字和底一樣深看不見
    return className ? createPortal(dialog, document.body) : <RoomSheetPortal>{dialog}</RoomSheetPortal>;
}
