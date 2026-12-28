// 群聊的路人：沒加就跟以前一樣；一次呼叫；只能打字；記憶裡看得出是路人說的
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { createGroupSession, loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions, type ChatSession } from "../../lib/chat-storage";
import { annotateGroupHistory, generateGroupChatCompletion, generateGroupOfflineChatCompletion, groupTopicLines, parseGroupChatResponse } from "../../lib/group-chat-engine";
import { GROUP_EXTRAS_MAX, extraNameProblem, extraWords, groupExtrasOf, isGroupExtraId, onlyExtraWords, removeGroupExtra, saveGroupExtra, suggestGroupExtras, withExtras } from "../../lib/group-extras";
import { loadNativeTimeline } from "../../lib/short-term-assembler";
import { deserializeValue, serializeValue } from "../../lib/data-management/serializers";

function group(options?: { isSpectator?: boolean }) {
  const { id } = newChar(), other = { ...createCharacter({ name: "小棠", persona: "學妹" } as never), id: `${id}b` };
  saveCharacters([...loadCharacters(), other as never]);
  const { id: sid } = createGroupSession("河堤群", [id, other.id], options);
  const now = () => loadChatSessions().find(item => item.id === sid)!;
  const say = (content: string) => pushChatMessage({ sessionId: sid, role: "user", content } as never);
  const store = (results: Array<{ characterId: string; characterName: string; responseText: string }>) => results.forEach(r => pushChatMessage({ sessionId: sid, role: "assistant", content: r.responseText, senderCharacterId: r.characterId, senderName: r.characterName } as never));
  return { id, sid, now, say, store, send: () => generateGroupChatCompletion(now(), loadChatMessages(sid), undefined, { skipMemorySummarization: true }) };
}
const keeper = (session: ChatSession) => saveGroupExtra(session.id, { name: "老闆娘", intro: "巷口麵店的，嗓門大" })[0];

test("沒加路人：送出去的一字不差，別人冒出來的名字照樣丟掉", async () => {
  const g = group(); g.say("餓了");
  setModel(() => "[阿澈]: 吃麵\n[老闆娘]: 來喔");
  const before = await g.send(), sent = calls[0];
  assert.doesNotMatch(sent, /路人/); assert.deepEqual(before.map(r => r.characterName), ["阿澈"]);
  saveChatSessions(loadChatSessions().map(item => item.id === g.sid ? { ...item, groupExtras: [] } : item));
  calls.length = 0; await g.send();
  const plain = (text: string) => text.replace(/\d{1,2}[:：]\d{2}(?::\d{2})?/g, "").replace(/20\d\d[-/年]\d+[-/月]\d+/g, "");
  assert.equal(plain(calls[0]), plain(sent));
});

test("加了：還是一次呼叫，規則用禁止寫，路人的話跟角色一起回來", async () => {
  const g = group(), extra = keeper(g.now()); g.say("餓了");
  let sent = "";
  const real = globalThis.fetch; globalThis.fetch = (async (_u: string, init: { body: string }) => { sent = init.body; return real(_u, init as never); }) as never;
  setModel(() => "[阿澈]: 吃麵\n[老闆娘]: 今天有滷蛋喔\n[小棠]: 我也要");
  try {
    const results = await g.send();
    assert.equal(calls.length, 1);
    assert.deepEqual(results.map(r => [r.characterName, r.responseText]), [["阿澈", "吃麵"], ["老闆娘", "今天有滷蛋喔"], ["小棠", "我也要"]]);
    assert.equal(results[1].characterId, extra.id); assert.ok(isGroupExtraId(extra.id));
  } finally { globalThis.fetch = real; }
  assert.match(sent, /群裡的路人/); assert.match(sent, /巷口麵店的/); assert.match(sent, /大部分的回覆他們都不說話/); assert.match(sent, /禁止替/);
  assert.ok(!loadCharacters().some(item => item.name === "老闆娘"), "不進角色和聯絡人");
  assert.deepEqual(g.now().participantIds!.length, 2, "不算成員");
});

test("路人只能打字：錢、語音、照片、動作、內心都拿掉，整句只有那些就不出現", () => {
  assert.equal(extraWords("[內心]好想偷看[/內心]\n來喔\n[紅包:88:請妳]\n[語音條:哈囉]"), "來喔");
  for (const text of ["[紅包:88:請妳]", "[老闆娘領取了小晴的紅包]", "[語音條:哈囉]", "[老闆娘拍了拍阿澈]", "[執行動作:播歌({\"a\":1})]", "[表情包:笑]"]) assert.equal(extraWords(text), "", text);
  const kept = onlyExtraWords([{ characterId: "extra_1", responseText: "[紅包:88:請妳]" }, { characterId: "c", responseText: "[紅包:88:請妳]" }]);
  assert.deepEqual(kept.map(item => item.characterId), ["c"], "角色的不受影響");
});

