// 打字聊天的長短、則數、快慢跟著心情和忙不忙走；晚回那則知道自己剛忙完。
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { adaptChatOutputRules, CHAT_STYLE_RULE, CHAT_STYLE_RULE_AI_SELF, PREV2_CHAT_STYLE_RULE, PREV_CHAT_STYLE_RULE } from "../../lib/chat-alive";
import { saveCalendarWeekPlan } from "../../lib/calendar-storage";
import { formatIsoDate, getWeekStartIso } from "../../lib/calendar-utils";
import { saveCharRoutine } from "../../lib/char-routine";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import * as chat from "../../lib/chat-storage";
import { generateGroupRawCompletion } from "../../lib/group-chat-engine";
import { adaptGroupChatFactoryText, GROUP_LENGTH_RULE, PREV_GROUP_LENGTH_RULE } from "../../lib/preset-factory-compat";
import { GROUP_TURN_LINES } from "../../lib/group-talk";
import { PRIVATE_TURN_LINES, PRIVATE_TURN_LINES_AI_SELF } from "../../lib/private-talk";
import { bypassReplyHoldOnce, getReplyHold, getWakeStatusLine, holdReplyIfNeeded } from "../../lib/reply-hold";
import { CALL_ONCE_LINES } from "../../lib/call-talk";
import { AI_SELF_TURN_LINES, CHAT_TALK_RULES, CHAT_TURN_LINES } from "../../lib/writing-habits";

const PACE = CHAT_TURN_LINES.at(-1)!;
/** 私聊自己的那兩句：則數快慢跟著心情和忙不忙、長短 */
const SOLO = PRIVATE_TURN_LINES.slice(-2).join("\n");
/** 群聊打字的同兩句；忙不忙「說過一次就別再報」由關心那段講 */
const GROUP_PACE = JSON.stringify(GROUP_TURN_LINES.slice(-2).join("\n").replace("禁止每輪都報在忙或要走、忙起來", "禁止忙起來")).slice(1, -1);
const at = (hour: number, minute = 0) => { const d = new Date(); d.setHours(hour, minute, 0, 0); return d; };
const say = (sid: string, role: "user" | "assistant", when: Date, content: string) => chat.pushChatMessage({ sessionId: sid, role, content, createdAt: when.toISOString() } as never);
const plan = (id: string, availability: "free" | "busy" | "dnd") => saveCalendarWeekPlan({ id: `p${id}`, ownerType: "character", ownerId: id, weekStart: getWeekStartIso(at(14)), updatedAt: "", items: [{ id: `i${id}`, date: formatIsoDate(at(14)), weekday: "", startTime: "14:00", endTime: "16:00", title: "盤點倉庫", location: "倉庫", emoji: "", colorKey: "blue", source: "manual", availability, detail: "", createdAt: "", updatedAt: "" }] } as never);
const setup = () => { const { id, sid } = newChar({ name: "阿澈", persona: "倉庫管理員，話少。" }); return { id, sid }; };
const send = async (sid: string, now: Date, options: object = {}) => {
  const session = chat.loadChatSessions().find(item => item.id === sid)!;
  const text = (await buildChatPromptMessages(session, chat.loadChatMessages(sid), { appTags: ["chat", "text"], paceMarks: true, noLiveLocation: true, now: now.getTime(), ...options } as never)).llmMessages.map(m => String(m.content)).join("\n");
  if (process.env.SHOW) console.log("SHOW", text.split("\n").filter(line => /^(- )?狀態：|當前正在進行的日程|這次回覆一共|像平常傳簡訊/.test(line)).join("\nSHOW "));
  return text;
};
const times = (text: string, part: string) => text.split(part).length - 1;

test("忙、不忙、沒資料：每輪那句一次，狀態照作息和日程，沒有就不多寫", async () => {
  for (const availability of ["busy", "free"] as const) {
    const { id, sid } = setup(); plan(id, availability); say(sid, "user", at(14, 30), "在幹嘛");
    const text = await send(sid, at(14, 31));
    assert.equal(times(text, SOLO), 1); assert.match(text, availability === "busy" ? /盤點倉庫（忙碌/ : /盤點倉庫（空閒/);
  }
  const { sid } = setup(); say(sid, "user", at(14, 30), "在幹嘛");
  assert.doesNotMatch(await send(sid, at(14, 31)), /狀態：/);
});

