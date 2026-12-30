// 共創生成：討論不改稿、斷線收到的字留著、不完整的摘要不存。只用替身模型。
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as e from "../../lib/cocreate-engine";
import * as db from "../../lib/cocreate-storage";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import * as s from "../../lib/settings-storage";
import { loadMemoryConfig, saveMemoryConfig } from "../../lib/memory-storage";

const body = "章節/01/正文";
const append = (content: string) => "[執行動作:追加(" + JSON.stringify({ path: body, content }) + ")]";
const remove = '[執行動作:刪除({"path":"章節/01"})]';

function rig(raw = "好", native = false) {
    const c = createCharacter({ name: "甲", persona: "慢熟", personality: "慢熟", tags: [], avatar: null } as any);
    saveCharacters([c]);
    s.saveApiConfigs([{ id: "a", name: "a", baseUrl: "https://example.invalid/v1", apiKey: "stub", defaultModel: "m", provider: "openai", enableNativeTools: native } as any]);
    s.saveUserIdentities([{ id: "u", name: "小滿", persona: "" } as any]);
    const config = loadMemoryConfig();
    saveMemoryConfig({ ...config, autoBuildCoreEnabled: false, digestEnabled: false });
    const bindings = s.loadBindingConfig();
    bindings.globalDefaults = { ...bindings.globalDefaults, userIdentityId: "u", apiConfigId: "a", worldBookIds: [] };
    s.saveBindingConfig(bindings);
    const v = db.ensureActiveCoCreateChapter(db.createDefaultCoCreateSession(c.id, "書"));
    v.chapters[0].content = "天色漸暗";
    const msg = (text: string, role: any = "user", name = "小滿") => db.createCoCreateMessage(role, "write", text, name, v.activeChapterId);
    v.messages = [msg("開始")];
    const calls: any[] = [];
    const mock = { reply: (): string => raw };
    globalThis.fetch = async (_url: any, init: any) => {
        calls.push(JSON.parse(String(init.body)));
        return Response.json({ choices: [{ message: { role: "assistant", content: mock.reply() }, finish_reason: "stop" }] });
    };
    return { v, c, msg, calls, mock, sent: () => calls.at(-1).messages.map((m: any) => m.content).join("\n") };
}

test("討論模式模型硬寫動作也不改稿、不排待確認", async () => {
    for (const autoAccept of [true, false]) {
        const r = rig(); r.v.settings.autoAccept = autoAccept;
        r.mock.reply = () => r.calls.length === 1 ? remove + append("加入") : "好了";
        const out = (await e.generateCoCreateReply(r.v, "discuss")).updatedSession!;
        assert.equal(out.chapters.length, 1); assert.equal(out.chapters[0].content, "天色漸暗"); assert.equal(out.pendingMutations.length, 0);
    }
});

test("同一次生成裡重複的追加只寫一次；全部失敗不說已經處理", async () => {
    const r = rig(append("鐘聲"));
    const out = await e.generateCoCreateReply(r.v, "write");
    assert.equal(out.updatedSession!.chapters[0].content, "天色漸暗\n\n鐘聲");
    const off = rig(append("鐘聲")); off.v.settings.disabledToolNames = ["追加"];
    assert.doesNotMatch((await e.generateCoCreateReply(off.v, "write")).content, /已經處理|寫入章節/);
});

async function stream(chunks: string[], broken = false) {
    const r = rig(); r.v.settings.streamingEnabled = true;
    let emitted = "", count = 0; const starts: string[] = [], ends: string[] = [];
    globalThis.fetch = async () => {
        const data = (++count === 1 ? chunks : ["好了"]).map(content => "data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\n").join("");
        return new Response(data + (broken ? 'data: {"error":{"message":"offline"}}\n\n' : "data: [DONE]\n\n"), { headers: { "content-type": "text/event-stream" } });
    };
    const out = await e.generateCoCreateReply(r.v, "write", { onAssistantDelta: (d: string) => { emitted += d; }, onToolCallStart: ({ id }) => { starts.push(id); }, onToolCallResult: ({ id }) => { ends.push(id); } });
    return { out, emitted, starts, ends, count };
}