test("半截、沒寫名字、改原文：認得路人，沒名字的還是算第一位角色", () => {
  const g = group(); keeper(g.now());
  const names = withExtras(new Map([["阿澈", g.id], ["小棠", `${g.id}b`]]), g.now());
  assert.deepEqual(parseGroupChatResponse("[阿澈]: 走\n[老闆娘]: 慢走\n[老", names).map(r => r.characterName), ["阿澈", "老闆娘"]);
  assert.equal(parseGroupChatResponse("走吧", names)[0].characterName, "阿澈");
});

test("記憶和話題盒看得出是路人說的；拿掉、改名以後也一樣；沒有自己的記憶", () => {
  const g = group(), extra = keeper(g.now());
  g.say("我要去台中"); g.store([{ characterId: extra.id, characterName: "老闆娘", responseText: "我也喜歡抹茶" }, { characterId: g.id, characterName: "阿澈", responseText: "路上小心" }]);
  const lines = () => loadNativeTimeline(g.id, { userName: "小晴" });
  const said = () => lines().find(line => line.content.includes("抹茶"))!;
  assert.match(said().content, /老闆娘（群裡的路人）: 我也喜歡抹茶/); assert.equal(said().byUser, undefined);
  assert.match(groupTopicLines(loadChatMessages(g.sid), g.now().participantIds!, "小晴").find(line => line.text.includes("抹茶"))!.text, /^\[老闆娘（群裡的路人）\]: /);
  assert.equal(loadNativeTimeline(extra.id, { userName: "小晴" }).length, 0);
  saveGroupExtra(g.sid, { ...extra, name: "麵店阿姨" });
  assert.match(annotateGroupHistory(loadChatMessages(g.sid), [], "小晴").map(m => m.content).join("\n"), /\[麵店阿姨\]: 我也喜歡抹茶/, "聊天裡跟著現在的名字");
  removeGroupExtra(g.sid, extra.id);
  assert.equal(groupExtrasOf(g.now()).length, 0);
  assert.match(annotateGroupHistory(loadChatMessages(g.sid), [], "小晴").map(m => m.content).join("\n"), /\[老闆娘\]: 我也喜歡抹茶/);
  assert.match(said().content, /群裡的路人/);
});

test("名字：跟角色、自己、別的路人重複，或系統要用的都擋下說原因", () => {
  const g = group(), extra = keeper(g.now());
  for (const name of ["", "阿澈", "小棠", "老闆娘", "使用者", "內心", "老[闆", "店：長"]) assert.ok(extraNameProblem(name, g.now()), name);
  assert.equal(extraNameProblem("老闆娘", g.now(), extra.id), null, "改自己那一個不算重複");
  assert.equal(extraNameProblem("郵差", g.now()), null);
});

test("請模型想：一次呼叫，重複和格式不對的不收，有上限", async () => {
  const g = group(); keeper(g.now());
  setModel(() => "1. 郵差｜每天下午來\n老闆娘｜重複的\n阿澈｜角色\n沒有格式\n- 里長｜愛管事");
  assert.deepEqual(await suggestGroupExtras(g.now()), { added: 2 });
  assert.equal(calls.length, 1); assert.deepEqual(groupExtrasOf(g.now()).map(item => item.name), ["老闆娘", "郵差", "里長"]);
  for (let i = 0; i < 10; i += 1) saveGroupExtra(g.sid, { name: `鄰居${i}`, intro: "" });
  assert.equal(groupExtrasOf(g.now()).length, GROUP_EXTRAS_MAX);
  calls.length = 0; assert.equal((await suggestGroupExtras(g.now())).added, 0); assert.equal(calls.length, 0, "滿了不花呼叫");
});

test("圍觀群也能用；線下和通話不出現；備份還原都在", async () => {
  const g = group({ isSpectator: true }); saveGroupExtra(g.sid, { name: "老闆娘", intro: "巷口麵店的", avatar: "data:image/png;base64,AA==" });
  g.store([{ characterId: g.id, characterName: "阿澈", responseText: "開店沒" }]);
  setModel(() => "[老闆娘]: 開了\n[阿澈]: 走");
  assert.deepEqual((await g.send()).map(r => r.characterName), ["老闆娘", "阿澈"]);
  assert.match(calls[0] + "", /./);
  const call = await generateGroupChatCompletion(g.now(), loadChatMessages(g.sid), undefined, { appTags: ["group_chat", "voice"], skipMemorySummarization: true });
  assert.deepEqual(call.map(r => r.characterName), ["阿澈"]);
  let sent = ""; const real = globalThis.fetch; globalThis.fetch = (async (u: string, init: { body: string }) => { sent += init.body; return real(u, init as never); }) as never;
  setModel(() => "<content>\n他們走到河堤。\n</content>\n<summary>\n到河堤。\n</summary>");
  try { await generateGroupOfflineChatCompletion(g.now(), loadChatMessages(g.sid)); } finally { globalThis.fetch = real; }
  assert.doesNotMatch(sent, /群裡的路人/);
  const back = await deserializeValue(JSON.parse(JSON.stringify(await serializeValue(g.now())))) as ChatSession;
  assert.deepEqual(back.groupExtras, g.now().groupExtras);
});
