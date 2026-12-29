// 查手機的補充對話：原文收回、隱藏、刪掉後，一模一樣的句子跟著藏；換句話說的、太短的、別的角色的照舊；存檔不動、不多打 API
import { newChar } from "./helpers/memory-kit";
import Dexie from "dexie";
import test from "node:test";
import assert from "node:assert/strict";
import * as cp from "../../lib/checkphone-engine";
import { savePhoneSnapshot } from "../../lib/checkphone-storage";
import type { CheckPhoneChatPayload } from "../../lib/checkphone-config";
import { createGroupSession, deleteChatMessagesByIds, loadChatSessions, pushChatMessage, retractChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { addMomentComment, addMomentPost, deleteMomentComment, deleteMomentPost, updateMomentPost } from "../../lib/moments-storage";

const table = Object.getPrototypeOf((new Dexie("stub") as unknown as { Table: { prototype: object } }).Table.prototype) as Record<string, unknown>;
table.get = async () => undefined;
table.where = () => ({ equals: () => ({ delete: async () => 0, toArray: async () => [] }) });

const SECRET = "鑰匙放在花盆底下";
const bubble = (id: string, text: string) => ({ id, text, timeLabel: "10:00", direction: "outgoing" as const, authorLabel: "小安" });
const has = (value: unknown, text = SECRET) => JSON.stringify(value).includes(text);

function setup() {
    const { id, sid } = newChar();
    const sent: string[] = [];
    globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
        sent.push(init.body);
        return new Response(JSON.stringify({ choices: [{ message: { content: "#補充會話1\n[名稱]小安\n[訊息1方向]incoming\n[訊息1正文]明天見" }, finish_reason: "stop" }] }), { status: 200 });
    }) as never;
    return {
        id, sid, sent,
        say: (content = SECRET, sessionId = sid) => pushChatMessage({ sessionId, role: "user", content } as never)!,
        post: (content = SECRET, more = {}) => addMomentPost({ authorType: "user", authorId: "user", visibility: [id], content, ...more } as never)!,
        /** 真實內容照現在抄一份，再加上補充的：每一種欄位都放 text */
        make: async (text: string, before = "先說一聲") => {
            const real = structuredClone((await cp.generateCheckPhoneChat(id)).payload!) as CheckPhoneChatPayload;
            sent.length = 0;
            const keep = <T extends { id: string }>(items: T[]) => items.filter(item => item.id.startsWith("real_"));
            return {
                ...real,
                conversations: [...keep(real.conversations), { id: "s1", name: "小安", preview: text, timeLabel: "10:00", tagLabel: "朋友", messages: [bubble("a", before), bubble("b", text)] }],
                groups: [...keep(real.groups), { id: "g1", name: "讀書會", preview: text, timeLabel: "10:00", memberCountLabel: "3", activityLabel: "剛剛", messages: [bubble("c", before), bubble("d", text)] }],
                momentsFeed: [...keep(real.momentsFeed), {
                    id: "m1", authorLabel: "小安", authorAccent: "朋友圈", timeLabel: "10:00", body: `${before}。${text}`, mediaLabel: "有圖", photoDescription: text, likeCountLabel: "1 贊", commentCountLabel: "2 評論",
                    comments: [{ id: "x", authorLabel: "小林", timeLabel: "10:00", text: before }, { id: "y", authorLabel: "小林", timeLabel: "10:00", text }],
                }],
                contacts: [{ id: "k", name: "小安", tagLabel: "朋友", relationLabel: "同事", recentLabel: "昨天", note: text }],
            } as CheckPhoneChatPayload;
        },
        look: (payload: CheckPhoneChatPayload) => {
            const saved = structuredClone(payload), next = cp.recheckCheckPhoneChatPayload(id, payload);
            assert.deepEqual(payload, saved, "存檔不動");
            return next;
        },
    };
}
const extra = (payload: CheckPhoneChatPayload) => ({
    talk: payload.conversations.find(item => item.id === "s1"), group: payload.groups.find(item => item.id === "g1"),
    moment: payload.momentsFeed.find(item => item.id === "m1"), contact: payload.contacts[0],
});
type Rig = ReturnType<typeof setup>;
const sources: Record<string, (r: Rig) => () => unknown> = {
    私聊收回: r => { const m = r.say(); return () => retractChatMessage(m.id); },
    私聊刪掉: r => { const m = r.say(); r.say("今天天氣不錯喔"); return () => deleteChatMessagesByIds(r.sid, [m.id]); },
    群聊收回: r => { const m = r.say(SECRET, createGroupSession("群", [r.id]).id); return () => retractChatMessage(m.id); },
    貼文隱藏: r => { const p = r.post(); return () => updateMomentPost(p.id, { visibility: [] }); },
    貼文刪掉: r => { const p = r.post(); return () => deleteMomentPost(p.id); },
    圖說隱藏: r => { const p = r.post("窗邊", { photoDescription: SECRET }); return () => updateMomentPost(p.id, { visibility: [] }); },
    留言刪掉: r => { const c = addMomentComment({ postId: r.post("窗邊").id, authorType: "user", authorId: "user", content: SECRET } as never); return () => deleteMomentComment(c.id); },
};

