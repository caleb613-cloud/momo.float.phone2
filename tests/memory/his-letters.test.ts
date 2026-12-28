// 角色主動寫信：夾在本來就要回的那次回覆裡、一週最多一封、標籤和內容不外露、不多打 API（假模型）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { generateChatCompletion, buildChatPromptMessages } from "../../lib/chat-engine";
import { loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions, createOrGetSession, getSystemInstructionDisplayContent, type ChatSession } from "../../lib/chat-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { saveCalendarWeekPlan } from "../../lib/calendar-storage";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { deliverDueFutureLetters, letterArrivesAt, listUnopenedEnvelopes, loadFutureLetters, userLetterZone, type FutureLetter } from "../../lib/future-letters";
import { HIS_LETTER_DAYS, getHisLetterDays, setHisLetterDays, HIS_LETTERS_KEY, HIS_LETTER_GAP_MS, HIS_LETTER_MARK, canWriteHisLetter, isHisLettersOn, keepHisLetter, setHisLettersOn, specialDaysAhead, withdrawHisLetters } from "../../lib/his-letters";
import { stripLetterFromReply, takeLetterFromReply } from "../../lib/letter-tag";
import { cleanStreamText } from "../../lib/stream-preview";
import { parseAIResponse } from "../../lib/rich-message-parser";
import { splitResponseForPushPreview } from "../../lib/push-preview-split";
import { markCharacterDeleting } from "../../lib/gone";
import { nextDay, zonedDay } from "../../lib/letter-post";
import { kvGet, kvSet } from "../../lib/kv-db";

const LETTERS = "float_future_letters_v1", CLAIMS = "float_letter_claims_v1", DAY = 86_400_000;
const BODY = "鑰匙我收在抽屜最裡面。\n\n等天氣好一點再拿給妳。";
const LETTER = `[寄信]\n標題：抽屜\n幾天後寄到：3\n${BODY}\n[/寄信]`;

