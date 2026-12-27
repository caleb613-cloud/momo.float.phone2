// 時光信照郵差時間送到：收信人那邊 09:00～12:30；回信當天 17:30 前（不行就隔天早上）；每封回信只打一次（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { characterLetterZone, deliverDueFutureLetters, isLetterReplyStuck, isReplyOnTheWay, letterArrivalDay, letterArrivesAt, listUnopenedEnvelopes, loadFutureLetters, postDueReplies, sendSlowLetter, userLetterZone, writeFutureLetter, writeSlowLetterReply } from "../../lib/future-letters";
import { dayPart, letterArrival, replyArrival, replyWrittenAt, zonedDay, zonedInstant } from "../../lib/letter-post";
import { zonedWallClock } from "../../lib/calendar-storage";
import { createOrGetSession, loadChatMessages } from "../../lib/chat-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { saveApiConfigs } from "../../lib/settings-storage";
import { isGenerationRunning } from "../../lib/generation-runs";

const TPE = "Asia/Taipei", NYC = "America/New_York", TYO = "Asia/Tokyo";
const HOUR = 3_600_000;
const minute = (at: Date, zone: string) => { const wall = zonedWallClock(at, zone); return wall.getHours() * 60 + wall.getMinutes(); };
const settle = async (id: string) => { for (let i = 0; i < 300 && isGenerationRunning(`letter-reply:${id}`); i += 1) await new Promise(resolve => setTimeout(resolve, 5)); };
const mine = (id: string) => loadFutureLetters().find(l => l.id === id)!;
const zoneOf = (id: string, timeZone?: string) => saveCharacters(loadCharacters().map(c => c.id === id ? { ...c, timeZone } as never : c));
const notes = (characterId: string) => loadChatMessages(createOrGetSession(characterId).id).map(m => m.content);

test("時刻換算：夏令時間開始、結束那天都對；同一封信每次算都一樣", () => {
  for (const [zone, day] of [[NYC, "2026-03-08"], [NYC, "2026-11-01"], [TPE, "2026-12-29"], ["Europe/London", "2026-03-29"], ["Pacific/Auckland", "2026-09-27"]] as const) {
    const at = zonedInstant(day, 9 * 60 + 15, zone);
    assert.equal(zonedDay(at, zone), day);
    assert.equal(minute(at, zone), 9 * 60 + 15, `${zone} ${day}`);
  }
  const letter = { id: "fl_1", writtenAt: "2026-12-28T04:00:00Z", deliverOn: "2026-12-29" };
  assert.equal(letterArrival(letter, NYC).getTime(), letterArrival({ ...letter }, NYC).getTime());
});

test("一千封信：都在收信人那邊的早上或中午；回信在她那邊的白天、不早於收到；先後不顛倒", () => {
  for (const [char, user] of [[TPE, TPE], [NYC, TPE], [TYO, TPE], [TPE, NYC], ["Pacific/Auckland", NYC], ["Pacific/Honolulu", TPE], ["Europe/London", TPE]] as const) {
    let sameDay = 0;
    for (let i = 0; i < 150; i += 1) {
      const written = new Date(Date.UTC(2026, i % 12, 1 + (i % 27), i % 24, i % 60));
      const letter = { id: `fl_${char}_${i}`, writtenAt: written.toISOString(), deliverOn: zonedDay(new Date(written.getTime() + 24 * HOUR), user) };
      const received = letterArrival(letter, char);
      const at = minute(received, char);
      assert.ok(at >= 540 && at <= 750, `${char} 收到 ${at}`);
      const arrival = replyArrival(letter.id, received, user);
      const back = minute(arrival, user);
      assert.ok(back >= 540 && back <= 1050, `${user} 回信 ${back}`);
      const wrote = replyWrittenAt(letter.id, received, arrival);
      assert.ok(written < received && received < wrote && wrote < arrival);
      assert.ok(["早上", "中午", "下午"].includes(dayPart(wrote, char)));
      if (zonedDay(arrival, user) === zonedDay(received, user)) sameDay += 1;
    }
    if (char === user) assert.equal(sameDay, 150, "同一個時區一定當天回到");
  }
});

