// 聊天室：只有打電話沒有文字的那一輪，愛心放到那通的膠囊旁邊；通話展開後沒有字也沒有媒體的不畫空白泡泡
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mountFile } from "./helpers/mount-file";
import * as marker from "../../lib/call-marker";
import * as parser from "../../lib/rich-message-parser";
import { callLineKind, heartsBesideCalls } from "../../lib/call-rows";

const at = (min: number) => new Date(Date.UTC(2026, 11, 30, 12, min)).toISOString();
const row = (id: string, min: number, over: object = {}) => ({ id, role: "assistant", content: "", createdAt: at(min), ...over });
type Row = ReturnType<typeof row> & { innerMonologue?: string; mediaType?: string };
const lone = (r: Row) => r.role !== "user" && !r.content && !!r.innerMonologue;
const hidden = (r: Row) => !r.content && !r.innerMonologue && !r.mediaType;
const place = (rows: Row[]) => [...heartsBesideCalls(rows, rows.flatMap((r, startIdx) => r.content.includes("發起了") ? [{ startId: r.id, startIdx }] : []), lone, hidden)].map(([id, list]) => [id, ...list.map(r => r.id)]);
const call = (id: string, min: number, role = "assistant") => row(id, min, { role, content: "[我向小滿發起了語音通話]" });
const heart = (id: string, min: number) => row(id, min, { innerMonologue: "想聽聽聲音" });

test("他那一輪只打電話：愛心跟著緊接的那一通；中間隔著看不見的紀錄也算", () => {
  assert.deepEqual(place([row("u", 0, { role: "user", content: "嗨" }), heart("h", 1), row("tool", 1), call("c", 1)]), [["c", "h"]]);
  assert.deepEqual(place([heart("h1", 1), call("c1", 1), heart("h2", 9), call("c2", 10)]), [["c1", "h1"], ["c2", "h2"]]);
});
test("後面沒有電話、中間有別的話、她撥的、隔很久的：留在原位", () => {
  assert.deepEqual(place([heart("h", 1), row("t", 2, { content: "在忙" })]), []);
  assert.deepEqual(place([heart("h", 1), row("t", 1, { content: "接一下" }), call("c", 2)]), []);
  assert.deepEqual(place([heart("h", 1), call("c", 1, "user")]), []);
  assert.deepEqual(place([heart("h", 1), call("c", 30)]), []);
});
test("通話裡：有字或有媒體才是泡泡；只有內心的留愛心；什麼都沒有的不畫", () => {
  assert.equal(callLineKind(row("a", 0, { content: "喂" }), false, "喂"), "bubble");
  assert.equal(callLineKind(row("a", 0, { mediaType: "sticker" }), false, ""), "bubble");
  assert.equal(callLineKind(heart("a", 0), false, ""), "heart");
  assert.equal(callLineKind(row("a", 0, { statusPanel: "心情：悶" }), false, ""), "heart");
  assert.equal(callLineKind(row("a", 0), true, ""), "none");
  assert.equal(callLineKind(row("a", 0, { role: "user" }), false, " "), "none");
});

