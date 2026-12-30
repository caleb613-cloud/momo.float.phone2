// 主動打電話：開關、她叫他打時照樣撥、關著不響也不留怪字、撥不出去的地方不叫他撥、接起來他先開口（不多打 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as storage from "../../lib/chat-storage";
import { listAutoApiFeatures } from "../../lib/auto-api";
import { setAutoApiPaused } from "../../lib/auto-api-pause";
import { hideCallMarks, rawWithoutCall, takeCallOpening } from "../../lib/call-marker";
import { CHAR_CALLS_KEY, answerCall, asksToCall, callLines, dropCallFormats, holdCallOpening, isCharCallOn, mayRing, saysSheWillCall, setCharCallOn } from "../../lib/char-calls";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptPayload } from "../../lib/group-chat-engine";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { parseAndSaveResponse } from "../../lib/follow-up-service";
import { replyToDeclinedCall } from "../../lib/declined-call-reply";
import { parseAIResponse } from "../../lib/rich-message-parser";
import { cleanStreamText } from "../../lib/stream-preview";
import { mountFile } from "./helpers/mount-file";
import * as marker from "../../lib/call-marker";
import * as bilingual from "../../lib/bilingual-text";
import * as parser from "../../lib/rich-message-parser";
import * as charCalls from "../../lib/char-calls";

const MARK = "[我向小晴發起了語音通話]", OPEN = "[接通第一句:是我，剛下班]";
const say = (sessionId: string, content: string, over: Partial<storage.ChatMessage> = {}) => storage.pushChatMessage({ sessionId, role: "user", content, ...over });
const room = (sid: string) => storage.loadChatSessions().find(item => item.id === sid)!;
type Options = Parameters<typeof buildChatPromptMessages>[2];
const prompt = async (sid: string, options: Options = { appTags: ["chat", "text"] }) => (await buildChatPromptMessages(room(sid), storage.loadChatMessages(sid), options)).llmMessages.map(m => typeof m.content === "string" ? m.content : "").join("\n@@\n");

test("叫他打才算；她自己要打、講過去、講別人、說晚點、叫他別打的不算", () => {
  for (const text of ["打給我", "你打來啊", "現在打電話給我好不好", "call 我", "要不要視訊", "我想跟你講電話", "你不是說要打給我嗎", "阿澈打給我"]) assert.ok(asksToCall(text, ["阿澈"]), text);
  assert.equal(asksToCall("打視訊給我")?.video, true); assert.equal(asksToCall("打給我")?.video, false);
  for (const text of ["我打給你", "你剛剛打給誰", "你昨天打來", "不要打來", "別打給我", "我媽打給我", "晚點打給我", "等等打給我", "打給我看", "打字給我", "我打過來了", "我要打電話", "視訊好卡", "回來了", "我在講電話"]) assert.equal(asksToCall(text), null, text);
  for (const text of ["我打給你", "那我打過去喔", "要我打給你嗎", "換我打給你"]) assert.ok(saysSheWillCall(text), text);
  for (const text of ["你打給我", "我打給他", "我剛剛打給你", "我打給你你沒接"]) assert.ok(!saysSheWillCall(text), text);
});

test("開關：每位分開、預設關、進備份；全部暫停時不自己撥", () => {
  const { id } = newChar(), row = () => listAutoApiFeatures().find(item => item.id === "calls")!;
  assert.deepEqual([isCharCallOn(id), row().group, row().on, row().status], [false, "reach", false, "關"]);
  assert.equal(row().lacks!.of(id), true);
  row().setPerson!(id, 1); assert.deepEqual([isCharCallOn(id), row().status], [true, "全部開"]);
  assert.ok(mayRing({}, id, [{ id, name: "阿澈" }], []));
  setAutoApiPaused(true); assert.ok(!mayRing({}, id, [{ id, name: "阿澈" }], [])); setAutoApiPaused(false);
  assert.ok(!mayRing({ isBlacklisted: true }, id, [{ id, name: "阿澈" }], [])); assert.ok(!mayRing({ isSpectator: true }, id, [{ id, name: "阿澈" }], []));
  row().setPerson!(id, 0); assert.equal(isCharCallOn(id), false);
  assert.ok(JSON.stringify(DATA_MODULES.find(item => item.id === "chat")).includes(CHAR_CALLS_KEY));
});

