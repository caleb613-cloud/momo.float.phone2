import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("每一則訊息的頭像不用 :has() 判斷有沒有照片：多一則就全部重算，翻越多越慢", () => {
    for (const file of readdirSync(new URL("../../styles/", import.meta.url)).filter(name => name.endsWith(".css"))) {
        const rules = read(`styles/${file}`).replace(/\/\*[\s\S]*?\*\//g, "");
        assert.ok(!/\.chat-msg-avatar[^\s{,>]*:has\(/.test(rules), file);
    }
    assert.match(read("components/chat/mascot-chat-room.tsx"), /data-blank=\{identity\?\.avatarUrl \? undefined : ""\}/);
});

test("從搜尋結果跳過去：先離開底部，關面板重讀時才不會被收回最近幾則；太遠的先說，不硬畫", () => {
    const room = read("components/chat/chat-room.tsx");
    const jump = room.slice(room.indexOf("const jumpToStoredMessage"), room.indexOf("setMessages(nextMessages);", room.indexOf("const jumpToStoredMessage")));
    assert.ok(jump.includes("isNearBottomRef.current = false;"));
    assert.ok(jump.indexOf("JUMP_MAX_MESSAGE_COUNT") < jump.indexOf("let nextCount"));
});