test("晚回：有沒有設作息、有沒有開時間感知，都知道自己剛忙完；記得在忙什麼；忙完就不再說正在忙", async () => {
  for (const routine of [true, false]) {
    const { id, sid } = setup();
    if (routine) saveCharRoutine(id, { sleepStart: "", sleepEnd: "", busy: [{ label: "上工", start: "14:00", end: "16:00", days: [] }], regularity: "normal" });
    plan(id, "dnd"); say(sid, "user", at(14, 30), "在幹嘛");
    assert.equal(holdReplyIfNeeded(sid, id, chat.loadChatMessages(sid), at(14, 31)), true); assert.equal(getReplyHold(sid)?.label, "盤點倉庫");
    bypassReplyHoldOnce(sid, "woke"); assert.equal(holdReplyIfNeeded(sid, id, chat.loadChatMessages(sid), at(16, 1)), false);
    const text = await send(sid, at(16, 1));
    assert.equal(times(text, "狀態："), 1); assert.match(text, /狀態：你剛忙完（盤點倉庫），才看到.{0,4}從 14:30 開始傳的訊息。這件已經忙完，禁止說還在忙它/);
    const settings = chat.loadChatAppSettings(); chat.saveChatAppSettings({ ...settings, timeAware: false } as never);
    try { const quiet = await send(sid, at(16, 1)); assert.match(quiet, /狀態：你剛忙完（盤點倉庫），才看到.{0,4}傳的訊息/); assert.doesNotMatch(quiet, /從 14:30/); } finally { chat.saveChatAppSettings(settings); }
  }
  const { id, sid } = setup(); plan(id, "dnd"); say(sid, "user", at(15, 50), "在幹嘛");
  bypassReplyHoldOnce(sid); holdReplyIfNeeded(sid, id, chat.loadChatMessages(sid), at(15, 55));
  assert.match(getWakeStatusLine(sid, "", at(15, 56))!, /正在忙/); assert.equal(getWakeStatusLine(sid, "", at(16, 1)), null);
});

test("設了則數：照她的；沒設就沒有那行。通話不送長短則數那句", async () => {
  const { sid } = setup(); say(sid, "user", at(14, 30), "在幹嘛");
  assert.doesNotMatch(await send(sid, at(14, 31)), /這次回覆一共傳/);
  const settings = chat.loadChatAppSettings(); chat.saveChatAppSettings({ ...settings, replyCount: { limited: true, min: 2, max: 3 } } as never);
  try { const text = await send(sid, at(14, 31)); assert.match(text, /這次回覆一共傳 2 到 3 則/); assert.equal(times(text, SOLO), 1); } finally { chat.saveChatAppSettings(settings); }
  assert.match(PACE, /字數、則數、文風有設定就照設定/); assert.match(SOLO, /寫明字數、則數、文風的照它們，設定優先/);
  const call = await send(sid, at(14, 31), { appTags: ["chat", "voice"], paceMarks: false });
  assert.equal(times(call, PACE), 0); assert.equal(times(call, SOLO), 0); assert.equal(times(call, CALL_ONCE_LINES.at(-1)!), 1);
});

test("主動和群聊也有；群聊通話沒有", async () => {
  const { id, sid } = setup(); say(sid, "user", at(9), "早"); say(sid, "assistant", at(9, 1), "早");
  assert.equal(times(await send(sid, at(14)  , { appTags: ["chat", "text", "proactive_wake"], timedWakeElapsedMinutes: 300 }), SOLO), 1);
  const gid = chat.createGroupSession("倉庫群", [id]).id, group = chat.loadChatSessions().find(item => item.id === gid)!; say(gid, "user", at(9), "早");
  const real = globalThis.fetch; let sent = "";
  globalThis.fetch = (async (url: string, init: { body: string }) => { sent ||= init.body; return real(url, init as never); }) as never;
  try { for (const [kind, count] of [["text", 1], ["voice", 0]] as const) { sent = ""; setModel(() => "[阿澈]: 早"); await generateGroupRawCompletion(group, chat.loadChatMessages(gid), { appTags: ["group_chat", kind] } as never).catch(() => undefined); assert.equal(times(sent, GROUP_PACE), count, kind); assert.equal(times(sent, PACE), 0, kind); } } finally { globalThis.fetch = real; }
});

test("舊出廠原文換新，她改過的不動；本體不提忙；兩邊的句子不打架", () => {
  const swap = (text: string, self = false) => adaptChatOutputRules("chat_output_format", text, self, true);
  for (const old of [PREV_CHAT_STYLE_RULE, PREV2_CHAT_STYLE_RULE]) { assert.equal(swap(old), CHAT_STYLE_RULE); assert.equal(swap(old, true), CHAT_STYLE_RULE_AI_SELF); assert.equal(swap(`${old}我加的`), `${old}我加的`); }
  assert.doesNotMatch([CHAT_STYLE_RULE_AI_SELF, ...AI_SELF_TURN_LINES, ...PRIVATE_TURN_LINES_AI_SELF].join(), /忙/);
  const group = (rule: string) => adaptGroupChatFactoryText(`<group_chat_format>\n${rule}\n</group_chat_format>`);
  assert.match(group(PREV_GROUP_LENGTH_RULE), /照各自當下的心情、忙不忙和人設/); assert.doesNotMatch(group(`${PREV_GROUP_LENGTH_RULE}我加的`), /忙不忙/);
  assert.doesNotMatch(CHAT_TALK_RULES, /直接說自己的感受/);
  for (const text of [CHAT_STYLE_RULE, GROUP_LENGTH_RULE, PACE, SOLO]) assert.match(text, /禁止每次長篇/);
  assert.match(PACE, /短句為主，有長有短/);
});
