// 共創：等記憶的時候收回的私聊不送出去。只用替身模型。
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as e from "../../lib/cocreate-engine";
import * as db from "../../lib/cocreate-storage";
import * as chat from "../../lib/chat-storage";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import * as s from "../../lib/settings-storage";

const secret = "藍色圍巾放在抽屜裡";
const kept = "明天一起吃早餐";

for (const native of [false, true]) test(`等記憶的時候收回的私聊不送出去，沒收回的照送（${native ? "原生動作" : "文字動作"}）`, async () => {
    const c = createCharacter({ name: "甲", persona: "慢熟", personality: "慢熟", tags: [], avatar: null } as any);
    saveCharacters([c]);
    s.saveApiConfigs([{ id: "a", name: "a", baseUrl: "https://example.invalid/v1", apiKey: "stub", defaultModel: "m", provider: "openai", enableNativeTools: native } as any]);
    s.saveUserIdentities([{ id: "u", name: "小滿", persona: "" } as any]);
    // 她收回的那句如果剛好是關鍵字，世界書也不該再被它叫出來
    s.saveWorldBooks([{ id: "w", name: "設定", entries: [{ uid: "1", key: "藍色圍巾", content: "黃茶杯在窗邊", constant: false, position: 1, depth: 4, probability: 100, useProbability: true, role: 0, insertion_order: 100, keysecondary: "", comment: "", use_regex: false, disable: false, preventRecursion: false }] }] as any);
    const bindings = s.loadBindingConfig();
    bindings.globalDefaults = { ...bindings.globalDefaults, userIdentityId: "u", apiConfigId: "a", worldBookIds: ["w"] };
    s.saveBindingConfig(bindings);
    const sessionId = chat.createOrGetSession(c.id).id;
    chat.pushChatMessage({ sessionId, role: "user", content: kept } as any);

    const v = db.ensureActiveCoCreateChapter(db.createDefaultCoCreateSession(c.id, "書"));
    v.settings.streamingEnabled = false;
    v.messages = [db.createCoCreateMessage("user", "write", "開始", "小滿", v.activeChapterId)];
    const sent: string[] = [];
    globalThis.fetch = async (_url: any, init: any) => {
        sent.push(JSON.stringify(JSON.parse(String(init.body)).messages));
        return Response.json({ choices: [{ message: { role: "assistant", content: "好" }, finish_reason: "stop" }] });
    };

    const message = chat.pushChatMessage({ sessionId, role: "user", content: secret } as any) as { id: string };
    await e.generateCoCreateReply(v, "write");
    assert.ok(sent[0].includes(secret) && sent[0].includes("黃茶杯"), "沒收回時照送");

    // 近況讀完、還沒送出的那一刻收回
    const run = e.generateCoCreateReply(v, "write");
    for (let i = 0; i < 6; i += 1) await new Promise<void>((done) => queueMicrotask(done));
    assert.equal(sent.length, 1, "收回時還沒送出");
    chat.retractChatMessage(message.id);
    await run;
    assert.equal(sent.length, 2, "只送一次");
    assert.ok(!sent[1].includes(secret), "收回的不送");
    assert.ok(!sent[1].includes("黃茶杯"), "也不拿它叫出世界書");
    assert.ok(sent[1].includes(kept), "沒收回的照送");
});