test("慢信：半夜不送；早上送到、回信先寫好不露內文，到時刻才出現；只打一次", async () => {
  const { id } = newChar();
  const wroteAt = new Date(Date.now() - 1 * 24 * HOUR);
  const sent = sendSlowLetter(id, "櫃檯上的鑰匙還在嗎", 1, wroteAt);
  const letterId = sent.ok ? sent.letter.id : "";
  assert.equal(characterLetterZone(id), userLetterZone(), "角色沒設時區就用她的");
  const arrive = letterArrivesAt(mine(letterId)).getTime();
  setModel(() => "還在，我收著。");
  assert.equal(deliverDueFutureLetters(arrive - 60_000), 0);
  assert.equal(mine(letterId).delivered, false);
  assert.ok(!notes(id).some(text => /慢信/.test(text)), "時刻前私聊不提示");
  assert.equal(deliverDueFutureLetters(arrive + 60_000), 1);
  await settle(letterId);
  assert.equal(Date.parse(mine(letterId).deliveredAt!), arrive, "記送達時刻，不是打開的時間");
  assert.equal(calls.length, 1);
  assert.match(calls[0], /你在你那邊的 \d{4}-\d{2}-\d{2}（[^）]+）(早上|中午)收到這封信。你寫回信的當下，你那邊是[^。]*(早上|中午|下午)。回信會在[^。]*當天[^。]*送到/);
  assert.match(calls[0], /「今晚」「明天」這類話可以寫，一律從你寫信的那一天算起[^\n]*禁止把白天寫的信寫成晚上/);
  // 測試時真正的現在可能已經過了送達時刻：照時刻兩種都要對
  const due = Date.parse(mine(letterId).replyDueAt ?? mine(letterId).replyAt!);
  if (isReplyOnTheWay(mine(letterId))) {
    assert.equal(mine(letterId).reply, undefined);
    assert.ok(!listUnopenedEnvelopes().some(e => e.letter.id === letterId));
    assert.ok(!notes(id).some(text => /回了你的慢信/.test(text)));
    assert.equal(postDueReplies(due - 1000), 0);
    assert.equal(postDueReplies(due + 1000), 1);
  }
  assert.equal(mine(letterId).reply, "還在，我收著。");
  assert.equal(mine(letterId).replyDraft, undefined);
  assert.equal(Date.parse(mine(letterId).replyAt!), due);
  assert.match(mine(letterId).replyDay!, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(listUnopenedEnvelopes().some(e => e.letter.id === letterId && e.kind === "reply"));
  assert.equal(notes(id).filter(text => /回了你的慢信/.test(text)).length, 1);
  deliverDueFutureLetters(due + HOUR); await settle(letterId);
  assert.equal(calls.length, 1);
});

test("三天後才開 App：信和回信都直接補到，日期照推算的那天；那之後的聊天不帶進信裡", async () => {
  const { id } = newChar();
  zoneOf(id, NYC);
  const { pushChatMessage } = await import("../../lib/chat-storage");
  const sent = sendSlowLetter(id, "今天的雲很好看", 1, new Date(Date.now() - 6 * 24 * HOUR));
  const letterId = sent.ok ? sent.letter.id : "";
  pushChatMessage({ sessionId: createOrGetSession(id).id, role: "user", content: "這句是剛剛才說的" } as never);
  setModel(() => "我也看到了。");
  deliverDueFutureLetters(); await settle(letterId);
  const letter = mine(letterId);
  assert.equal(letter.reply, "我也看到了。");
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0], /這句是剛剛才說的/);
  assert.ok(Date.now() - Date.parse(letter.replyAt!) > 24 * HOUR);
  assert.ok(Date.parse(letter.writtenAt) < Date.parse(letter.deliveredAt!) && Date.parse(letter.deliveredAt!) < Date.parse(letter.replyAt!));
  assert.equal(zonedDay(new Date(letter.deliveredAt!), NYC), letter.deliverOn);
});

test("回信失敗停住等她按，按了照原本的時刻送到；寫到一半標沒寫完；另一個分頁送過就不再送", async () => {
  const { id } = newChar();
  const old = new Date(Date.now() - 10 * 24 * HOUR);
  const make = () => { const sent = sendSlowLetter(id, "等你", 1, old); return sent.ok ? sent.letter.id : ""; };
  const first = make();
  setModel(() => ({ status: 500 }));
  for (let i = 0; i < 3; i += 1) { deliverDueFutureLetters(); await settle(first); }
  assert.equal(calls.length, 1);
  assert.equal(isLetterReplyStuck(mine(first)), true);
  setModel(() => ({ truncated: "我把那封還放在" }));
  await writeSlowLetterReply(first);
  assert.deepEqual([mine(first).reply, mine(first).replyCut, mine(first).replyDraftCut], ["我把那封還放在", true, undefined]);
  // 另一個分頁剛送過：這邊的舊資料還寫著沒送
  const second = make();
  window.localStorage.setItem("float_letter_claims_v1", JSON.stringify({ [`deliver:${second}`]: Date.now() }));
  setModel(() => "回你");
  deliverDueFutureLetters(); await settle(second);
  assert.equal(calls.length, 0);
  assert.equal(mine(second).delivered, false);
  window.localStorage.setItem("float_letter_claims_v1", JSON.stringify({ [`deliver:${second}`]: Date.now() - 7 * HOUR }));
  deliverDueFutureLetters(); await settle(second);
  assert.equal(calls.length, 1, "太久以前的記號不算，信不會一直卡著");
});

