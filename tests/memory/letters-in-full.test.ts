// 慢信：私聊和私聊線下，還沒聊過的最新一封、正在聊的信整封帶著；別的 App 整理過的照舊只留開頭（2027-01-01）
import test from "node:test";
import assert from "node:assert/strict";
import { heavyChat, textOf } from "./helpers/heavy-chat";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { loadChatMessages } from "../../lib/chat-storage";
import { talksOfLetters } from "../../lib/letter-notices";

const WATCH = "我把它放在抽屜裡，每次打開都會看一下。".repeat(8), STAR = "後來我一直在想要怎麼跟你說這件事。".repeat(8);
const say = (list: any[], content: string) => [...list, { ...list[0], id: `say${list.length}`, role: "user", content, createdAt: new Date(Date.now()).toISOString() }];

test("整理過的慢信：最新一封還沒聊過就整封帶，提到信就補最近兩封，別的 App 照舊只留開頭", async () => {
    const h = await heavyChat(260);
    const quiet = textOf(await h.offline(h.going));
    assert.ok(quiet.includes(STAR), "最新一封還沒聊過");
    assert.ok(!quiet.includes(WATCH) && quiet.includes("後面整理進記憶了"));
    const asked = textOf(await h.offline(say(h.going, "你還記得我那封信寫了什麼嗎")));
    assert.ok(asked.includes(STAR) && asked.includes(WATCH));
    assert.equal(asked.split(WATCH).length - 1, 1);
    for (const app of ["diary", "story", "moments", "calendar"]) {
        const text = h.recent(app).recentBlocks.map(block => block.content).join("\n");
        assert.ok(!text.includes(STAR) && !text.includes(WATCH), app);
    }
});

test("線上私聊：超過近期範圍的信平常不帶，提到信才補回來，順序照時間", async () => {
    const h = await heavyChat(260);
    const { saveMemoryConfig, loadMemoryConfig } = await import("../../lib/memory-storage");
    saveMemoryConfig({ ...loadMemoryConfig(), summarizedRawTail: 10 });
    const online = async (words: string) => textOf((await buildChatPromptMessages(h.solo as any, say(loadChatMessages(h.sid) as any, words) as any, { appTags: ["chat", "text"], now: Date.now(), noLiveLocation: true, preview: true } as any)).llmMessages as any);
    const plain = await online("晚餐吃什麼"), asked = await online("你收到我的慢信了嗎");
    assert.ok(plain.includes(STAR) && !plain.includes(WATCH));
    assert.ok(asked.includes(WATCH) && asked.indexOf(WATCH) < asked.indexOf(STAR));
});

test("什麼算在聊信：慢信、時光信、回信、信裡寫的；微信、相信、銀行寄的不算", () => {
    for (const text of ["你的慢信我看了", "時光信到了嗎", "我等你回信", "你信裡寫的那句", "那封我收好了"]) assert.ok(talksOfLetters(text), text);
    for (const text of ["加我微信", "我相信你", "銀行寄來的信好煩", "今天好冷"]) assert.ok(!talksOfLetters(text), text);
});
