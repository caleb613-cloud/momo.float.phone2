// 私聊的草稿、線下銜接、狀態列：假資料，一律通用範例
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { installChatDraftKeeper, readChatDraft, saveChatDraft } from "../../lib/chat-draft-keeper";
import { BACK_TO_CHAT_HINT, buildOfflineBridgeMessages, lastOfflineSceneAt } from "../../lib/chat-offline-bridge";
import { getLastChatOfflineTurn, loadChatOfflineTurns, saveChatOfflineTurns, type ChatOfflineTurn } from "../../lib/chat-offline-storage";
import { removeChatSessionCompletely } from "../../lib/chat-session-remove";
import { clearStatusRegionConfig, DEFAULT_STATUS_REGION_CONFIG, getStatusRegionConfig, GLOBAL_CHAT_STATUS_REGION_ID, hasOwnStatusRegionConfig, saveStatusRegionConfig } from "../../lib/chat-status-region";
import { chatDb } from "../../lib/chat-db";
import type { ChatMessage } from "../../lib/chat-storage";

const NOW = new Date("2026-03-01T00:00:00Z");
const ago = (hours: number) => new Date(+NOW - hours * 3_600_000).toISOString();
const turn = (sid: string, createdAt: string, over: Partial<ChatOfflineTurn> = {}): ChatOfflineTurn =>
  ({ id: "t" + createdAt, sessionId: sid, userContent: "我到了", assistantContent: "坐這邊", summary: "見面", summaryTag: "summary", createdAt, ...over });
const bridge = (sid: string, history: ChatMessage[] = [], now = NOW) =>
  buildOfflineBridgeMessages({ sessionId: sid, now, userName: "甲", charName: "乙", noMeeting: false, history });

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

test("P27 線下銜接：還沒到的場景不算，前面真的發生過的照帶；時間到了就帶得到", () => {
  const { sid } = newChar();
  saveChatOfflineTurns(sid, [turn(sid, ago(-24), { assistantContent: "明天的事" })]);
  assert.deepEqual(bridge(sid), []);
  assert.match(bridge(sid, [], new Date(+NOW + 25 * 3_600_000))[0], /明天的事/);
  assert.deepEqual(bridge(sid), [], "快取不能把上一次的結果帶過來");
  // 未來的有一整串，也不能把剛發生的擠掉
  saveChatOfflineTurns(sid, [turn(sid, ago(1), { assistantContent: "剛才的事" }), ...Array.from({ length: 8 }, (_, i) => turn(sid, ago(-24 - i), { assistantContent: "明天的事" }))]);
  const [text, hint] = bridge(sid);
  assert.match(text, /剛才的事/); assert.doesNotMatch(text, /明天的事/); assert.equal(hint, BACK_TO_CHAT_HINT);
  const soon = new Date(Date.now() + 3_600_000).toISOString();
  saveChatOfflineTurns(sid, [turn(sid, soon)]);
  assert.equal(lastOfflineSceneAt(sid), 0);
});

test("P28 線下銜接：他回過之後連發幾則都一樣；真的沒回過的照舊放寬到 72 小時", () => {
  const { sid } = newChar();
  saveChatOfflineTurns(sid, [turn(sid, ago(48))]);
  const lines = (count: number, first: "user" | "assistant") => Array.from({ length: count }, (_, i) =>
    ({ id: "m" + i, sessionId: sid, role: i ? "user" : first, content: "好", createdAt: ago(45 - i / 10), status: "sent" }) as ChatMessage);
  for (const count of [2, 40, 41, 200]) assert.deepEqual(bridge(sid, lines(count, "assistant")), [], `${count} 則`);
  assert.equal(bridge(sid, lines(41, "user"))[1], BACK_TO_CHAT_HINT);
});