test("空白泡泡的來處：通話裡他只寫內心沒說話，語音和視訊都存成沒有字的一則，只剩愛心", async () => {
  for (const kind of ["voice", "video"] as const) {
    const wrote: Row[] = [];
    let turn = 0;
    const view = mountFile(`components/chat/${kind}-call-screen.tsx`, kind === "voice" ? "VoiceCallScreen" : "VideoCallScreen", {
      "@/lib/chat-storage": { loadChatMessages: () => [], pushChatMessage: (m: Row) => { wrote.push(m); return { ...m, id: `m${wrote.length}` }; }, getLatestCharacterStateValues: () => [], resolveChatUserAvatar: () => null },
      "@/lib/settings-storage": { resolveUserIdentity: () => ({ name: "小滿" }) }, "@/lib/rich-message-parser": parser, "@/lib/call-marker": marker,
      "@/lib/chat-engine": { generateChatCompletion: async () => { turn += 1; return "[內心:又斷了，悶]"; }, flattenCompletionResult: (x: string) => x },
      "@/lib/stt-cloud": { isCallRecordingSupported: () => false }, "@/lib/char-calls": { answerCall: () => "" },
      "./voice-input-platform": { isIOSDevice: () => false, isAndroidBrowser: () => true }, "./use-hold-to-talk": { useHoldToTalk: () => ({ recState: "idle", pressHandlers: {} }) },
    }, { window: {}, navigator: {}, document: { addEventListener() {}, removeEventListener() {} }, setTimeout: (fn: () => void) => { fn(); return 0; }, clearTimeout() {}, setInterval: () => 0, clearInterval() {} });
    const props = { session: { id: "s", contactId: "c" }, character: { id: "c", name: "阿澈" }, initiator: "character", onEnd() {} };
    view.render(props).find(n => String(n.props.className).includes("ui-call-btn-success"))!.props.onClick();
    view.render(props);
    view.render(props).find(n => n.type === "input")!.props.onChange({ target: { value: "聽得到嗎" } });
    view.render(props).find(n => n.type === "form")!.props.onSubmit({ preventDefault() {} });
    await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve));
    const blank = wrote.find(m => m.role === "assistant" && !m.content);
    assert.ok(turn > 0 && blank, kind);
    assert.equal(callLineKind(blank, false, ""), "heart", kind);
  }
});

test("聊天室真的用上：愛心、則數、日期、多選都照這兩支", () => {
  const room = readFileSync("components/chat/chat-room.tsx", "utf8");
  assert.match(room, /heartsBesideCalls\(projectedMessages/);
  assert.match(room, /chatCount = groupMessages\.filter\(m => uiRole\(m\) !== "system" && callLineOf\(m\) === "bubble"\)/);
  const css = readFileSync("styles/chat.css", "utf8");
  // 大小、顏色跟訊息旁邊那顆同一條規則
  assert.match(css, /button\.chat-heart-above-time,\s*button\.chat-call-heart \{/);
  assert.match(css, /button\.chat-heart-above-time > svg,\s*button\.chat-call-heart > svg \{/);
});

test("通話裡的貼圖、照片：本來有圖就顯示圖，真的沒圖才寫字", async () => {
  const { hasOwnPicture } = await import("../../lib/call-rows");
  const mine = (name: string) => name === "我的貼圖" || name === "嘆氣";
  const sees = (over: object) => hasOwnPicture(row("a", 0, over) as never, mine);
  assert.equal(sees({ mediaType: "sticker", mediaData: { label: "我的貼圖" } }), true);
  assert.equal(sees({ mediaType: "sticker", mediaData: { label: "沒這張", stickerUrl: "https://a.test/x.png" } }), true);
  assert.equal(sees({ mediaType: "sticker", mediaData: { label: "沒這張" } }), false);
  assert.equal(sees({ mediaType: "image", mediaUrl: "media-store://1" }), true);
  assert.equal(sees({ mediaType: "image", mediaData: { label: "海邊" } }), false);
  assert.equal(sees({ mediaType: "image", mediaData: { mediaDeletedAt: at(1), mediaCleanedAt: at(1) } }), false);
  assert.equal(sees({ mediaType: "media_file", mediaUrl: "media-store://1", mediaData: { fileType: "image" } }), true);
  assert.equal(sees({ mediaType: "media_file", mediaUrl: "media-store://1", mediaData: { fileType: "video", videoCover: "data:x" } }), true);
  assert.equal(sees({ mediaType: "media_file", mediaUrl: "media-store://1", mediaData: { fileType: "pdf" } }), false);
  assert.equal(sees({ content: "喂" }), false);
  // 跟聊天室同一支畫圖
  const room = readFileSync("components/chat/chat-room.tsx", "utf8"), part = room.slice(room.indexOf("data-call-line={gMsg.role}"));
  assert.match(room, /callPictureOf = [^;]*hasOwnPicture\(/); assert.match(part.slice(0, 3500), /callPictureOf\([\s\S]*?<MessageBubble\s+msg=\{gMsg\}/);
});