let requests: string[] = [];
let answer: { text: string; cut?: boolean; stream?: boolean; drop?: boolean; status?: number } = { text: "好" };
(globalThis as { fetch: unknown }).fetch = async (_url: string, init: { body: string }) => {
  requests.push(init.body);
  if (answer.status) return new Response("壞了", { status: answer.status });
  if (!answer.stream) return new Response(JSON.stringify({ choices: [{ message: { content: answer.text }, finish_reason: answer.cut ? "length" : "stop" }] }), { status: 200 });
  const encoder = new TextEncoder();
  const queue = answer.text.match(/[\s\S]{1,7}/g) ?? [];
  return new Response(new ReadableStream({ pull(controller) {
    const next = queue.shift();
    if (next !== undefined) controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: next } }] })}\n\n`));
    else if (answer.drop) controller.error(new TypeError("Load failed"));
    else controller.close();
  } }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
};

function room(patch: Partial<ChatSession> = {}) {
  const { id } = newChar();
  kvSet(LETTERS, "[]"); kvSet(HIS_LETTERS_KEY, "{}"); window.localStorage.removeItem(CLAIMS);
  const session = { ...createOrGetSession(id), ...patch } as ChatSession;
  saveChatSessions([...loadChatSessions().filter(s => s.id !== session.id), session]);
  pushChatMessage({ sessionId: session.id, role: "user", content: "今天好冷" } as never);
  return { id, session };
}
/** 跟聊天室一樣送一次；回傳交給畫面的文字和串流途中看得到的字 */
async function reply(session: ChatSession, options: Record<string, unknown> = { mayWriteLetter: true }) {
  requests = [];
  const shown: string[] = [], preview: string[] = [], notices: string[] = [];
  let raw = "";
  await generateChatCompletion(session, loadChatMessages(session.id), { appTags: ["chat", "text"], ...options }, {
    onTextPart: text => { shown.push(text); },
    onStreamDelta: delta => { raw += delta; preview.push(cleanStreamText(raw)); },
    onToolNotice: notice => { notices.push(notice); },
  });
  return { shown: shown.join("\n"), preview, notices };
}
const asked = () => requests.some(body => body.includes(HIS_LETTER_MARK));
const own = () => loadFutureLetters().filter(l => l.own);
const age = (id: string, ms: number) => {
  const at = new Date(Date.now() - ms).toISOString();
  kvSet(HIS_LETTERS_KEY, JSON.stringify({ [id]: { lastAt: at } }));
  kvSet(LETTERS, JSON.stringify(loadFutureLetters().map((l): FutureLetter => ({ ...l, writtenAt: at, delivered: true, deliveredAt: at }))));
  window.localStorage.removeItem(CLAIMS);
};

test("寫了一封：一次請求，聊天照常，信收進時光信還封著，畫面和清單都沒有動靜，他自己記得", async () => {
  const { id, session } = room();
  answer = { text: `[內心]有點想她[/內心]\n多穿一點。\n\n圍巾在門邊。\n\n${LETTER}` };
  const before = loadChatSessions().find(s => s.id === session.id)!.unreadCount;
  const { shown } = await reply(session);
  assert.equal(requests.length, 1);
  assert.ok(asked());
  assert.equal(shown, "[內心]有點想她[/內心]\n多穿一點。\n\n圍巾在門邊。");
  const [letter] = own();
  assert.equal(letter.title, "抽屜"); assert.equal(letter.body, BODY);
  assert.equal(letter.deliverOn, nextDay(zonedDay(new Date(), userLetterZone()), 3));
  assert.equal(letter.delivered, false);
  assert.equal(loadChatSessions().find(s => s.id === session.id)!.unreadCount, before);
  const note = loadChatMessages(session.id).filter(m => m.mediaData?.letterEvent);
  assert.deepEqual(note.map(m => m.mediaData?.letterEvent), ["wrote"]);
  assert.equal(getSystemInstructionDisplayContent(note[0].content), "");
  const next = JSON.stringify((await buildChatPromptMessages(session, loadChatMessages(session.id), { appTags: ["chat", "text"], mayWriteLetter: true })).llmMessages);
  assert.match(next, /禁止先說或暗示你寫了信/);
  assert.ok(!next.includes(HIS_LETTER_MARK), "還有信在路上就不附");
  // 照郵差時間送到，跟他之前的信一樣一行淡框、桌面信封
  deliverDueFutureLetters(letterArrivesAt(letter).getTime() + 1000);
  assert.equal(listUnopenedEnvelopes().length, 1);
  assert.equal(getSystemInstructionDisplayContent(loadChatMessages(session.id).find(m => m.mediaData?.letterEvent === "letter")!.content), "阿澈寄來一封信");
});

test("什麼時候附：沒到七天不附、剛滿七天附、關掉不附、信在路上不附；附不附都只送一次", async () => {
  const { id, session } = room();
  answer = { text: LETTER.replace("[寄信]", "嗯。\n[寄信]") };
  await reply(session); assert.equal(own().length, 1);
  answer = { text: "嗯。" };
  age(id, HIS_LETTER_GAP_MS - 60_000); await reply(session); assert.ok(!asked()); assert.equal(requests.length, 1);
  age(id, HIS_LETTER_GAP_MS + 1_000); await reply(session); assert.ok(asked()); assert.equal(requests.length, 1);
  kvSet(LETTERS, "[]");
  age(id, HIS_LETTER_GAP_MS - 60_000); assert.equal(canWriteHisLetter(id), false, "信刪掉也照算七天");
  age(id, HIS_LETTER_GAP_MS + 1_000);
  setHisLettersOn(id, false); assert.equal(isHisLettersOn(id), false); await reply(session); assert.ok(!asked());
  setHisLettersOn(id, true); assert.equal(isHisLettersOn(id), true); await reply(session); assert.ok(asked(), "關過再開，七天照算");
});

test("只有她傳訊息、他要回的那一次才附：通話、點續寫、主動開口、沒說可以的都不附", async () => {
  const { session } = room();
  answer = { text: "嗯。" };
  await reply(session, {}); assert.ok(!asked());
  await reply(session, { mayWriteLetter: true, appTags: ["chat", "voice"] }); assert.ok(!asked());
  await reply(session, { mayWriteLetter: true, appTags: ["chat", "text", "idle_wake"] }); assert.ok(!asked());
  pushChatMessage({ sessionId: session.id, role: "assistant", content: "嗯。" } as never);
  await reply(session); assert.ok(!asked(), "最後一句是他說的");
});

test("格式錯、被切斷、斷線：丟掉那封，聊天照常，不補打", async () => {
  const bad = [
    "[寄信]\n幾天後寄到：3\n沒有標題的信\n[/寄信]",
    "[寄信]\n標題：抽屜\n沒寫日子的信\n[/寄信]",
    "[寄信]\n標題：抽屜\n幾天後寄到：3\n[/寄信]",
    "[寄信]\n標題：抽屜\n幾天後寄到：3\n鑰匙我收在",
    "[寄信]\n鑰匙我收在抽屜",
    "[寄信",
  ];
  for (const block of bad) for (const stream of [false, true]) {
    const { session } = room({ streamOnline: stream });
    answer = { text: `多穿一點。\n\n${block}`, cut: true, stream };
    const { shown } = await reply(session);
    if (block !== "[寄信") assert.equal(shown, "多穿一點。", block);
    assert.equal(requests.length, 1); assert.equal(own().length, 0, block);
  }
  const { session } = room({ streamOnline: true });
  answer = { text: `多穿一點。\n\n${LETTER.slice(0, 40)}`, stream: true, drop: true };
  assert.equal((await reply(session)).shown, "多穿一點。"); assert.equal(own().length, 0); assert.equal(requests.length, 1);
});

test("串流途中：標記、標題、信的內容一個字都不露", async () => {
  const { session } = room({ streamOnline: true });
  answer = { text: `多穿一點。\n\n${LETTER}`, stream: true };
  const { shown, preview } = await reply(session);
  assert.equal(shown, "多穿一點。"); assert.equal(own().length, 1);
  assert.ok(preview.length > 0);
  // 斷在任何一個字都一樣
  for (let i = 1; i <= answer.text.length; i += 1) preview.push(cleanStreamText(answer.text.slice(0, i)));
  for (const text of preview) assert.doesNotMatch(text, /寄|標題|抽屜|鑰匙|天氣/);
});

test("只有信、沒有說話：不收那封，說明沒收到回覆", async () => {
  const { session } = room();
  answer = { text: LETTER };
  const { notices } = await reply(session);
  assert.equal(own().length, 0); assert.match(notices.join(), /沒有收到他說的話/); assert.equal(requests.length, 1);
});

test("收尾寫錯、全形括號、漏開頭都收得起來；其他地方冒出來的也不露", () => {
  for (const block of [LETTER, LETTER.replace("[/寄信]", "[/信]"), LETTER.replace("[/寄信]", "[/]"), LETTER.replace("[/寄信]", "[寄信]"), LETTER.replace("[寄信]", "【寄信】").replace("[/寄信]", "【／寄信】"), LETTER.replace("[寄信]\n", "")]) {
    const got = takeLetterFromReply(`好。\n\n${block}`, { asked: true });
    assert.equal(got.cleaned, "好。", block); assert.equal(got.letter?.body, BODY, block);
  }
  assert.equal(takeLetterFromReply(`${LETTER}\n好。`, { asked: true }).cleaned, "好。", "信放前面，說的話留著");
  const inner = takeLetterFromReply("好。\n[寄信]\n標題：抽屜\n鑰匙\n[內心]想她[/內心]", { asked: true });
  assert.equal(inner.cleaned, "好。\n[內心]想她[/內心]");
  const parsed = parseAIResponse(`好。\n\n${LETTER}`, [], { splitLines: true });
  assert.deepEqual(parsed.parts.map(p => p.content), ["好。"]);
  assert.deepEqual(splitResponseForPushPreview(`好。\n\n${LETTER}`), ["好。"]);
  assert.equal(stripLetterFromReply("[寄信] 我去郵局了"), "[寄信] 我去郵局了".replace("[寄信]", "").trim(), "沒請他寫信的地方，說的話不能吃掉");
  assert.equal(stripLetterFromReply("我去寄信了"), "我去寄信了");
});

test("日子：最少隔天、最多一年", () => {
  const { id } = room();
  const today = zonedDay(new Date(), userLetterZone());
  const days = (n: string) => takeLetterFromReply(LETTER.replace("：3", `：${n}`), { asked: true }).letter!.days;
  assert.equal(days("0"), 1); assert.equal(days("9999"), 365); assert.equal(days("12 天"), 12);
  assert.equal(keepHisLetter(id, { title: "a", days: 1, body: "b" })!.deliverOn, nextDay(today, 1));
});

test("兩個分頁：另一邊剛寫過、這邊的存檔還沒看到，也不會多一封", () => {
  const { id } = room();
  assert.ok(keepHisLetter(id, { title: "a", days: 1, body: "b" }));
  kvSet(LETTERS, "[]"); kvSet(HIS_LETTERS_KEY, "{}"); // 另一個分頁自己的那份還是舊的
  assert.equal(canWriteHisLetter(id), false);
  assert.equal(keepHisLetter(id, { title: "c", days: 1, body: "d" }), null);
});

test("等回覆的時候角色被刪、開關被關：不收", () => {
  const off = room(); setHisLettersOn(off.id, false);
  assert.equal(keepHisLetter(off.id, { title: "a", days: 1, body: "b" }), null);
  const going = room(); markCharacterDeleting(going.id);
  assert.equal(keepHisLetter(going.id, { title: "a", days: 1, body: "b" }), null, "正在刪也不收");
  const gone = room(); saveCharacters(loadCharacters().filter(c => c.id !== gone.id));
  assert.equal(keepHisLetter(gone.id, { title: "a", days: 1, body: "b" }), null);
  assert.equal(loadFutureLetters().length, 0);
});

test("至少隔幾天：沒設過是 7；改成 3、30 照新的算；每個角色分開；另一個分頁寫的也照算；關掉再開天數還在", () => {
  const other = newChar().id, { id } = room();
  const at = (days: number, more = 1_000) => { kvSet(HIS_LETTERS_KEY, JSON.stringify({ ...JSON.parse(kvGet(HIS_LETTERS_KEY) ?? "{}"), [id]: { ...JSON.parse(kvGet(HIS_LETTERS_KEY) ?? "{}")[id], lastAt: new Date(Date.now() - days * DAY - more).toISOString() } })); return canWriteHisLetter(id); };
  assert.equal(getHisLetterDays(id), HIS_LETTER_DAYS); assert.equal(HIS_LETTER_DAYS, 7);
  assert.deepEqual([at(6), at(7)], [false, true]);
  setHisLetterDays(id, 3); assert.deepEqual([at(2), at(3)], [false, true]);
  setHisLetterDays(id, 30); assert.deepEqual([at(8), at(29), at(30)], [false, false, true]);
  assert.equal(getHisLetterDays(other), 7);
  for (const bad of [0, 61, 2.5, NaN]) { setHisLetterDays(id, bad); assert.equal(getHisLetterDays(id), 30); }
  setHisLettersOn(id, false); setHisLettersOn(id, true); assert.equal(getHisLetterDays(id), 30);
  // 這一頁還沒看到另一個分頁寫的那封
  at(40); window.localStorage.setItem(CLAIMS, JSON.stringify({ [`own:${id}`]: Date.now() - 20 * DAY }));
  assert.equal(canWriteHisLetter(id), false); window.localStorage.removeItem(CLAIMS);
  kvSet(HIS_LETTERS_KEY, JSON.stringify({ [id]: { days: "壞掉" } })); assert.equal(getHisLetterDays(id), 7);
  setHisLetterDays(id, 12); assert.equal(JSON.parse(kvGet(HIS_LETTERS_KEY)!)[id].days, 12, "跟開關存在同一份，備份還原一起走");
});

test("重試那次回覆：夾著的信當沒寫過，可以重寫；偷看過、送到的留著；更早那封的七天照算", () => {
  const { id } = room();
  const old = new Date(Date.now() - 20 * DAY).toISOString();
  kvSet(HIS_LETTERS_KEY, JSON.stringify({ [id]: { lastAt: old } }));
  const since = new Date(Date.now() - 1000).toISOString();
  assert.ok(keepHisLetter(id, { title: "a", days: 1, body: "b" }));
  withdrawHisLetters(id, new Date(Date.now() + 5000).toISOString()); assert.equal(own().length, 1, "重試的是後面那則");
  withdrawHisLetters(id, since);
  assert.equal(own().length, 0); assert.equal(JSON.parse(kvGet(HIS_LETTERS_KEY)!)[id].lastAt, old); assert.ok(canWriteHisLetter(id));
  assert.ok(keepHisLetter(id, { title: "a", days: 1, body: "b" }));
  kvSet(LETTERS, JSON.stringify(loadFutureLetters().map(l => ({ ...l, peeked: true }))));
  withdrawHisLetters(id, since); assert.equal(own().length, 1);
});

test("備份：舊備份沒有這一欄當作開；還原後七天和開關都在；壞掉的當空的", () => {
  const { id } = room();
  kvSet(HIS_LETTERS_KEY, ""); assert.ok(isHisLettersOn(id));
  kvSet(HIS_LETTERS_KEY, "[1"); assert.ok(isHisLettersOn(id)); assert.ok(canWriteHisLetter(id));
  keepHisLetter(id, { title: "a", days: 1, body: "b" }); setHisLettersOn(id, false);
  const saved = [kvGet(HIS_LETTERS_KEY)!, kvGet(LETTERS)!];
  kvSet(HIS_LETTERS_KEY, "{}"); kvSet(LETTERS, "[]"); window.localStorage.removeItem(CLAIMS);
  kvSet(HIS_LETTERS_KEY, saved[0]); kvSet(LETTERS, saved[1]);
  assert.equal(isHisLettersOn(id), false); setHisLettersOn(id, true); assert.equal(canWriteHisLetter(id), false);
  kvSet(HIS_LETTERS_KEY, JSON.stringify({ [id]: { lastAt: new Date(Date.now() + 90 * DAY).toISOString() } })); kvSet(LETTERS, "[]"); window.localStorage.removeItem(CLAIMS);
  assert.ok(canWriteHisLetter(id), "手機時間調過，不會永遠寫不了");
});

test("快到的日子：資料和行事曆裡七天內的才提；過了、太遠的不提", async () => {
  const { id, session } = room();
  const today = zonedDay(new Date(), userLetterZone());
  const md = (n: number) => { const d = nextDay(today, n); return `${Number(d.slice(5, 7))}月${Number(d.slice(8))}日`; };
  const date = nextDay(today, 2);
  saveCalendarWeekPlan({ id: "w1", ownerType: "character", ownerId: id, weekStart: getWeekStartIso(new Date(`${date}T12:00:00`)), updatedAt: "", items: [{ id: "i1", date, weekday: "", startTime: "18:00", endTime: "20:00", location: "", title: "看海", colorKey: "blue", source: "manual", kind: "meetup", createdAt: "", updatedAt: "" }] } as never);
  const lines = specialDaysAhead(id, "小滿", { his: `生日：${md(4)}`, hers: `${md(20)}是紀念日。生日 ${md(-1)}` });
  assert.deepEqual(lines, ["你和小滿約好的「看海」，還有 2 天", `你的資料裡寫的「生日：${md(4)}」，還有 4 天`]);
  assert.deepEqual(specialDaysAhead(id, "小滿", { his: "", hers: `${md(5)}是紀念日` }).at(-1), `小滿的資料裡寫的「${md(5)}是紀念日」，還有 5 天`);
  answer = { text: "嗯。" }; await reply(session); assert.match(requests[0], /快到的日子：你和[^\n]*看海/);
});

test("要送到雲端代回的那份不帶寫信那段；群聊、主動訊息、微信、LINE 都不附", async () => {
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync("lib/chat-engine.ts", "utf8");
  assert.match(engine, /const bailoutMessages = withoutLetterOffer\(llmMessages\)/);
  assert.match(engine, /\.\.\.withoutLetterOffer\(requestMessages\)/);
  assert.match(engine, /withoutLetterOffer\(snapshotMessages\)/);
  for (const file of ["lib/weixin-cloud-sync.ts", "lib/follow-up-service.ts", "lib/line-bridge.ts", "lib/weixin-bridge.ts", "lib/group-chat-engine.ts"]) assert.doesNotMatch(readFileSync(file, "utf8"), /mayWriteLetter/, file);
});