test("P29／P30 線下銜接：總長不超過 1200，截短不留半個表情符號；沒超過的一字不變", () => {
  const { sid } = newChar();
  const text = (userContent: string, assistantContent: string) => {
    saveChatOfflineTurns(sid, [turn(sid, ago(1), { userContent, assistantContent })]);
    return bridge(sid)[0].split("\n").slice(1);
  };
  assert.deepEqual(text("我到了", "坐這邊"), ["甲：我到了", "乙：坐這邊"]);
  assert.deepEqual(text("聲".repeat(130), "好"), [`甲：${"聲".repeat(120)}…`, "乙：好"]);
  for (const size of [1000, 1100, 1190, 1198, 1199, 3000]) {
    const got = text("聲".repeat(130), "雨".repeat(size));
    assert.ok(got.join("").length <= 1200, `${size}：${got.join("").length}`);
    assert.ok(got.at(-1)!.startsWith("乙："));
  }
  assert.equal(text("聲".repeat(130), "雨".repeat(1100))[0], `甲：${"聲".repeat(95)}…`, "還有位子就截短帶上");
  for (const lines of [text("長".repeat(119) + "🥳", "好"), text("好", "雨" + "🥳".repeat(700)), text("好", "🥳".repeat(700) + "雨"), text("🥳".repeat(70), "雨".repeat(1101)), text("🥳".repeat(70), "雨".repeat(1102))])
    assert.doesNotMatch(lines.join(""), /[\uD800-\uDFFF]/u);
});

test("P31 線下最新一輪照實際時刻挑；同一種寫法的順序照舊", () => {
  const { sid } = newChar();
  const early = turn(sid, "2026-01-01T00:30:00+08:00"), late = turn(sid, "2025-12-31T23:00:00Z");
  saveChatOfflineTurns(sid, [early, late]);
  assert.equal(getLastChatOfflineTurn(sid)?.id, late.id);
  const same = [3, 1, 2, 2].map((h, i) => turn(sid, ago(h), { id: `s${i}` }));
  saveChatOfflineTurns(sid, same);
  assert.deepEqual(loadChatOfflineTurns(sid).map(t => t.id), ["s0", "s2", "s3", "s1"]);
});

test("P33 狀態列：單一聊天選原生蓋得過全域，恢復全域才跟著全域；全域選原生等於沒設定", () => {
  const { sid } = newChar(), all = GLOBAL_CHAT_STATUS_REGION_ID;
  try {
    assert.equal(getStatusRegionConfig(sid).mode, "native");
    saveStatusRegionConfig(all, { ...DEFAULT_STATUS_REGION_CONFIG, mode: "off" });
    assert.equal(getStatusRegionConfig(sid).mode, "off", "沒自己設定的跟著全域");
    saveStatusRegionConfig(sid, { ...getStatusRegionConfig(sid), mode: "native" });
    assert.equal(getStatusRegionConfig(sid).mode, "native"); assert.ok(hasOwnStatusRegionConfig(sid));
    clearStatusRegionConfig(sid);
    assert.equal(getStatusRegionConfig(sid).mode, "off");
    saveStatusRegionConfig(all, DEFAULT_STATUS_REGION_CONFIG);
    assert.equal(hasOwnStatusRegionConfig(all), false); assert.equal(getStatusRegionConfig(sid).mode, "native");
  } finally { clearStatusRegionConfig(sid); clearStatusRegionConfig(all); }
});

test("P34 刪掉整個聊天：草稿（線上、線下）和自己的狀態列一起清；別的聊天的草稿留著", t => {
  t.mock.method(chatDb.messages, "where", () => ({ equals: () => ({ delete: async () => 0 }) }));
  for (const offline of [false, true]) {
    const { sid } = newChar();
    saveStatusRegionConfig(sid, { ...DEFAULT_STATUS_REGION_CONFIG, mode: "off" });
    saveChatDraft(sid, offline, "還沒送的字");
    removeChatSessionCompletely(sid);
    assert.equal(readChatDraft(sid, offline), ""); assert.equal(hasOwnStatusRegionConfig(sid), false);
  }
  const { sid } = newChar();
  saveChatDraft("別的聊天", false, "還沒送的字");
  removeChatSessionCompletely(sid);
  assert.equal(readChatDraft("別的聊天", false), "還沒送的字");
});
