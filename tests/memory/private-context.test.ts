// 私聊的草稿、線下銜接、狀態列：假資料，一律通用範例
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { installChatDraftKeeper, readChatDraft, saveChatDraft } from "../../lib/chat-draft-keeper";

function withPage(run: (go: (state: "hidden" | "visible") => void) => void) {
  const before = Object.getOwnPropertyDescriptor(globalThis, "document");
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  Object.defineProperty(globalThis, "document", { value: page, configurable: true });
  try {
    run(state => { page.visibilityState = state; page.dispatchEvent(new Event("visibilitychange")); });
  } finally { if (before) Object.defineProperty(globalThis, "document", before); else Reflect.deleteProperty(globalThis, "document"); }
}
const box = (text: string) => ({ text, getText() { return this.text; }, appendText(more: string) { this.text += more; } });

test("P35 草稿：回到畫面只刪這一頁存的，另一頁存的留著", () => withPage(go => {
  const { sid } = newChar();
  const blank = installChatDraftKeeper(sid, false, () => box(""));
  try {
    saveChatDraft(sid, false, "另一頁的字"); go("visible");
    assert.equal(readChatDraft(sid, false), "另一頁的字");
    go("hidden"); go("visible");
    assert.equal(readChatDraft(sid, false), "另一頁的字", "空白頁退到背景再回來也一樣");
  } finally { blank(); }
}));

test("P35 反向：這一頁自己存的回來就刪；背景中送出了也不會再冒出來；存過一次不代表之後都能刪", () => withPage(go => {
  const { sid } = newChar(), mine = box("");
  const stop = installChatDraftKeeper(sid, false, () => mine);
  try {
    mine.text = "打到一半"; go("hidden");
    assert.equal(readChatDraft(sid, false), "打到一半");
    go("visible"); assert.equal(readChatDraft(sid, false), "");
    go("hidden"); mine.text = ""; go("visible");
    assert.equal(readChatDraft(sid, false), "");
    saveChatDraft(sid, false, "打到一半"); go("visible");
    assert.equal(readChatDraft(sid, false), "打到一半");
  } finally { stop(); }
}));
