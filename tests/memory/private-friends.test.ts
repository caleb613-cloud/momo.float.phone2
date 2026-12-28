// 名片與加好友：不洩漏收回和內心的內容、不認錯人、不重複寫入
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import * as chat from "../../lib/chat-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { addFriendRequest, loadFriendRequests } from "../../lib/friend-request-storage";
import { handleAcceptFriendRequest, parseAddFriendResponse, triggerDeleteFriendReaction } from "../../lib/friend-request-engine";
import { addFriend } from "../../lib/add-friend";
import { buildChatContextExcerpt, resolveContactCard } from "../../lib/contact-card";
import { addCharacterWorldRelation, createCharacterWorldGroup, getCharacterWorldGroupId, moveCharacterToWorld } from "../../lib/character-world-storage";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { parseLetterInReply } from "../../lib/letter-tag";
import { greetingFor } from "../../components/chat/chat-contacts-list";

(globalThis as { React?: unknown }).React = React;
const SECRET = "私人片段";
const say = (sessionId: string, role: "user" | "assistant", content: string) => chat.pushChatMessage({ sessionId, role, content });
const texts = (sid: string) => chat.loadChatMessages(sid).map(m => m.content);

test("P160、P162 名片摘錄不含收回的訊息和內心，其他對話照樣帶", () => {
    const { sid } = newChar();
    chat.retractChatMessage(say(sid, "user", SECRET).id);
    say(sid, "user", "妳認識會修船的人嗎");
    const card = say(sid, "assistant", `[內心]${SECRET}[/內心]我同事會`);
    assert.equal(buildChatContextExcerpt(sid, card.id, "阿青"), "使用者：妳認識會修船的人嗎\n阿青：我同事會");
});

test("P161 名片不在了就不給摘錄；畫面上拆出來的氣泡編號仍找得到原訊息", () => {
    const { sid } = newChar();
    const card = say(sid, "assistant", "推薦你認識小北");
    assert.equal(buildChatContextExcerpt(sid, `${card.id}__display_1`, "阿青"), "阿青：推薦你認識小北");
    chat.deleteChatMessage(card.id);
    say(sid, "user", SECRET);
    assert.equal(buildChatContextExcerpt(sid, card.id, "阿青"), "");
});

test("P163、P164 只在內心或信裡提到的不算申請，外面寫的才算", () => {
    const act = (text: string) => parseAddFriendResponse(text);
    assert.equal(act("[內心]想傳[新增好友]再談談[/新增好友][/內心]放棄").action, "abandon");
    assert.equal(act("[寄信]標題：重逢\n幾天後寄到：5\n[新增好友]相見[/新增好友][/寄信]放棄").action, "abandon");
    assert.deepEqual(act("[內心]好緊張[/內心]\n[新增好友]再聊聊？[/新增好友]"), { action: "add", message: "再聊聊？" });
    assert.deepEqual(act("[內心]好緊張\n[新增好友]再聊聊？"), { action: "add", message: "再聊聊？" });
    assert.deepEqual(act("[新增好友][內心]好緊張[/內心]再聊聊？"), { action: "add", message: "再聊聊？" });
});

test("P165 同一份申請按兩次接受，只記一次通過", async () => {
    const { id, sid } = newChar();
    chat.removeChatContact(id); addFriendRequest(id, "你好", 1);
    const [a, b] = await Promise.all([1, 2].map(() => handleAcceptFriendRequest(id, "你好")));
    assert.equal(a.id, b.id);
    assert.equal(texts(sid).filter(t => t.includes("通過了")).length, 1);
    assert.equal(chat.loadChatContacts().filter(c => c.characterId === id).length, 1);
});

test("P166 角色已刪、或申請已經沒了：不寫入", async () => {
    const { id, sid } = newChar();
    chat.removeChatContact(id);
    await assert.rejects(handleAcceptFriendRequest(id, "你好"));
    addFriendRequest(id, "你好", 1); saveCharacters([]);
    await assert.rejects(handleAcceptFriendRequest(id, "你好"));
    assert.equal(chat.loadChatContacts().some(c => c.characterId === id), false);
    assert.equal(texts(sid).length, 0);
});