for (const [name, source] of Object.entries(sources)) {
    test(`${name}：補充的會話、群聊、動態、留言和列表上那一行都沒有那句，其他的照舊；下次送出也沒有`, async () => {
        const r = setup(), withdraw = source(r), kept = await r.make(SECRET);
        assert.deepEqual(extra(r.look(kept)), extra(kept), "還沒收回：原樣");
        withdraw();
        const next = extra(r.look(kept));
        assert.ok(!has(r.look(kept)));
        assert.deepEqual([next.talk!.preview, next.talk!.messages.map(m => m.text)], ["先說一聲", ["先說一聲"]]);
        assert.deepEqual([next.group!.preview, next.group!.messages.map(m => m.text)], ["先說一聲", ["先說一聲"]]);
        assert.deepEqual([next.moment!.body, next.moment!.photoDescription, next.moment!.comments.map(c => c.text)], ["先說一聲。", undefined, ["先說一聲"]]);
        assert.deepEqual([next.contact.name, next.contact.note], ["小安", ""]);
        // 查完會換成新的那份，兩種送法各放一次舊的
        const put = () => savePhoneSnapshot({ id: `${r.id}:chat`, characterId: r.id, appId: "chat", generatedAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z", summary: "", payload: kept } as never);
        await put(); await cp.generateCheckPhoneChat(r.id, kept);
        await put(); await cp.generateCheckPhoneAppBatch(r.id, ["chat", "notes"]);
        assert.equal(r.sent.length, 2, "各打一次");
        assert.ok(r.sent.every(body => !has(body)));
        assert.deepEqual(r.sent.map(body => has(body, "先說一聲")), [true, true]);
    });
}

test("一則裡只抄了一句：只藏那一句，引號、句尾標點一起；原文好幾句時各句分開比", async () => {
    const r = setup(), said = r.say(`到家了。${SECRET}！記得早點睡覺喔`);
    const kept = await r.make(`小滿說：「${SECRET}」你自己拿。`);
    retractChatMessage(said.id);
    assert.equal(extra(r.look(kept)).talk!.messages[1].text, "小滿說：你自己拿。");
    const whole = await r.make(`到家了。${SECRET}！記得早點睡覺喔`);
    whole.conversations.at(-1)!.messages = [bubble("b", `到家了。${SECRET}！記得早點睡覺喔`)];
    assert.equal(extra(r.look(whole)).talk, undefined, "整則都是抄的就不列");
});

test("換句話說的、夾在別的字裡的、太短的都不藏", async () => {
    for (const [origin, copy] of [[SECRET, "鑰匙我放花盆下面了"], [SECRET, `他們家的${SECRET}那層`], ["晚安", "晚安"], ["明天見", "明天見"], ["好。晚安。", "晚安。"], ["ok good", "ok good"]]) {
        const r = setup(), said = r.say(origin), kept = await r.make(copy);
        retractChatMessage(said.id);
        assert.deepEqual(extra(r.look(kept)), extra(kept), copy);
    }
});

test("沒收回的原文也有同一句就照留；別的角色的手機不受影響", async () => {
    const text = "今晚的星星特別亮喔", first = setup(), before = loadChatSessions(), r = setup();
    // 兩位的會話都在，收回的只有第二位那邊
    saveChatSessions([...before, ...loadChatSessions()]);
    const said = r.say(text), kept = await r.make(text), theirs = { ...kept, conversations: kept.conversations.filter(item => item.id === "s1") };
    retractChatMessage(said.id);
    assert.ok(!has(r.look(kept), text));
    assert.deepEqual(extra(first.look(theirs)), extra(theirs));
    r.say(text);
    assert.deepEqual(extra(r.look(kept)), extra(kept));
});

test("英文句子和有特殊符號的也認得", async () => {
    for (const origin of ["Meet me at the pier. Bring $5 (cash)?", "密碼是 a+b*c [三次] 才會開"]) {
        const r = setup(), said = r.say(origin), kept = await r.make(origin);
        retractChatMessage(said.id);
        assert.ok(!has(r.look(kept), origin.slice(0, 8)), origin);
    }
});

test("沒有收回過的就原樣；聊得很多也很快", async () => {
    const r = setup();
    for (let i = 0; i < 3000; i += 1) r.say(`第 ${i} 則：今天也去散步了一圈`);
    const kept = await r.make(SECRET), said = r.say();
    retractChatMessage(said.id);
    r.look(kept);
    const from = performance.now();
    for (let i = 0; i < 20; i += 1) cp.recheckCheckPhoneChatPayload(r.id, kept);
    assert.ok((performance.now() - from) / 20 < 50, "一次不到 50 毫秒");
});
