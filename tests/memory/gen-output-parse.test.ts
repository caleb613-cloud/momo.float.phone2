// 各 App 讀模型輸出：漏收尾、格式偏一點、寫到一半停了，都不能把內容弄丟，也不能把沒寫成當成寫成。
// 回覆都是假的，只證明程式怎麼讀，不證明模型會怎麼寫。
import test from "node:test";
import assert from "node:assert/strict";
import { parseLlmJson, looksLikeJson } from "../../lib/llm-json";
import { parseActionTags } from "../../lib/action-parser";
import { closeMomentBlock, npcBlock, parseMomentPostResponse } from "../../lib/moments-engine";
import { parseDiaryEntryContent } from "../../lib/diary-entry-utils";
import { parseNoteWallActionContent, parseNoteWallReplyContent } from "../../lib/notewall-utils";
import { parseHostQuestion } from "../../lib/interview-magazine-engine";
import { READING_ANNOTATION_RE } from "../../lib/reading-engine";
import { extractMixBlocks } from "../../lib/mixology/prose";
import { parseXiaohongshuNpcFeed } from "../../lib/xiaohongshu-engine";
import { createStreamMetaCollector } from "../../lib/usage-log";
import { noticeLlmCut } from "../../lib/llm-cut";

test("JSON：前後有說明、程式碼框沒關、寫到一半停了都讀得到；讀不到回 null", () => {
    assert.deepEqual(parseLlmJson("好的，以下是日記：\n{\"title\":\"雨天\"}\n希望你喜歡"), { title: "雨天" });
    assert.deepEqual(parseLlmJson("```json\n{\"title\":\"雨天\"}"), { title: "雨天" });
    assert.deepEqual(parseLlmJson("<think>先想</think>{\"title\":\"雨天\",\"body\":\"下了一"), { title: "雨天", body: "下了一" });
    assert.deepEqual(parseLlmJson("[{\"noteId\":\"n1\"}]"), [{ noteId: "n1" }]);
    assert.equal(parseLlmJson("今天下雨"), null);
    assert.equal(looksLikeJson("今天下雨"), false);
    assert.equal(looksLikeJson("```json\n{\"title\""), true);
});

test("日記：不把 JSON 原始碼存成內文，沒內容就算沒寫成", () => {
    assert.equal(parseDiaryEntryContent("以下是日記：{\"title\":\"雨天\",\"body\":\"淋了一身\"}").body, "淋了一身");
    assert.equal(parseDiaryEntryContent("淋了一身，回家煮麵。").body, "淋了一身，回家煮麵。");
    assert.throws(() => parseDiaryEntryContent("{\"title\":\"雨天\"}"), /沒寫完整/);
    assert.throws(() => parseDiaryEntryContent("{}"), /沒寫完整/);
});

test("便籤牆：空的不貼，回覆夾說明也讀得到", () => {
    assert.throws(() => parseNoteWallActionContent("{\"size\":\"small\"}"), /沒寫完整/);
    assert.equal(parseNoteWallActionContent("好：{\"summary\":\"買牛奶\",\"body\":\"順路\"}").body, "順路");
    assert.equal(parseNoteWallReplyContent("回覆如下 [{\"noteId\":\"n1\",\"body\":\"好\"}]", ["n1"])[0].body, "好");
});

test("在場主持人：直接寫一句問題也算，讀不到就是沒寫成（不拿內建句子頂替）", () => {
    assert.equal(parseHostQuestion("{\"question\":\"那天你為什麼沒走？\"}")?.question, "那天你為什麼沒走？");
    assert.equal(parseHostQuestion("那天你為什麼沒走？")?.question, "那天你為什麼沒走？");
    assert.ok(!parseHostQuestion("{\"intro\":\"歡迎\"}")?.question);
});

test("動作標記漏收尾：只收到空行為止，後面的話留在聊天；一個有收尾一個沒有也都收", () => {
    const one = parseActionTags("[朋友圈]今天好累\n\n你吃了嗎");
    assert.equal(one.actions[0].content, "今天好累");
    assert.equal(one.cleanText, "你吃了嗎");
    const mixed = parseActionTags("早\n[訊息]晚點說[/訊息]\n[評論 \"夕陽\"]好美");
    assert.deepEqual(mixed.actions.map(a => [a.type, a.content]), [["訊息", "晚點說"], ["評論", "好美"]]);
    assert.equal(mixed.cleanText, "早");
    assert.equal(parseActionTags("[訊息]第一則\n\n第二則").actions[0].content, "第一則\n\n第二則");
    const two = parseActionTags("[朋友圈]好累\n[評論 \"夕陽\"]好美");
    assert.deepEqual(two.actions.map(a => a.content), ["好累", "好美"]);
});

