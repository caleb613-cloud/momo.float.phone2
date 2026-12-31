// 「圖片生成失敗」跳出來時，長按選單先關掉，不疊在後面
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mountFile } from "./helpers/mount-file";

test("視窗一出現就先通知聊天室關選單；聊天室收到就關，離開時不再聽", () => {
    const heard: string[] = [];
    const window = Object.assign(new EventTarget(), { innerWidth: 390 });
    window.addEventListener("chat-close-message-menu", () => heard.push("關"));
    const page = mountFile("components/chat/generated-image-error-dialog.tsx", "GeneratedImageErrorDialog", {
        "react-dom": { createPortal: (node: unknown) => node },
        "@/lib/mascot-events": { mascotNavigate() {} },
        "@/lib/provider-error-text": { settingsPageForMessage: () => null },
        "./room-sheet": { RoomSheetPortal: "div" },
        "@/lib/chat-menu-event": { CLOSE_MESSAGE_MENU_EVENT: "chat-close-message-menu" },
    }, { window, document: { body: {} }, Event });
    page.render({ message: "找不到這個模型", onClose() {} });
    assert.deepEqual(heard, ["關"]);
    const room = readFileSync(new URL("../../components/chat/chat-room.tsx", import.meta.url), "utf8");
    assert.match(room, /const close = \(\) => \{ setActiveMessageId\(null\); setActiveOfflineTarget\(null\); \};\s*window\.addEventListener\(CLOSE_MESSAGE_MENU_EVENT, close\);\s*return \(\) => window\.removeEventListener\(CLOSE_MESSAGE_MENU_EVENT, close\);/);
});