test("串流：斷線前收到的字留著且不重送；換行不掉；動作不露在稿紙上、半截的會收尾", async () => {
    for (const chunks of [["停筆"], ["開場" + "甲".repeat(22) + "結尾"]]) {
        const r = await stream(chunks, true);
        assert.ok(r.emitted.includes(chunks[0].slice(-2)), r.emitted); assert.equal(r.count, 1);
    }
    const line = "甲".repeat(23);
    assert.equal((await stream(["開頭\n" + line, "乙"])).emitted, "開頭\n" + line + "乙");
    const bracket = await stream([append("章末有[信件]和照片")]);
    assert.doesNotMatch(bracket.emitted, /執行動作|path|和照片/);
    assert.equal(bracket.out.updatedSession!.chapters[0].content, "天色漸暗\n\n章末有[信件]和照片");
    const half = await stream([append("沒有尾巴").slice(0, -3)]);
    assert.ok(half.starts.length > 0); assert.deepEqual(half.starts, half.ends);
});

test("重新隱藏的暗線，不再跟著舊的檢視結果送出去", async () => {
    const r = rig(); const secret = "戒指藏在小島";
    r.v.cast = [{ id: "p", name: "乙", nameEn: "B", desc: "公開", role: "作者", label: "標籤", major: "家", color: "#d4c5a0", secret, secretHidden: true, tags: [] }];
    const native = rig("知道了", true);
    native.v.cast = r.v.cast;
    native.v.messages.push(
        { ...native.msg("", "assistant", "甲"), promptHidden: true, nativeToolCalls: [{ id: "c1", name: "view", args: { path: "角色/乙" } }] },
        { ...native.msg("", "tool", "TOOL"), promptHidden: true, nativeToolResult: { toolCallId: "c1", name: "view", content: "暗線設定：\n" + secret } },
        native.msg("繼續"),
    );
    await e.generateCoCreateReply(native.v, "write");
    assert.ok(!JSON.stringify(native.calls.at(-1)).includes(secret));
});

test("摘要標籤空的、沒收尾就不存；空的記憶不存", async () => {
    for (const raw of ["<archive_note>我笑了</archive_note>", "<chapter_summary>雨停了，接著", "<chapter_summary></chapter_summary><archive_note>像喜劇</archive_note>"]) {
        const r = rig(raw);
        await assert.rejects(e.generateCoCreateChapterAutoArchive(r.v, r.v.chapters[0]), e.CoCreateCutError, raw);
    }
    const r = rig("```text\n\n```"); r.v.messages.push(r.msg("走", "assistant", "甲"));
    await assert.rejects(e.generateCoCreateSessionMemory(r.v));
});

test("總結對話：署名照當時寫的人，空白那則不算", async () => {
    const r = rig("記下了"); r.v.messages = [r.msg("聊聊", "user", "原名"), r.msg("走到碼頭", "assistant", "舊搭檔"), r.msg(" \n ")];
    const out = await e.generateCoCreateSessionMemory(r.v);
    assert.equal(out!.messageCount, 2); assert.ok(r.sent().includes("[原名] 聊聊")); assert.ok(r.sent().includes("[舊搭檔] 走到碼頭"));
});

test("查記憶的時候收回的私聊：不送出去；只送一次", async () => {
    const chat = await import("../../lib/chat-storage");
    const r = rig();
    const sid = `s_${r.c.id}`;
    chat.saveChatSessions([{ id: sid, contactId: r.c.id, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" } as any]);
    chat.pushChatMessage({ sessionId: sid, role: "user", content: "先別說的祕密" });
    await e.generateCoCreateReply(r.v, "write");
    assert.ok(r.sent().includes("先別說的祕密"), "沒收回的照樣帶");
    const message = chat.loadChatMessages(sid)[0], before = r.calls.length;
    const writing = e.generateCoCreateReply(r.v, "write");
    for (let i = 0; i < 6; i++) await Promise.resolve();
    assert.equal(r.calls.length, before);
    chat.retractChatMessage(message.id);
    await writing;
    assert.equal(r.calls.length, before + 1);
    assert.ok(!r.sent().includes("先別說的祕密"));
});
