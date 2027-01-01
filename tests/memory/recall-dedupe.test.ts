// 想起的記憶寫進提示詞前去重：同一條、同內容只寫一次；事件盒和盒裡的記憶一起被想起時寫成同一項（成員縮排在盒底下）。
// 只改寫法，不改想起了哪些。結果摘要見 docs/prompt-audit.md。
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { formatLongTermMemories, groupRecalledMemories } from "../../lib/memory-injector";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptPayload } from "../../lib/group-chat-engine";
import { previewMomentsCommentPrompt } from "../../lib/moments-engine";
import { addMomentPost } from "../../lib/moments-storage";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";
import { NOW, mem } from "./helpers/factory";
import "./helpers/fake-idb";
import { XIA, herHistory, installFakeNetwork, setupHer, textOf, type Captured } from "./helpers/her-setup";

const count = (hay: string, needle: string) => hay.split(needle).length - 1;
const fmt = (list: Parameters<typeof formatLongTermMemories>[0]) => formatLongTermMemories(list, { now: NOW, timeZone: null });

test("同一條、內容一樣的只寫一次", () => {
    const a = mem({ content: "小美喜歡豚骨拉麵", category: "preference" });
    const b = mem({ content: " 小美喜歡豚骨拉麵 ", category: "daily" });
    const text = fmt([a, a, b]);
    assert.equal(text.split("\n").length, 1);
    assert.equal(count(text, "小美喜歡豚骨拉麵"), 1);
});

test("盒的經過是讀過這兩條寫成的：只印經過，不再印「當時記下」", () => {
    const a = mem({ ageDays: 4, content: "小美被主管罵，哭了一晚。", category: "emotion" });
    const b = mem({ ageDays: 3, content: "隔天主管道歉了。", category: "emotion" });
    const box = mem({ ageDays: 3, content: "小美被主管罵到哭，隔天主管道歉。", meta: { origin: "box", title: "被罵那週", memberIds: [a.id, b.id], integratedCount: 1 } });
    const other = mem({ ageDays: 1, content: "喜歡綠茶", category: "preference" });
    const lines = fmt([box, a, other, b]).split("\n");
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^- \[事件：被罵那週\] 3 天前（\d+\/\d+） 小美被主管罵到哭/);
    assert.match(lines[1], /^- \[喜好\] .*喜歡綠茶$/);
});

test("經過沒寫到的約定、過敏、不要提的，那條照留；寫到了才省；寫完經過才進盒或改過的也照留", () => {
    const show = (content: string, story: string, extra: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) => {
        const a = mem({ ageDays: 4, content, ...extra });
        const box = mem({ ageDays: 3, content: story, meta: { origin: "box", title: "聚餐", memberIds: [a.id], integratedCount: 1, ...meta } });
        return fmt([box, a]);
    };
    const STORY = "小美和我去吃了火鍋，聊得很開心。";
    for (const keep of ["吃火鍋時小美說她對花生過敏。", "吃火鍋時我們約好下週六去看海。", "吃火鍋時小美說不要再提她前公司。"]) assert.match(show(keep, STORY), /當時記下/, keep);
    assert.match(show("下週六去看海。", STORY, { category: "promise" }), /當時記下/);
    assert.doesNotMatch(show("吃火鍋時小美笑得很開心。", STORY), /當時記下/);
    assert.doesNotMatch(show("我們約好下週六去看海。", `${STORY}後來我們約好下週六去看海，還訂了票。`, { category: "promise" }), /當時記下/);
    assert.match(show("吃火鍋時小美笑得很開心。", STORY, {}, { integratedIds: [] }), /當時記下/);
});

test("盒的經過一字不差寫到的那條才省掉；排在盒前面的成員也收到盒底下；只用 boxId 標的成員也算", () => {
    const covered = mem({ content: "隔天主管道歉了。" });
    const early = mem({ content: "主管說她報表做錯。", meta: { boxId: "bx" } });
    const box = mem({ id: "bx", content: "小美被罵，隔天主管道歉了。", meta: { origin: "box", title: "被罵", memberIds: [covered.id], integratedCount: 1 } });
    const groups = groupRecalledMemories([early, box, covered]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].entry.id, "bx");
    assert.deepEqual(groups[0].details.map(e => e.id), [early.id]);
});

test("盒沒被想起的成員照一般一行；沒有盒時跟以前一模一樣", () => {
    const a = mem({ content: "盒裡一條", meta: { boxId: "nope" } });
    const b = mem({ content: "喜歡綠茶", category: "preference" });
    assert.deepEqual(groupRecalledMemories([a, b]).map(g => [g.entry.id, g.details.length]), [[a.id, 0], [b.id, 0]]);
    assert.equal(fmt([a, b]).split("\n").filter(l => l.startsWith("- ")).length, 2);
});

// ── 她的假資料：私聊、群聊、朋友圈 ──

let env: Awaited<ReturnType<typeof setupHer>>;
before(async () => {
    const sink: Captured[] = [];
    installFakeNetwork(sink);
    env = await setupHer(Date.now());
});
const all = (msgs: LLMMessage[]) => msgs.map(textOf).join("\n");

function assertBoxOnce(text: string, where: string) {
    assert.equal(count(text, "[事件：被主管罵的那一週]"), 1, `${where}：事件盒一項`);
    // 經過已經寫到：盒裡兩條不再各印一次
    assert.doesNotMatch(text, /當時記下：\[心情\] .*小美工作上被主管罵/, where);
    assert.ok(!/^- \[心情\] .*小美工作上被主管罵/m.test(text), `${where}：成員不再各自成一項`);
}

test("私聊：被主管罵那件事寫成一項，盒裡的原始記錄不再重印", async (t) => {
    const now = Date.now();
    const msgs = (await buildChatPromptMessages(env.priv as never, herHistory(env.priv.id, now) as never, { appTags: ["chat", "text"] })).llmMessages;
    const text = all(msgs);
    assertBoxOnce(text, "私聊");
    t.diagnostic(text.match(/<memoryLongTerm>[\s\S]*?<\/memoryLongTerm>/)?.[0] ?? "");
});

test("群聊：成員區塊裡同樣只寫一項", async () => {
    const history = herHistory(env.group.id, Date.now()).slice(-40);
    assertBoxOnce(all((await previewGroupPromptPayload(env.group as never, history as never)).messages), "群聊");
});

test("朋友圈留言：看到她提主管的朋友圈，想起那件事也只寫一項", async () => {
    const post = addMomentPost({ authorType: "user", authorId: "user", content: "主管今天又在念了，想起上次被罵哭", visibility: [XIA] } as never)!;
    const text = all((await previewMomentsCommentPrompt(XIA, post.id))!.messages);
    assertBoxOnce(text, "朋友圈");
    const memLines = text.split("\n").filter(l => /^\s*- (當時記下：)?\[/.test(l));
    assert.equal(new Set(memLines.map(l => l.replace(/^\s*- (當時記下：)?/, ""))).size, memLines.length, "沒有重複的行");
});
