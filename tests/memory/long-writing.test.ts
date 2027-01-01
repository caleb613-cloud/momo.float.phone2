// 線下寫多長都可以、醒來那段不湊對白、信照使用者說的長短；線下寫到長度上限要說沒寫完，不多送。
import test from "node:test";
import assert from "node:assert/strict";
import { adaptGroupOfflineFormatRules, adaptOfflineFormatRules, appendOfflineOptin, buildOfflineTurnReminder, findOfflineOptin, needsOfflineOptin, OFFLINE_CONTENT_RULE, OFFLINE_LENGTH_MARKER, offlineOptinBlock, PREVIOUS_OFFLINE_OPTIN_LENGTH, removeOfflineOptin, LEGACY_GROUP_OFFLINE_CONTENT_RULE } from "../../lib/chat-offline-bridge";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { dreamStoryWritingRules } from "../../lib/dream-story";
import { dreamWakeRules } from "../../lib/dream-wake";
import { letterLengthRule } from "../../lib/future-letters";
import { closeCutOffline } from "../../lib/chat-engine";
import { fakeModel, setupLongStory } from "./helpers/long-story";

const factory = (id: string) => createBuiltinPreset().prompts.find(p => p.identifier === id)!.content;
const OLD = /1000 字左右為準|稍微超過一些|每輪約 4–7 句/;

test("線下：1000 字是起點不是上限，每一處說法一致", () => {
  const texts = [
    adaptOfflineFormatRules("chat_offline_format", factory("chat_offline_format"), undefined, false),
    adaptGroupOfflineFormatRules("group_chat_offline_format", factory("group_chat_offline_format")),
    buildOfflineTurnReminder({ charName: "阿澈", userName: "小晴", novel: true }),
  ];
  for (const text of texts) {
    assert.ok(text.includes(OFFLINE_LENGTH_MARKER));
    assert.match(text, /不用提早收尾/);
    assert.match(text, /每一千字約 4–7 句/);
    assert.doesNotMatch(text, OLD);
  }
  assert.match(texts[0], /不重複前文、不硬湊字數/);
  assert.match(texts[0], /禁止為了拉長替\{\{user\}\}說話、行動或決定/);
  const raw = factory("chat_offline_format");
  assert.equal(adaptOfflineFormatRules("chat_offline_format", raw, undefined, true), raw, "本體不變");
});

test("以前按過「加進去」的：送出時換成新篇幅、存檔不動、還能復原；自己改過的字數不動", () => {
  for (const [id, line] of [["chat_offline_format", OFFLINE_CONTENT_RULE], ["group_chat_offline_format", LEGACY_GROUP_OFFLINE_CONTENT_RULE]] as const) {
    const custom = factory(id).replace(line, "- <content> 我自己寫的。");
    const lengthLine = offlineOptinBlock(id).split("\n")[1];
    const old = appendOfflineOptin(id, custom).replace(lengthLine, () => PREVIOUS_OFFLINE_OPTIN_LENGTH);
    const adapt = (text: string) => id === "chat_offline_format" ? adaptOfflineFormatRules(id, text, undefined, false) : adaptGroupOfflineFormatRules(id, text);
    assert.ok(adapt(old).includes(OFFLINE_LENGTH_MARKER));
    assert.doesNotMatch(adapt(old), OLD);
    assert.ok(findOfflineOptin(id, old));
    assert.equal(needsOfflineOptin(id, old), false);
    assert.equal(removeOfflineOptin(id, old), custom);
    const mine = adapt(old.replace(PREVIOUS_OFFLINE_OPTIN_LENGTH, "- **篇幅**：每輪 600 字。"));
    assert.ok(mine.includes("每輪 600 字") && !mine.includes(OFFLINE_LENGTH_MARKER));
  }
  const own = buildOfflineTurnReminder({ charName: "阿澈", userName: "小晴", novel: true, factoryLength: false });
  assert.match(own, /篇幅照上面的規定/);
  assert.doesNotMatch(own, /1000|4–7/);
});

