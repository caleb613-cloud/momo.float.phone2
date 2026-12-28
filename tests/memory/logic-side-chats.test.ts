import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { localFn } from "./helpers/local-fn";
import { clipText } from "../../lib/clip-text";
import * as mascot from "../../lib/mascot-chat-store";

test("小助手：自己取的名字留著、只傳圖片有預覽、送出後切走也寫在原本那串", async () => {
    await mascot.hydrateMascotChat();
    const find = (id: string) => mascot.getMascotChatSnapshot().sessions.find(s => s.id === id)!;
    const a = mascot.createMascotSession()!;
    mascot.renameMascotSession(a, "保留");
    await mascot.appendMascotMessage({ text: "早安" });
    assert.equal(find(a).title, "保留");
    const b = mascot.createMascotSession()!;
    const pending = mascot.appendMascotMessage({ text: "本頁文字" });
    mascot.switchMascotSession(a);
    await pending;
    assert.ok(!mascot.getMascotChatSnapshot().messages.some(m => m.text === "本頁文字"));
    assert.ok(find(b).messages.some(m => m.text === "本頁文字"));
    assert.equal(find(b).title, "本頁文字", "沒取過名字的照舊自動命名");
    await mascot.appendMascotMessage({ text: "", images: ["local:x"] });
    assert.equal(mascot.getMascotLastPreview(), "[圖片]");
});

test("工坊：自動命名、手動命名都不切壞表情", () => {
    const file = "lib/qa-chat-store.ts";
    const auto = localFn(file, "autoTitle", { clipText });
    assert.equal(auto("a".repeat(17) + "🙂 後面"), "a".repeat(17) + "…");
    assert.equal(auto(" 短的 "), "短的");
    let title = "";
    localFn(file, "renameQaSession", { clipText, updateSession: (_id: string, change: (s: object) => { title: string }) => { title = change({}).title; } })("s", "a".repeat(79) + "🙂");
    assert.equal(title, "a".repeat(79));
});
