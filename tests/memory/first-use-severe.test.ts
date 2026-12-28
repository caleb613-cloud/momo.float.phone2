// 第一次使用查錯報告裡的嚴重項目：會掉東西、認錯人、記反、對別人說錯話
import { newChar, put } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { recentPrivateChatLines } from "../../lib/app-character-context";
import { clearOnlineChatMessages, deleteChatMessagesByIds, deleteChatMessagesFrom, loadChatMessages, pushChatMessage, restoreChatMessages, saveChatSessions, loadChatSessions } from "../../lib/chat-storage";
import { loadNativeTimeline } from "../../lib/short-term-assembler";
import { loadBindingConfig, resolveUserIdentity, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { parseGroupChatResponse } from "../../lib/group-chat-engine";
import { topicToMemberMemory } from "../../lib/group-topic-share";
import { isClearRefusal, saysTogether } from "../../lib/strategy-book";
import { addOwnLetter, deleteFutureLetter, loadFutureLetters } from "../../lib/future-letters";
import { recordInterviewMagazineProjectionEvent } from "../../lib/interview-magazine-memory";
import { restedTopicLines } from "../../lib/rested-topics";

const NAMES = { char: "阿澈", user: "小雨" };
const say = (sessionId: string, role: "user" | "assistant" | "system", content: string, more: object = {}) => pushChatMessage({ sessionId, role, content, ...more } as never);
const who = (chat: string, group = chat) => {
  saveUserIdentities([{ id: "a", name: "小雨" }, { id: "b", name: "小晴" }] as never);
  const config = loadBindingConfig();
  config.globalDefaults = { ...config.globalDefaults, userIdentityId: chat };
  config.appDefaults = { ...(config.appDefaults ?? {}), group_chat: { ...(config.appDefaults?.group_chat ?? {}), userIdentityId: group } } as never;
  saveBindingConfig(config);
};

test("55 56 57 69 72 別的 App 讀私聊：語音帶文字、共讀標書名、工具不帶、拒收標明、通話寫清楚誰打給誰", () => {
  const { id, sid } = newChar(); who("a");
  say(sid, "user", "晚上七點約在北站");
  say(sid, "user", "", { mediaType: "audio", mediaData: { label: "不去北站了，改成八點南站" } });
  say(sid, "user", "我搶了王子的皇冠", { origin: "reading_discuss", mediaData: { readingBookTitle: "白雪奇案" } });
  say(sid, "assistant", "[測試工具 風鈴42]", { mediaType: "tool_call" });
  say(sid, "assistant", "我已經訂好位了", { status: "rejected" });
  say(sid, "user", "[我向阿澈發起了語音通話]"); say(sid, "assistant", "[我向小雨發起了視訊通話]");
  say(sid, "user", "收回的", { isRetracted: true });
  const text = recentPrivateChatLines(id, NAMES, 20);
  assert.deepEqual(text.split("\n"), [
    "小雨：晚上七點約在北站", "小雨：[語音條:不去北站了，改成八點南站]", "小雨（一起讀《白雪奇案》時）：我搶了王子的皇冠",
    "阿澈：我已經訂好位了[系統標註：這條訊息已發出，但被對方拒收了]", "小雨：[小雨向阿澈發起了語音通話]", "阿澈：[阿澈向小雨發起了視訊通話]",
  ]);
  for (const file of ["lib/dream-theatre.ts", "lib/strategy-book.ts", "lib/future-letters.ts", "lib/threads-reply-engine.ts"]) assert.match(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"), /recentPrivateChat/, file);
});

test("13 補寫以前的信：先照時間篩，後來再多聊也讀得到當時的", () => {
  const { id, sid } = newChar(); who("a");
  say(sid, "user", "那天說的話", { createdAt: "2026-12-01T00:00:00.000Z" });
  for (let i = 0; i < 40; i++) say(sid, "user", `後來 ${i}`, { createdAt: `2026-12-20T00:00:${String(i).padStart(2, "0")}.000Z` });
  assert.equal(recentPrivateChatLines(id, NAMES, 12, 160, "2026-12-05T00:00:00.000Z"), "小雨：那天說的話");
});

test("03 私聊和群聊用不同身分：寫明是同一個人在那裡用的名字", () => {
  const { id, sid } = newChar(); who("a", "b");
  saveChatSessions([...loadChatSessions(), { id: "g1", contactId: "group:g1", isGroup: true, groupName: "群", participantIds: [id], unreadCount: 0, updatedAt: "" } as never]);
  say(sid, "user", "我是小雨，我怕水"); say("g1", "user", "我是小晴，我喜歡花生");
  const text = loadNativeTimeline(id, { userName: "小雨" }).map(e => e.content).join("\n");
  assert.match(text, /小雨: 我是小雨，我怕水/); assert.match(text, /小雨（在群聊用的名字是小晴）: 我是小晴，我喜歡花生/);
  assert.equal(recentPrivateChatLines(id, { char: "阿澈", user: "小晴" }, 5), "小晴（在私聊用的名字是小雨）：我是小雨，我怕水");
});

test("04 接送對調、答應變不答應、早上變晚上：不當成重複；真的重複才併", () => {
  const at = "2026-12-20T10:00:00.000Z", group = { id: "g", name: "群" }, ctx = { now: Date.parse(at), makeId: () => "n" };
  const box = (summary: string) => ({ id: "t", title: "晚餐", tags: [], summary, from: at, to: at, messageIds: [] }) as never;
  const old = (content: string) => [{ id: "o", characterId: "c", type: "long_term", sourceApp: "chat", content, importance: .5, createdAt: at, updatedAt: at }] as never;
  const base = "明天晚上七點由阿青去車站接小雨，兩人一起去餐廳吃晚餐。";
  assert.equal(topicToMemberMemory(box(base), { id: "c" }, group, old(base), ctx), null);
  assert.ok(topicToMemberMemory(box("明天晚上七點由小雨去車站接阿青，兩人一起去餐廳吃晚餐。"), { id: "c" }, group, old(base), ctx));
  assert.ok(topicToMemberMemory(box("小雨不答應明天一起去餐廳吃晚餐，說想待在家。"), { id: "c" }, group, old("小雨答應明天一起去餐廳吃晚餐，說想待在家。"), ctx));
  assert.ok(topicToMemberMemory(box("明天早上九點在車站門口集合，一起去看展覽。"), { id: "c" }, group, old("明天晚上九點在車站門口集合，一起去看展覽。"), ctx));
});

test("06 模型替她寫的台詞：全形冒號、少括號都不會變成角色說的", () => {
  const names = new Map([["阿青", "1"], ["小嵐", "2"]]);
  const read = (text: string) => parseGroupChatResponse(text, names, "小雨").map(p => [p.characterName, p.responseText]);
  for (const line of ["[使用者]：我在門口", "[小雨]：我在門口", "小雨：我在門口", "[小雨]: 我在門口"]) assert.deepEqual(read(`[阿青]: 到了嗎\n${line}\n小嵐：我到樓下`), [["阿青", "到了嗎"], ["小嵐", "我到樓下"]], line);
});

test("07 32 刪掉的原話不再帶給模型：禁談只留主題、引用框不留原文", () => {
  assert.doesNotMatch(restedTopicLines([{ word: "搬家", said: "不要再提搬家了，我已經換了地址", at: "" }], [], "小雨").join(""), /換了地址/);
  const { sid } = newChar(); who("a");
  const place = say(sid, "assistant", "約在南港"), reply = say(sid, "user", "好", { mediaType: "quote", mediaData: { quoteMessageId: place.id, quotePreview: "約在南港", quoteRole: "assistant" } });
  deleteChatMessagesByIds(sid, [place.id]);
  assert.equal(loadChatMessages(sid).find(m => m.id === reply.id)!.mediaData!.quotePreview, "已刪除的訊息");
});

test("30 重試沒成功：刪掉的放回原位，錯誤提示排在後面", () => {
  const { sid } = newChar();
  say(sid, "user", "出門了"); const first = say(sid, "assistant", "記得多穿一點"); say(sid, "assistant", "外面冷");
  const removed = deleteChatMessagesFrom(first.id);
  assert.deepEqual(loadChatMessages(sid).map(m => m.content), ["出門了"]);
  say(sid, "system", "⚠️ 重試失敗");
  restoreChatMessages(removed); restoreChatMessages(removed);
  assert.deepEqual(loadChatMessages(sid).map(m => m.content), ["出門了", "記得多穿一點", "外面冷", "⚠️ 重試失敗"]);
});

test("31 清空普通聊天：共讀的討論留著", () => {
  const { sid } = newChar();
  say(sid, "user", "嗨"); say(sid, "user", "這章好看", { origin: "reading_discuss", mediaData: { readingBookTitle: "書" } }); say(sid, "assistant", "嗯");
  clearOnlineChatMessages(sid);
  assert.deepEqual(loadChatMessages(sid).map(m => m.content), ["這章好看"]);
});

test("58 拒絕後換個說法寫在一起，一樣不存", () => {
  for (const text of ["我不是在開玩笑。我不想跟你交往。", "我沒有在開玩笑，我拒絕你的告白。", "我不想跟你交往。"]) assert.ok(isClearRefusal(text), text);
  assert.equal(isClearRefusal("開玩笑的啦，我不想跟你交往才怪"), false);
  const end = (text: string) => ({ title: "雨停", text, comment: "" });
  for (const text of ["他們在一起了。", "他們終於不再猶豫，開始交往了。", "從今以後，他們是男女朋友。", "兩人確定了關係。"]) assert.ok(saysTogether(end(text)), text);
  for (const text of ["兩人各自回家。", "他們不是男女朋友。"]) assert.equal(saysTogether(end(text)), false, text);
});

test("59 訪談後換身份：小雨傘、小嵐這些字不動；以前存的也讀得回來", async () => {
  const { id } = newChar(); who("b");
  const line = () => loadNativeTimeline(id, { userName: "大海" }).find(e => e.sourceApp === "interview_magazine")!.content;
  recordInterviewMagazineProjectionEvent({ issueId: "i1", issueNumber: 1, characterIds: [id], characterNames: ["阿澈"], userName: "小雨", theme: "雨", title: "刊", summary: "小雨說，小雨傘是小雨姐姐送給小嵐的。" } as never);
  assert.match(line(), /阿澈與大海（在訪談用的名字是小雨）完成/); assert.match(line(), /小雨說，小雨傘是小雨姐姐送給小嵐的。/);
});

test("60 還沒寄到的信刪掉：私聊不再帶著整封信", () => {
  const { id, sid } = newChar(); who("a");
  addOwnLetter({ id: "L1", characterId: id, writtenAt: new Date().toISOString(), deliverOn: "2099-01-01", title: "", body: "唯一字串紅豆湯", delivered: false, own: true } as never);
  assert.ok(loadChatMessages(sid).some(m => m.content.includes("紅豆湯")));
  deleteFutureLetter("L1");
  assert.equal(loadFutureLetters().some(l => l.id === "L1"), false); assert.equal(loadChatMessages(sid).some(m => m.content.includes("紅豆湯")), false);
});

test("01 27 65 66 畫面上的：只看身份頁不建範例、群聊記到申請的那位、回顧不接到別人、刪信講明連回信", () => {
  const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.doesNotMatch(read("components/settings/user-identity.tsx"), /李斯特|DEFAULT_IDENTITIES/);
  saveUserIdentities([]); assert.equal(resolveUserIdentity(), null);
  assert.match(read("components/chat/chat-room.tsx"), /characterId: msg\.mediaData\?\.memoryCharacterId \|\| session\.contactId/);
  assert.equal((read("components/ledger/ledger-app.tsx").match(/recap\.month === month && recap\.charId === charId/g) ?? []).length, 2);
  assert.match(read("components/letters/letters-app.tsx"), /回信會一起刪掉/);
});
void put;
