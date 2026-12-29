// 要出門、要去忙：說過一次就好，之後不再每輪報一次
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { buildCareLines, saidLeaving, SAID_ONCE_RULE } from "../../lib/chat-alive";
import type { ChatMessage } from "../../lib/chat-storage";
import { CHAT_TURN_LINES } from "../../lib/writing-habits";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 29, 23, minute)).toISOString();
const say = (content: string, minute = 0, over: object = {}) => ({ id: content, role: "assistant", content, createdAt: at(minute), ...over }) as unknown as ChatMessage;
const said = (text: string) => saidLeaving([say(text)]).length === 1;

test("第一次說完，下一輪就提醒；換了動作的說法也認得", () => {
    for (const text of ["不跟妳廢話，我要騎車了", "我要發動了", "不說我真騎走了", "懶得理妳，我真的要騎車了", "我真的要騎車了，到片場再跟妳吵", "先去忙了", "我出門了。", "該走啦", "我先去洗澡了～"]) assert.ok(said(text), text);
    assert.match(buildCareLines("小晴", null, [say("我要發動了"), say("好", 1, { role: "user" })]).join("\n"), /你已經說過要走或要去忙了，這次禁止再報一次；小晴問起才答。/);
});

test("說對方的、問句、否定、講完的事、內心都不算；沒說過就不提醒", () => {
    for (const text of ["妳要出門了", "妳先去忙", "我要走了嗎？", "我不走了", "他走了", "我忙完了", "我昨天走了三公里", "我還沒出門", "我要吃飯", "今天片場很冷", "[內心]我要騎車了[/內心]還在看妳的照片"]) assert.ok(!said(text), text);
    assert.doesNotMatch(buildCareLines("小晴", null, [say("今天片場很冷")]).join("\n"), /已經說過要走/);
});

test("隔了兩小時以上是另一次聊天，可以再說；她說的不算他說的", () => {
    assert.equal(saidLeaving([say("我要出門了", 0), say("到了", 150)]).length, 0);
    assert.equal(saidLeaving([say("我要出門了", 0, { role: "user" })]).length, 0);
});

test("群聊寫出是誰，沒說過的人不算在內", () => {
    const text = buildCareLines("小晴", null, [say("我要出門了", 0, { senderName: "林澄" }), say("路上小心", 1, { senderName: "阿澈" })], m => m.senderName).join("\n");
    assert.match(text, /林澄已經說過要走或要去忙了/); assert.doesNotMatch(text, /阿澈已經說過|你已經說過/);
});

test("規則每輪都帶，寫的是只報一次，不限制說什麼", () => {
    assert.ok(buildCareLines("小晴", null, []).includes(SAID_ONCE_RULE));
    assert.match(CHAT_TURN_LINES.at(-1)!, /說過一次對方就知道了[\s\S]*禁止每輪再報/);
});