test("朋友圈：[回覆 暱稱] 是這則自己的回覆，不再被當成跨 App 動作收走", () => {
    const ignoreHeader = /^(?:評論|回覆\s+[^"\s].*)$/;
    assert.equal(parseActionTags("[回覆 小白] 你們很熟嗎？").cleanText, "", "以前：整則不見");
    const kept = parseActionTags("[回覆 小白] 你們很熟嗎？", { ignoreHeader });
    assert.equal(kept.cleanText, "[回覆 小白] 你們很熟嗎？");
    assert.equal(kept.actions.length, 0);
    assert.equal(parseActionTags("[回覆 \"好看\"]謝謝[/回覆]", { ignoreHeader }).actions.length, 1);
});

test("朋友圈：NPC 區塊、貼文、照片標記漏收尾", () => {
    const raw = "[NPC點讚]\n阿明, 小美\n[NPC評論]\n阿明: 好看\n小美: 想去";
    assert.equal(npcBlock(raw, "點[贊讚]"), "阿明, 小美");
    assert.equal(npcBlock(raw, "評論"), "阿明: 好看\n小美: 想去");
    assert.equal(npcBlock("[NPC點贊]\n[/NPC點贊]\n[NPC評論]\n[/NPC評論]", "評論"), "");
    assert.equal(parseActionTags(closeMomentBlock("[朋友圈]第一段\n\n第二段")).actions[0].content, "第一段\n\n第二段");
    assert.deepEqual(parseMomentPostResponse("[朋友圈]\n夜景\n[照片:不使用參考圖:橋上的燈"), { content: "夜景", photoDescription: "橋上的燈", photoUseReferenceImage: false });
});

test("閱讀批註漏收尾：每一則都留著", () => {
    READING_ANNOTATION_RE.lastIndex = 0;
    const list = [..."[批註:1]第一句\n[批註：2]第二句[/批註]\n[批註:第3段]第三句".matchAll(READING_ANNOTATION_RE)].map(m => [m[1], m[2].trim()]);
    assert.deepEqual(list, [["1", "第一句"], ["2", "第二句"], ["3", "第三句"]]);
});

test("特調：狀態列漏收尾時正文不會整段不見；簡體標記也認", () => {
    const cut = extractMixBlocks("[狀態列]\n好感度：61\n地點：吧檯\n\n她把杯子推過來。\n\n「喝嗎？」");
    assert.equal(cut.ticketRaw, "好感度：61\n地點：吧檯");
    assert.equal(cut.text, "她把杯子推過來。\n\n「喝嗎？」");
    const tail = extractMixBlocks("她推杯子。\n[狀態列]\n好感度：61");
    assert.equal(tail.text, "她推杯子。");
    assert.equal(extractMixBlocks("[状态栏]好感度：61[/状态栏]\n正文").text, "正文");
});

test("小紅書：標題多一個 #、數字前有空白、欄位帶冒號也讀得到", () => {
    const feed = parseXiaohongshuNpcFeed("## 首頁筆記 1\n[作者]：阿明\n[標題]：午餐\n[正文]：好吃");
    assert.equal(feed.homeNotes.length, 1);
    assert.equal(feed.homeNotes[0].title, "午餐");
});

test("寫到長度上限：串流也讀得到結束原因，跳一則提示、不重複跳", () => {
    const meta = createStreamMetaCollector();
    meta.push({ choices: [{ delta: { content: "早" }, finish_reason: null }] });
    assert.equal(meta.finishReason(), undefined);
    meta.push({ choices: [{ delta: {}, finish_reason: "length" }] });
    assert.equal(meta.finishReason(), "length");
    assert.deepEqual(Object.keys(meta.result()), ["model", "usage"], "結束原因不會跟著存進訊息");

    const seen: string[] = [];
    const g = globalThis as { window?: unknown };
    const old = g.window;
    g.window = { dispatchEvent: (e: CustomEvent) => { seen.push(String(e.detail)); return true; } };
    try {
        assert.equal(noticeLlmCut("stop", "diary"), false);
        assert.equal(noticeLlmCut("length", "diary"), true);
        assert.equal(noticeLlmCut("length", "chat"), false);
    } finally {
        g.window = old;
    }
    assert.deepEqual(seen, ["日記：模型寫到長度上限，在這裡停了，內容可能不完整"]);
});