test("P167 連按兩次加好友只送一次問候；刪掉再加回來照樣記錄", () => {
    const { id, sid } = newChar();
    chat.removeChatContact(id);
    assert.equal(addFriend(id, { greeting: "嗨" }).alreadyFriend, false);
    assert.equal(addFriend(id, { greeting: "嗨" }).alreadyFriend, true);
    assert.equal(texts(sid).filter(t => t === "嗨").length, 1);
    chat.removeChatContact(id);
    assert.deepEqual({ ...addFriend(id, { greeting: "又見面了" }), session: 0 }, { session: 0, readded: true, alreadyFriend: false });
    assert.equal(texts(sid).at(-1), "又見面了");
});

test("P168 等他想的時候已經加回來：不再留下申請；沒加回來照樣收到", async () => {
    for (const back of [true, false]) {
        const { id, sid } = newChar();
        chat.removeChatContact(id);
        setModel(() => { if (back) addFriend(id); return "[新增好友]重新開始[/新增好友]"; });
        await triggerDeleteFriendReaction(id);
        assert.equal(texts(sid).some(t => t.includes("重新開始")), !back);
        assert.equal(loadFriendRequests().some(r => r.characterId === id), !back);
    }
});

test("P170 同世界同名：不跟著列表順序換人，和推薦人有關係的優先", () => {
    const { id } = newChar();
    const me = loadCharacters()[0];
    const a = { ...me, id: "a", name: "小白", createdAt: "2026-01-02" }, b = { ...a, id: "b", createdAt: "2026-01-01" };
    const target = () => resolveContactCard(id, "小白").character?.id;
    for (const list of [[me, a, b], [me, b, a]]) { saveCharacters(list); assert.equal(target(), "b"); }
    addCharacterWorldRelation(getCharacterWorldGroupId(id)!, "a", id, "同事");
    for (const list of [[me, a, b], [me, b, a]]) { saveCharacters(list); assert.equal(target(), "a"); }
    // 只有一位時照舊；沒有就是還沒建檔
    saveCharacters([me, b]); assert.equal(target(), "b");
    saveCharacters([me]); assert.equal(target(), undefined);
});

test("P171、P172 問候用他私聊綁的身份，每個人各留各的", () => {
    const { id } = newChar();
    saveUserIdentities([{ id: "me", name: "公開名" }, { id: "alias", name: "私聊身份" }] as never);
    saveBindingConfig({ ...loadBindingConfig(), globalDefaults: { userIdentityId: "me" }, characterBindings: [{ characterId: id, defaults: { userIdentityId: "alias" }, appOverrides: {} }] });
    assert.equal(greetingFor({}, id, "公開名"), "我是私聊身份");
    assert.equal(greetingFor({ [id]: SECRET }, "other", "公開名"), "我是公開名");
    assert.equal(greetingFor({ [id]: SECRET }, id), SECRET);
    assert.equal(greetingFor({ [id]: "" }, id), "", "清空就是不寫，不會自己填回去");
});

test("P169 目的世界已經不在：留在原本的世界；目的存在照樣搬", () => {
    const { id } = newChar();
    const from = createCharacterWorldGroup("原本"), to = createCharacterWorldGroup("新的");
    moveCharacterToWorld(id, from.id);
    moveCharacterToWorld(id, "deleted");
    assert.equal(getCharacterWorldGroupId(id), from.id);
    moveCharacterToWorld(id, to.id);
    assert.equal(getCharacterWorldGroupId(id), to.id);
});

test("P173、P174、P175 信的天數：負數當最快到，全形和千分位照數字讀，原本的寫法不變", () => {
    const days = (value: string) => parseLetterInReply(`標題：月光\n幾天後寄到：${value}\n晚安`)?.days;
    assert.equal(days("很快"), undefined);
    for (const soonest of ["-3", "－3"]) assert.equal(days(soonest), 1, soonest);
    for (const [value, want] of [["１２", 12], ["1,000", 365], ["１，０００", 365], ["5", 5], ["約 3 天後", 3], ["3-5 天", 3], ["0", 1], ["900", 365]] as const) assert.equal(days(value), want, value);
});