test("私聊提示詞：關著沒有撥電話的格式；她叫他打、或開著才有；撥不出去的都不叫他撥", async () => {
  const { id, sid } = newChar();
  say(sid, "在幹嘛");
  const off = await prompt(sid);
  assert.doesNotMatch(off, /\[我向[^\]]+發起了|### 發起(?:語音|視訊)通話/); assert.match(off, /這一輪不能撥電話/); assert.match(off, /禁止用打字或語音條假裝正在通話/);
  assert.match(off, /### 語音條/); assert.match(off, /### 領取紅包/);
  say(sid, "你打給我嘛");
  const asked = await prompt(sid);
  assert.match(asked, /另起一行輸出 \[我向[^\]]+發起了語音通話\]/); assert.match(asked, /### 發起語音通話/); assert.match(asked, /對方這次是叫你打電話。.*禁止說打了、正在撥，卻沒有輸出/);
  for (const options of [{ appTags: ["chat", "text"], noCalls: true }, { appTags: ["chat", "text", "random_visit"], saidWake: "來" }] as Options[]) assert.doesNotMatch(await prompt(sid, options), /\[我向[^\]]+發起了|### 發起語音通話/);
  assert.match(await prompt(sid, { appTags: ["chat", "text"], noCalls: true }), /這裡撥不了.*禁止說打了/);
  storage.saveChatSessions(storage.loadChatSessions().map(item => item.id === sid ? { ...item, isBlacklisted: true } : item));
  assert.doesNotMatch(await prompt(sid), /\[我向[^\]]+發起了/);
  storage.saveChatSessions(storage.loadChatSessions().map(item => ({ ...item, isBlacklisted: false })));
  say(sid, "現在不方便", { role: "assistant" }); say(sid, "好吧");
  assert.doesNotMatch(await prompt(sid), /對方這次是叫你打/);
  setCharCallOn(id, true);
  assert.match(await prompt(sid), /想打電話就真的撥/);
  // 雲端到時才送：開著也不附格式，能不能撥由雲端那段說明決定
  assert.doesNotMatch(await prompt(sid, { appTags: ["chat", "text"], now: Date.now() + 3_600_000 }), /\[我向[^\]]+發起了|不能撥電話/);
  say(sid, "我打給你");
  assert.match(await prompt(sid), /等對方真的撥來，禁止先演接通/);
  setCharCallOn(id, false);
});

test("線下、通話中不加也不拿掉", async () => {
  const { sid } = newChar();
  say(sid, "打給我");
  for (const tags of [["chat", "offline"], ["chat", "voice"], ["chat", "video"]]) assert.doesNotMatch(await prompt(sid, { appTags: tags }), /假裝正在通話|對方這次是叫你打/, tags.join());
});

test("改過的預設：只拿掉撥電話那兩段，別的一個字不動", () => {
  const messages = [{ role: "system", content: "### 語音條\n【格式】[語音條:x]\n\n### 打電話（自己改的）\n【格式】[我向小晴發起了語音通話]\n\n### 視訊\n【格式】[角色名]: [我向群聊發起了視訊通話]\n\n### 領取紅包\n【格式】[領取紅包]" }, { role: "assistant", content: MARK }];
  dropCallFormats(messages);
  assert.equal(messages[0].content, "### 語音條\n【格式】[語音條:x]\n\n### 領取紅包\n【格式】[領取紅包]");
  assert.equal(messages[1].content, MARK);
});

const group = () => {
  const a = newChar({ name: "阿澈" }), b = `${a.id}b`, gid = `${a.id}g`;
  saveCharacters([...loadCharacters(), { ...loadCharacters()[0], id: b, name: "許和" }]);
  storage.saveChatSessions([...storage.loadChatSessions(), { id: gid, contactId: gid, isGroup: true, groupName: "吃飯", participantIds: [a.id, b], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  return { a: a.id, b, gid };
};
test("群聊：照每位的開關；點名叫誰打就是誰；圍觀群不叫他們撥", async () => {
  const { a, b, gid } = group(), people = [{ id: a, name: "阿澈" }, { id: b, name: "許和" }];
  const text = async () => (await previewGroupPromptPayload(room(gid), storage.loadChatMessages(gid))).messages.map(m => typeof m.content === "string" ? m.content : "").join("\n");
  say(gid, "吃什麼"); assert.match(await text(), /成員都不能撥電話/); assert.doesNotMatch(await text(), /發起了語音通話\]/);
  setCharCallOn(a, true); assert.match(await text(), /只有阿澈能打電話.*\[角色名\]: \[我向群聊發起了語音通話\]/);
  setCharCallOn(a, false); say(gid, "許和打給我");
  assert.match(await text(), /叫許和打電話/);
  assert.deepEqual([a, b].map(id => mayRing(room(gid), id, people, storage.loadChatMessages(gid))), [false, true]);
  storage.saveChatSessions(storage.loadChatSessions().map(item => item.id === gid ? { ...item, isSpectator: true } : item));
  assert.doesNotMatch(await text(), /發起了語音通話\]/);
});

test("他輸出撥電話：關著不響也不留字；她叫他打就響；存下來的都沒有第一句", async () => {
  const { sid } = newChar(), rang: string[] = [];
  const note = (e: Event) => rang.push((e as CustomEvent).detail.type);
  window.addEventListener("ai-call-trigger", note);
  const reply = `想你了\n\n${MARK}\n${OPEN}`;
  say(sid, "在嗎"); calls.length = 0;
  await parseAndSaveResponse(reply, sid, 0, undefined, [], { silent: true });
  assert.deepEqual(rang, []); assert.deepEqual(storage.loadChatMessages(sid).map(m => m.content), ["在嗎", "想你了"]); assert.equal(answerCall(sid), "");
  assert.doesNotMatch(JSON.stringify(storage.loadChatMessages(sid)), /發起了|接通第一句|剛下班/);
  // 模型照著紀錄寫的「[我發起了語音通話]」以前會變成一則文字
  await parseAndSaveResponse("[我發起了視訊通話]", sid, 0, undefined, [], { silent: true });
  assert.equal(storage.loadChatMessages(sid).length, 2);
  say(sid, "打給我");
  await parseAndSaveResponse(reply, sid, 0, undefined, [], { silent: true, proactiveId: "p" }); assert.deepEqual(rang, []);
  say(sid, "打給我");
  await parseAndSaveResponse(reply, sid, 0, undefined, [], { silent: true });
  assert.deepEqual(rang, ["voice"]); assert.equal(answerCall(sid), "是我，剛下班"); assert.equal(answerCall(sid), "");
  assert.doesNotMatch(JSON.stringify(storage.loadChatMessages(sid)), /接通第一句|剛下班/);
  assert.equal(calls.length, 0);
  // 打過了：那句不再算數
  await parseAndSaveResponse(reply, sid, 0, undefined, [], { silent: true }); assert.deepEqual(rang, ["voice"]);
  window.removeEventListener("ai-call-trigger", note);
});

test("拒接之後的那次回覆不叫他再撥", async () => {
  const { id, sid } = newChar(); setCharCallOn(id, true);
  say(sid, "[我拒絕了語音通話]"); let sent = "";
  setModel(() => "好"); const real = globalThis.fetch;
  (globalThis as { fetch: unknown }).fetch = async (url: string, init: { body: string }) => { sent = init.body; return real(url, init); };
  try { await replyToDeclinedCall(sid); } finally { globalThis.fetch = real; }
  assert.match(sent, /這一輪不能撥電話/);
  setCharCallOn(id, false);
});

test("第一句：各種寫法都收得到，畫面、原文、正在出現的字都看不到", () => {
  for (const text of [OPEN, "[接通第一句]: 是我，剛下班", "［接通第一句：是我，剛下班］", "[接通第一句:是我，剛下班"]) {
    const got = takeCallOpening(`等我\n\n${MARK}\n${text}`);
    assert.deepEqual(got, { cleaned: `等我\n\n${MARK}`, opening: "是我，剛下班" }, text);
  }
  const parsed = parseAIResponse(`等我\n\n${MARK}\n${OPEN}`, [], { splitLines: true });
  assert.deepEqual([parsed.parts.map(p => p.mediaType ?? p.content), parsed.callOpening], [["等我", "voice_call"], "是我，剛下班"]);
  assert.equal(parseAIResponse(`${MARK}`, []).callOpening, "");
  const whole = `等我\n\n${MARK}\n${OPEN}`;
  for (let i = 1; i <= whole.length; i += 1) assert.doesNotMatch(cleanStreamText(whole.slice(0, i)), /發起|接通|下班|\[/, whole.slice(0, i));
  assert.equal(hideCallMarks("我想你"), "我想你");
  assert.equal(rawWithoutCall(whole, true), `等我\n\n${MARK}`); assert.equal(rawWithoutCall(whole, false), "等我");
});

function screen(kind: "voice" | "video" | "group", voice = true) {
  const s = { writes: [] as { role: string; content: string; senderCharacterId?: string }[], sent: 0, synth: [] as string[], ended: 0 };
  const file = kind === "voice" ? "VoiceCallScreen" : kind === "video" ? "VideoCallScreen" : "GroupCallScreen", none = { setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {} };
  const view = mountFile(`components/chat/${kind}-call-screen.tsx`, file, {
    "@/lib/chat-storage": { loadChatMessages: () => [], pushChatMessage: (m: never) => { s.writes.push(m); return { ...(m as object), id: `${s.writes.length}` }; }, getLatestCharacterStateValues: () => [], resolveChatUserAvatar: () => null },
    "@/lib/settings-storage": { resolveUserIdentity: () => ({ name: "小晴" }) }, "@/lib/rich-message-parser": parser, "@/lib/bilingual-text": bilingual, "@/lib/call-marker": marker, "@/lib/char-calls": charCalls,
    "@/lib/chat-engine": { generateChatCompletion: async () => { s.sent += 1; return "嗯"; }, flattenCompletionResult: (x: string) => x },
    "@/lib/group-chat-engine": { generateGroupChatCompletion: async () => { s.sent += 1; return []; } },
    "@/lib/stt-cloud": { isCallRecordingSupported: () => false }, "./voice-input-platform": { isIOSDevice: () => false, isAndroidBrowser: () => true },
    "./use-hold-to-talk": { useHoldToTalk: () => ({ recState: "idle", pressHandlers: {} }) },
    "@/lib/voice-tone": { toneFor: () => undefined, voiceDelivery: (text: string) => ({ text }) }, "@/lib/tts-service": { resolveVoiceConfig: () => voice ? {} : null, setCallAudioSessionActive() {}, synthesizeSpeech: async (text: string) => { s.synth.push(text); return new Blob(["a"]); }, playAudioBlobViaMediaElement: () => ({ promise: Promise.resolve(), abort() {} }), playAudioBlob: () => ({ promise: Promise.resolve(), abort() {} }) },
  }, { navigator: {}, window: none, ...none });
  const props = { session: { id: "room", contactId: "c" }, character: { id: "c", name: "阿澈" }, characters: [{ id: "c", name: "阿澈" }], type: "voice", initiator: "character", initiatorName: "阿澈", onEnd: () => { s.ended += 1; } };
  let nodes = view.render(props); nodes = view.render(props);
  const press = (cls: string) => nodes.find(n => String(n.props.className).includes(cls))!.props.onClick();
  return { s, accept: () => press("ui-call-btn-success"), decline: () => press("ui-call-btn-danger"), leave: view.leave };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

test("接起來由他先開口：用寫好的那句，不打 API、只合成一次；沒寫、沒設語音照舊", async () => {
  for (const kind of ["voice", "video", "group"] as const) {
    const p = screen(kind); holdCallOpening("room", "是我，剛下班"); p.accept(); await settle();
    assert.deepEqual([p.s.sent, p.s.synth, p.s.writes.at(-1)!.role, p.s.writes.at(-1)!.content], [0, ["是我，剛下班"], "assistant", "是我，剛下班"], kind);
    const plain = screen(kind); plain.accept(); await settle();
    assert.deepEqual([plain.s.sent, plain.s.synth.length, plain.s.writes.length], [0, 0, 1], kind);
    const mute = screen(kind, false); holdCallOpening("room", "是我，剛下班"); mute.accept(); await settle();
    assert.deepEqual([mute.s.synth.length, mute.s.writes.at(-1)!.content], [0, "是我，剛下班"], kind);
  }
});

test("拒接、沒接就離開：那句不傳也不留，下一通也拿不到", async () => {
  for (const kind of ["voice", "video", "group"] as const) for (const how of ["decline", "leave"] as const) {
    const p = screen(kind); holdCallOpening("room", "是我，剛下班"); p[how](); await settle();
    assert.equal(answerCall("room"), "", `${kind} ${how}`);
    assert.ok(!p.s.writes.some(m => m.content.includes("剛下班"))); assert.equal(p.s.synth.length, 0);
  }
});

test("給模型的字沒有寫死語氣的詞", () => {
  const all = [["ring", false], ["none", false], ["cloud", false], ["ring", true]].map(([place, isGroup]) => callLines({ people: [{ id: "x", name: "阿澈" }], history: [{ id: "1", sessionId: "s", role: "user", content: "打給我", createdAt: "" }] as never, userName: "小晴", place: place as "ring", group: isGroup as boolean })).join("\n");
  assert.doesNotMatch(all, /溫柔|撒嬌|寵溺|曖昧/); assert.doesNotMatch(all, /不要|别|发|语/);
});
