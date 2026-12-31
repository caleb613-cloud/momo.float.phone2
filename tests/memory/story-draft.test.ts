// <content> 前面沒有標籤的構思是模型的草稿：不顯示、也不送進下一輪；存著的原文不動。拿不準的照舊全部顯示。
import { newChar } from "./helpers/memory-kit";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { parseStoryResponse } from "../../lib/story-parser";
import { previewStoryPromptPayload, rebuildStorySessionRenderCache } from "../../lib/story-engine";
import * as storage from "../../lib/story-storage";
import { dropStoryDraft } from "../../lib/story-tail";
import { parseOfflineResponse } from "../../lib/chat-offline-storage";
import { buildOfflinePromptHistory } from "../../lib/offline-prompt-builder";
import { parseVnResponse } from "../../lib/vn-parser";
import { STORY_XML_FIELDS_RULE } from "../../lib/chat-offline-bridge";

const FOLD = "think,thinking,story_status,story_theater";
const PROSE = "阿澈把傘收好，靠在門邊。\n\n「進來吧。」他說。";
const ZH = "我需要設定場景：雨天的門口，阿澈還沒開口。先確認人稱。";
const EN = "I am present. The setting is a doorway in the rain. Awaiting the first scene.";
const body = (text = PROSE) => `<content>\n${text}\n</content>\n<summary>躲雨。</summary>`;

type Case = { name: string; raw: string; gone: string[]; kept: string[] };
/** gone：草稿，畫面和下一輪都不能有。kept：畫面上一字不少 */
const CASES: Case[] = [
  { name: "中文草稿", raw: `${ZH}\n\n${body()}`, gone: ["我需要設定場景", "先確認人稱"], kept: [PROSE] },
  { name: "英文草稿", raw: `${EN}\n\n${body()}`, gone: ["I am present", "Awaiting"], kept: [PROSE] },
  { name: "沒有 content", raw: `${ZH}\n\n${PROSE}`, gone: [], kept: [ZH, PROSE] },
  { name: "content 沒收尾", raw: `${ZH}\n\n<content>\n${PROSE}`, gone: ["我需要設定場景"], kept: [PROSE] },
  { name: "think 之後又有草稿", raw: `<think>想一想語氣</think>\n${ZH}\n\n${body()}`, gone: ["我需要設定場景"], kept: [PROSE, "想一想語氣"] },
  { name: "content 只有空白", raw: `${PROSE}\n<content>\n   \n</content>`, gone: [], kept: [PROSE] },
  { name: "content 只有標籤", raw: `${PROSE}\n<content><br><story_status>時間｜夜</story_status></content>`, gone: [], kept: [PROSE, "時間｜夜"] },
  { name: "兩個 content", raw: `${ZH}\n<content>\n${PROSE}\n</content>\n小滿抬起頭。\n<content>\n燈亮了。\n</content>`, gone: ["我需要設定場景"], kept: [PROSE, "小滿抬起頭。", "燈亮了。"] },
  { name: "第一個 content 是空的", raw: `${ZH}\n<content></content>\n<content>\n${PROSE}\n</content>`, gone: ["我需要設定場景"], kept: [PROSE] },
  { name: "大寫帶屬性", raw: `${ZH}\n\n<Content type="story">\n${PROSE}\n</Content>`, gone: ["我需要設定場景"], kept: [PROSE] },
  { name: "思考裡提到 content", raw: `<think>正文要放進\n<content>\n裡面，先打草稿</content>\n</think>\n${ZH}\n${body()}`, gone: ["我需要設定場景"], kept: [PROSE, "先打草稿"] },
  { name: "沒收尾的思考裡提到 content", raw: `<think>我會寫在 <content> 裡。\n\n${body()}`, gone: ["我會寫在"], kept: [PROSE] },
  { name: "正文只在思考裡提到 content", raw: `<think>記得用 <content> 包起來</think>\n${PROSE}`, gone: [], kept: [PROSE] },
  { name: "草稿句子裡提到 content 和 summary", raw: `我會用 <content> 放正文，<summary> 放摘要。\n\n${body()}`, gone: ["我會用"], kept: [PROSE] },
  { name: "正文後面還有一段", raw: `${ZH}\n${body()}\n門外的雨停了。`, gone: ["我需要設定場景"], kept: [PROSE, "門外的雨停了。"] },
  { name: "句子中間的短標籤對", raw: `${PROSE}\n他在紙上寫下<content>和</content>兩個記號。`, gone: [], kept: [PROSE, "他在紙上寫下"] },
  { name: "前面的標籤區塊照舊", raw: `<story_status>時間｜傍晚</story_status>\n${ZH}\n<story_theater>貓在打呼</story_theater>\n${body()}`, gone: ["我需要設定場景"], kept: [PROSE, "時間｜傍晚", "貓在打呼"] },
  { name: "前面沒收尾的狀態列照舊", raw: `${ZH}\n<story_status>\n時間｜傍晚\n${body()}`, gone: ["我需要設定場景"], kept: [PROSE, "時間｜傍晚"] },
];