test("沒設 API：信照送，設好才回；角色寄來的信照她那邊的時間送；舊備份讀得回來", async () => {
  const { id } = newChar();
  saveApiConfigs([]);
  const sent = sendSlowLetter(id, "等你", 1, new Date(Date.now() - 4 * 24 * HOUR));
  const letterId = sent.ok ? sent.letter.id : "";
  setModel(() => "回你");
  deliverDueFutureLetters(); await settle(letterId);
  assert.deepEqual([mine(letterId).delivered, calls.length], [true, 0]);
  saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m" } as never]);
  deliverDueFutureLetters(); await settle(letterId);
  assert.equal(calls.length, 1);
  assert.equal(mine(letterId).reply, "回你");

  setModel(() => "寄達日：2027-06-01\n標題：夏天\n等你一起去看海。");
  const his = await writeFutureLetter(id);
  assert.ok(his.ok);
  assert.match(calls[0], /你寫這封信的當下，你那邊是[^。]+。信會在寄達日的早上或中午送到/);
  const at = letterArrivesAt(his.ok ? his.letter : ({} as never));
  assert.ok(minute(at, userLetterZone()) >= 540 && minute(at, userLetterZone()) <= 750);

  // 以前的資料：沒有新欄位，已送到、已回的原樣
  const legacy = { id: "old1", characterId: id, writtenAt: "2026-01-01T00:00:00Z", deliverOn: "2026-01-02", title: "慢信", body: "舊", delivered: true, deliveredAt: "2026-01-01T16:36:00Z", from: "user" as const, reply: "晚安", replyAt: "2026-01-01T16:40:00Z" };
  assert.equal(letterArrivalDay(legacy), "2026-01-02");
  assert.equal(letterArrivesAt(legacy).toISOString(), "2026-01-01T16:36:00.000Z");
  assert.equal(isReplyOnTheWay(legacy), false);
});

test("寄到時私聊只有一行，不算她在聊天裡說話；角色讀得到全文，記憶整理拿到她的原話而且只有一次", async () => {
  const { id } = newChar();
  const { getChatMessagePreview, getSystemInstructionDisplayContent, pushChatMessage } = await import("../../lib/chat-storage");
  const { loadNativeTimeline } = await import("../../lib/short-term-assembler");
  const session = createOrGetSession(id);
  pushChatMessage({ sessionId: session.id, role: "assistant", content: "早點睡。", createdAt: new Date(Date.now() - 12 * 24 * HOUR).toISOString() } as never);
  setModel(() => "回你");
  const body = "我把鑰匙放在向日葵底下。";
  // 還在路上：聊天、時間線都沒有
  const road = sendSlowLetter(id, body, 7);
  assert.ok(road.ok);
  assert.ok(!notes(id).some(text => text.includes(body)));
  assert.ok(!loadNativeTimeline(id).some(entry => entry.content.includes(body)));
  const sent = sendSlowLetter(id, body, 1, new Date(Date.now() - 5 * 24 * HOUR));
  const letterId = sent.ok ? sent.letter.id : "";
  deliverDueFutureLetters(); await settle(letterId);
  const notice = loadChatMessages(session.id).find(m => m.content.includes(body))!;
  assert.equal(notice.role, "system");
  assert.equal(getSystemInstructionDisplayContent(notice.content), "✉️ 你的慢信寄到了，信收在時光信裡");
  assert.equal(getChatMessagePreview(notice), "✉️ 你的慢信寄到了，信收在時光信裡");
  const spoken = [...loadChatMessages(session.id)].reverse().find(m => m.role !== "system" && m.role !== "tool")!;
  assert.equal(spoken.role, "assistant", "延後回覆、冷場重連看的都是她真的說過的話");
  const seen = loadNativeTimeline(id).filter(entry => entry.content.includes(body));
  assert.equal(seen.length, 1);
  assert.match(seen[0].content, /寫給你的慢信[^\n]*收到/);
  assert.match(seen[0].content, /禁止為了這封信在聊天裡另外回一次[^\n]*禁止在聊天裡先講回信的內容[^\n]*自己提起這封信時可以聊/);
  assert.equal(calls.length, 1, "只有回信那一次");
});