test("寫一場夢照原本的字數與對白；醒來那段不套對白句數", () => {
  const dream = dreamStoryWritingRules("inner", { char: "阿澈", user: "小晴" }).join("\n");
  assert.match(dream, /每輪以 1000 字左右為準/);
  assert.doesNotMatch(dream, /4–7 句/, "對白幾句寫在最後一則（dream-opening.test.ts）");
  assert.doesNotMatch(dream, /每一千字/);
  assert.doesNotMatch(dreamStoryWritingRules("inner", { char: "阿澈", user: "小晴" }, false, true).join("\n"), /4–7|1000 字/, "醒來那段不送對白句數和 1000 字");
  const wake = dreamWakeRules({ char: "阿澈", user: "小晴" }, false).join("\n");
  assert.match(wake, /只寫 200～300 字，禁止超過 300 字/);
  assert.match(wake, /可以完全沒有對白；禁止為了湊句數編出旁人、電話或對話/);
});

test("時光信：先照她交代的長短，可以比下限短，上限不變", () => {
  const rule = letterLengthRule("小晴", 150, 500);
  assert.match(rule, /先照小晴交代的/);
  assert.match(rule, /可以更短，最多 500 字；禁止為了湊字數/);
});

test("寫到長度上限：正文沒收尾才算沒寫完；只斷在摘要不算；沒有正文就當失敗", () => {
  assert.deepEqual(closeCutOffline("<content>他推開門，", "length"), { text: "<content>他推開門，\n</content>", cut: "length" });
  assert.equal(closeCutOffline("<content>好。</content>\n<summary>他", "length").cut, undefined);
  assert.equal(closeCutOffline("<content>他推開門", "stop").cut, undefined);
  assert.throws(() => closeCutOffline("<thinking>想了很久</thinking>\n<content>", "length"), /正文還沒寫出來/);
  assert.throws(() => closeCutOffline("<thinking>想了很久", "length"), /正文還沒寫出來/);
});

test("私聊線下：五千字照收；寫到上限標成沒寫完、正文不帶標籤，次數跟以前一樣", async t => {
  const [c] = await setupLongStory();
  const { createOrGetSession, saveChatSessions, loadChatSessions } = await import("../../lib/chat-storage");
  const { generateOfflineChatCompletion } = await import("../../lib/chat-engine");
  const { appendChatOfflineTurn, loadChatOfflineTurns, updateChatOfflineTurn } = await import("../../lib/chat-offline-storage");
  const { buildOfflinePromptHistory } = await import("../../lib/offline-prompt-builder");
  const base = createOrGetSession(c.id);
  const session = { ...base, offlineSummaryRetry: false };
  saveChatSessions(loadChatSessions().map(s => s.id === base.id ? session : s));
  const long = "雨聲落在窗沿上，他把杯子推過來。".repeat(320);
  const log = fakeModel(t, () => `<content>${long}</content>\n<summary>他推了杯子。</summary>`);
  const full = await generateOfflineChatCompletion(session, buildOfflinePromptHistory(session, [], "嗯"));
  assert.equal(full.content, long);
  assert.equal(full.cut, undefined);
  assert.equal(log.calls, 1);

  let sent = 0;
  t.mock.method(globalThis, "fetch", async () => {
    sent += 1;
    return new Response(JSON.stringify({ choices: [{ message: { content: `<content>${long}他正要` }, finish_reason: "length" }] }), { status: 200 });
  });
  const half = await generateOfflineChatCompletion(session, buildOfflinePromptHistory(session, [], "嗯"));
  assert.equal(half.cut, "length");
  assert.equal(half.content, `${long}他正要`);
  assert.equal(sent, 1, "不自動重送");

  const turn = appendChatOfflineTurn({ sessionId: session.id, userContent: "嗯", assistantContent: half.content, summary: "", summaryTag: "summary", unfinished: true });
  assert.equal(loadChatOfflineTurns(session.id).find(x => x.id === turn.id)?.unfinished, true);
  updateChatOfflineTurn(session.id, turn.id, { assistantContent: "改好了", unfinished: undefined });
  assert.equal(loadChatOfflineTurns(session.id).find(x => x.id === turn.id)?.unfinished, undefined);
});