let id = "", sid = "";
before(() => {
  ({ id } = newChar({ name: "阿澈" }));
  sid = storage.createOrGetStorySession(id, { ownerType: "single", ownerId: id, participantIds: [id] } as never).id;
});

/** 下一輪真正送出的整包裡，角色那一則 */
async function sent(raw: string, excluded?: string): Promise<string> {
  const at = (i: number) => new Date(Date.now() - (9 - i) * 60_000).toISOString();
  const history = ["我敲了敲門", raw, "繼續"].map((rawContent, i) => ({ id: `h${i}`, sessionId: sid, role: i === 1 ? "assistant" : "user", rawContent, createdAt: at(i) }));
  const { messages } = await previewStoryPromptPayload(id, history as never, { sessionContextExcludedTags: excluded });
  return messages.map((m) => String(m.content)).join("\n\n");
}

for (const { name, raw, gone, kept } of CASES) {
  test(`劇情：${name}`, async () => {
    const shown = parseStoryResponse(raw, [], { foldTags: FOLD }).renderedText;
    const next = await sent(raw);
    for (const part of gone) {
      assert.ok(!shown.includes(part), `畫面上還有：${part}\n${shown}`);
      assert.ok(!next.includes(part), `下一輪還有：${part}`);
    }
    for (const part of kept) assert.ok(shown.includes(part), `畫面上少了：${part}\n${shown}`);
    assert.ok(next.includes("他說"), "正文有送進下一輪");
    assert.equal(parseStoryResponse(raw, [], { foldTags: FOLD }).rawText, raw.trim(), "原文不動");
  });
}

test("沒有草稿的原樣送回，一個字都不改", () => {
  for (const raw of [PROSE, body(), `<think>x</think>\n${body()}`, `\`\`\`\n${body()}\n\`\`\``]) assert.equal(dropStoryDraft(raw), raw);
});

test("自己的正則和摺疊標籤照舊作用", () => {
  const regex = [{ id: "r", name: "r", rules: [{ id: "a", name: "a", findRegex: "/進來吧/g", replaceString: "快進來", placement: [2], disabled: false, promptOnly: false, markdownOnly: false, trimStrings: [] }] }];
  const out = parseStoryResponse(`<心聲>他其實很高興</心聲>\n${ZH}\n${body()}`, regex as never, { foldTags: "心聲" });
  assert.ok(!out.renderedText.includes("我需要設定場景"));
  assert.match(out.renderedText, /RHR-FOLD:心聲-->\n他其實很高興/);
  assert.ok(out.renderedText.includes("「快進來。」他說。"));
  assert.equal(out.summaryText, "躲雨。");
});

test("已經存著的舊回覆重開就變乾淨，原文一字不動", () => {
  const raw = `${EN}\n\n${body()}`;
  storage.pushStoryMessage({ sessionId: sid, role: "assistant", rawContent: raw, renderedContent: `${EN}\n\n<content>\n${PROSE}\n</content>`, parserVersion: 11 });
  const last = rebuildStorySessionRenderCache(id, sid).at(-1)!;
  assert.ok(!last.renderedContent!.includes("I am present"));
  assert.ok(last.renderedContent!.includes(PROSE));
  assert.equal(last.rawContent, raw);
  assert.ok((last.parserVersion ?? 0) > 11, "版號要升，舊快取才會重算");
});

test("線下（私聊、群聊共用）：沒收尾的 content 也不帶草稿；下一輪的前文跟畫面一致", () => {
  for (const raw of [`${ZH}\n\n${body()}`, `${ZH}\n\n<content>\n${PROSE}\n<summary>躲雨。</summary>`]) {
    const parsed = parseOfflineResponse(raw, "summary");
    assert.equal(parsed.content, PROSE);
    assert.equal(parsed.rawText, raw);
    const turn = { id: "o", sessionId: sid, userContent: "我敲門", assistantContent: parsed.content, summary: parsed.summary, rawText: raw, createdAt: new Date().toISOString() };
    const next = buildOfflinePromptHistory({ id: sid } as never, [turn as never], "繼續").map((m) => m.content).join("\n");
    assert.ok(!next.includes("我需要設定場景"), next);
    assert.ok(next.includes(PROSE));
    assert.equal(turn.rawText, raw);
  }
  assert.ok(parseOfflineResponse(`${ZH}\n${PROSE}`, "summary").content.includes(ZH), "沒有 content 照舊");
});

test("漫卷：沒收尾的 content 前面的草稿不變成旁白", () => {
  const text = parseVnResponse(`${ZH}\n\n<content>\n阿澈|"進來吧。"`).frames.map((f) => f.text).join("\n");
  assert.equal(text, "進來吧。");
});

test("出廠那句有寫明 content 裡只放故事", () => {
  assert.match(STORY_XML_FIELDS_RULE, /<content> 裡只放故事，構思、分析、對設定的確認都禁止寫出來/);
});
