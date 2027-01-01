// 重試時說哪裡不對：原因和被退回的那段只附在這一次的提示詞最後；沒寫就跟以前一模一樣。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildRewriteNote, rejectedReply, rewritePicks, togglePick } from "../../lib/rewrite-note";
import { describeChatDelete, describeLastRetry } from "../../lib/chat-delete-confirm";

const note = (over = {}) => buildRewriteNote({ reason: "太兇", rejected: "妳又忘了。\n下次別這樣。", user: "小晴", kind: "chat", ...over });

test("沒寫原因就是空的；寫了帶原因和被退回的那段，各種地方的說法不同", () => {
    assert.equal(note({ reason: "  \n " }), "");
    const text = note();
    for (const part of ["「太兇」", "妳又忘了。\n下次別這樣。", "禁止換湯不換藥", "禁止提到重寫、重試、退回", "你這一次的回覆"]) assert.ok(text.includes(part), part);
    assert.ok(note({ kind: "group" }).includes("成員這一輪")); assert.ok(note({ kind: "prose" }).includes("這一段")); assert.doesNotMatch(text, /例如|比如/);
    assert.ok(!note({ rejected: "" }).includes("退回的內容>")); assert.ok(note({ rejected: "話".repeat(3000) }).includes("（後面略）"));
    assert.ok(note({ reason: "長".repeat(900) }).split("長").length < 210);
    if (process.env.SHOW) for (const kind of ["chat", "group", "prose"]) process.stdout.write(`${note({ kind })}\n\n`);
});

test("被退回的那一輪：到她下一次說話為止；收回的、工具紀錄不算，語音條帶字，群聊寫是誰", () => {
    const removed = [{ role: "assistant", content: "嗯。", senderName: "周遠" }, { role: "assistant", content: "收回的", isRetracted: true }, { role: "assistant", content: "", mediaType: "audio", mediaData: { label: "晚安" }, senderName: "阿澈" }, { role: "assistant", content: "x", mediaType: "tool_call" }, { role: "user", content: "好" }, { role: "assistant", content: "後面的" }];
    assert.equal(rejectedReply(removed), "嗯。\n[語音條:晚安]"); assert.equal(rejectedReply(removed, true), "[周遠]: 嗯。\n[阿澈]: [語音條:晚安]");
});

test("快選：三個到處一樣；點了接上去，再點拿掉；太長太短只留一個；自己寫的字留著", () => {
    assert.deepEqual(rewritePicks(), ["太長", "太短", "不像他"]); assert.deepEqual(rewritePicks("性別：女\n怕吵"), ["太長", "太短", "不像她"]); assert.equal(rewritePicks("喜歡女主角的歌")[2], "不像他");
    assert.equal(togglePick("", "太長"), "太長"); assert.equal(togglePick("太長", "不像他"), "太長、不像他"); assert.equal(togglePick("太長、不像他", "太長"), "不像他");
    assert.equal(togglePick("太長、不像他", "太短"), "太短、不像他"); assert.equal(togglePick("太短", "太長"), "太長");
    assert.equal(togglePick("他不會這樣說", "太短"), "他不會這樣說、太短"); assert.equal(togglePick("他不會這樣說、太短", "太短"), "他不會這樣說");
});

test("太短：長文寫完整寫細，聊天多說一點，都禁止灌水；沒選不帶", () => {
    assert.match(note({ reason: "太短", kind: "prose" }), /寫完整、寫細[^\n]*禁止灌水/); assert.match(note({ reason: "不像他、太短" }), /多說一點[^\n]*禁止灌水/);
    assert.doesNotMatch(note({ reason: "太長" }), /灌水/);
});

test("視窗：只重寫最後那次用平常的樣子，會少掉後面的照舊警告", () => {
    assert.equal(describeLastRetry().safe, true); assert.equal(describeChatDelete("retry", 3).safe, undefined);
});

test("原因不存：程式裡只放記憶體，沒有寫進訊息、儲存或備份", () => {
    for (const file of ["components/chat/chat-room.tsx", "components/story/story-app-base.tsx"]) {
        const text = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
        assert.ok(text.includes("rewriteDraftsRef = useRef(new Map"));
        assert.doesNotMatch(text, /(?:kvSet|localStorage\.setItem|pushChatMessage|pushStoryMessage|appendChatOfflineTurn)\([^;]*(?:rewriteReason|rewriteNote|rewriteDrafts)/);
    }
});

test("真的組出來的提示詞：有原因時在最後面一份，沒原因時一份都沒有", async () => {
    const { saveApiConfigs, saveBindingConfig, loadBindingConfig } = await import("../../lib/settings-storage");
    const { createCharacter, saveCharacters } = await import("../../lib/character-storage");
    const { createOrGetSession, loadChatMessages, pushChatMessage } = await import("../../lib/chat-storage");
    const { generateChatCompletion, generateOfflineChatCompletion } = await import("../../lib/chat-engine");
    const char = createCharacter({ name: "周遠", persona: "寡言" } as never); saveCharacters([char]);
    saveApiConfigs([{ id: "p", name: "p", provider: "Custom", apiKey: "x", baseUrl: "https://fake.local/v1", defaultModel: "m" }] as never);
    const binding = loadBindingConfig(); saveBindingConfig({ ...binding, globalDefaults: { ...binding.globalDefaults, apiConfigId: "p" } });
    const session = createOrGetSession(char.id); pushChatMessage({ sessionId: session.id, role: "user", content: "在嗎" });
    const bodies: string[][] = [], before = globalThis.fetch;
    globalThis.fetch = (async (_: string, init: any) => { bodies.push(JSON.parse(init.body).messages.map((m: any) => typeof m.content === "string" ? m.content : JSON.stringify(m.content))); return Response.json({ choices: [{ message: { content: "<content>在。</content><summary>他在。</summary>" }, finish_reason: "stop" }] }); }) as never;
    try {
        for (const rewriteNote of [undefined, note()]) {
            bodies.length = 0;
            await generateChatCompletion(session, loadChatMessages(session.id), { appTags: ["chat", "text"], rewriteNote });
            await generateOfflineChatCompletion(session, loadChatMessages(session.id), { rewriteNote });
            assert.equal(bodies.length, 2, "一次一個請求");
            for (const messages of bodies) {
                const at = messages.map((text, i) => text.includes("### 這次要重寫") ? i : -1).filter(i => i >= 0);
                assert.equal(at.length, rewriteNote ? 1 : 0); if (rewriteNote) assert.ok(at[0] >= messages.length - 2, `${at[0]}/${messages.length}`);
            }
        }
    } finally { globalThis.fetch = before; }
});
