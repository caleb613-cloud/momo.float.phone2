// [內心]、[狀態列] 漏收尾、收尾寫錯時：想法收起來，說出口的話一句都不能少。
// 只證明程式怎麼收「這幾種寫法」，不證明模型實際會寫成哪一種。
import test from "node:test";
import assert from "node:assert/strict";
import { extractHiddenBlocks, withHiddenBlocksFolded } from "../../lib/hidden-blocks";
import { parseAIResponse } from "../../lib/rich-message-parser";
import { cleanStreamText } from "../../lib/stream-preview";
import { stripStateAndInnerForPrompt } from "../../lib/prompt-sanitizer";
import { splitResponseForPushPreview } from "../../lib/push-preview-split";
import { parseGroupChatResponse } from "../../lib/group-chat-engine";
import { getChatMessagePreview, type ChatMessage } from "../../lib/chat-storage";

const THOUGHT = "剛接通就聽到對方的聲音，有點緊張。";
const SAID = "喂？\n妳在忙嗎";
const spoken = (raw: string) => parseAIResponse(raw, []).parts.map(p => p.content).join("\n");

const FORMS: [string, string][] = [
    ["正常", `[內心]${THOUGHT}[/內心]\n${SAID}`],
    ["漏收尾", `[內心]${THOUGHT}\n${SAID}`],
    ["漏收尾、空一行", `[內心] ${THOUGHT}\n\n${SAID}`],
    ["標記自己一行、漏收尾", `[內心]\n${THOUGHT}\n${SAID}`],
    ["前面有狀態值", `[好感度:72][焦慮值:15]\n[內心]${THOUGHT}\n${SAID}`],
    ["簡體", `[内心]${THOUGHT}\n${SAID}`],
    ["簡繁混用收尾", `[內心]${THOUGHT}[/内心]\n${SAID}`],
    ["全形括號", `［內心］${THOUGHT}［／內心］\n${SAID}`],
    ["全形括號、漏收尾", `［內心］${THOUGHT}\n${SAID}`],
    ["方頭括號", `【內心】${THOUGHT}\n${SAID}`],
    ["標記裡有空白", `[ 內心 ]${THOUGHT}[ / 內心 ]\n${SAID}`],
    ["內心想法", `[內心想法]${THOUGHT}[/內心想法]\n${SAID}`],
    ["收尾名字不同", `[內心]${THOUGHT}[/內心想法]\n${SAID}`],
    ["收尾寫成狀態列", `[內心]${THOUGHT}[/狀態列]\n${SAID}`],
    ["收尾沒寫名字", `[內心]${THOUGHT}[/]\n${SAID}`],
    ["收尾斜線在後", `[內心]${THOUGHT}[內心/]\n${SAID}`],
    ["收尾少右括號", `[內心]${THOUGHT}[/內心\n${SAID}`],
    ["收尾寫成 XML", `<內心>${THOUGHT}</內心>\n${SAID}`],
    ["拿開頭當收尾", `[內心]${THOUGHT}[內心]\n${SAID}`],
    ["拿開頭當收尾、各佔一行", `[內心]\n${THOUGHT}\n[內心]\n${SAID}`],
    ["冒號寫法", `[內心：${THOUGHT}]\n${SAID}`],
    ["冒號寫法、又補收尾", `[內心：${THOUGHT}][/內心]\n${SAID}`],
    ["冒號寫法、漏右括號", `[內心：${THOUGHT}\n${SAID}`],
    ["標記後面有冒號", `[內心]：${THOUGHT}\n${SAID}`],
    ["漏開頭", `${THOUGHT}[/內心]\n${SAID}`],
];

test("各種寫法：想法進內心，台詞完整留著，標記不外露", () => {
    for (const [name, raw] of FORMS) {
        const parsed = parseAIResponse(raw, []);
        assert.equal(parsed.innerMonologue, THOUGHT, name);
        assert.equal(spoken(raw), SAID, name);
        assert.equal(stripStateAndInnerForPrompt(raw), SAID, `送給模型：${name}`);
        assert.equal(splitResponseForPushPreview(raw).join(" "), SAID.replace("\n", " "), `推播：${name}`);
    }
});

test("台詞在後面：同一行接語音條、照片、下一塊內心時各歸各的", () => {
    const voice = parseAIResponse(`[內心]想聽聲音[語音條:早安]\n起床了嗎`, []);
    assert.equal(voice.innerMonologue, "想聽聲音");
    assert.equal(voice.parts[0].mediaType, "audio");
    assert.equal(voice.parts[0].mediaData?.label, "早安");
    assert.equal(voice.parts[1].content, "起床了嗎");
    const twice = parseAIResponse("[內心]第一個念頭\n早\n\n[內心]第二個念頭[/內心]\n吃了沒", []);
    assert.equal(twice.innerMonologue, "第一個念頭\n\n第二個念頭");
    assert.deepEqual(twice.parts.map(p => p.content), ["早", "吃了沒"]);
    const nested = parseAIResponse("[語音條:[內心]有點想她]", []);
    assert.equal(nested.innerMonologue, "有點想她");
    assert.ok(!nested.parts.some(p => /內心|有點想她/.test(p.content + (p.mediaData?.label ?? ""))));
});

test("有收尾的多段想法照舊整塊收；多出來的收尾不吃掉台詞", () => {
    const multi = parseAIResponse("[內心]第一段\n\n第二段[/內心]\n早", []);
    assert.equal(multi.innerMonologue, "第一段\n\n第二段");
    assert.equal(spoken("[內心]想法[/內心]\n早[/內心]"), "早");
    assert.equal(spoken("早安[/內心]"), "早安");
});

test("只有內心：沒有台詞，也不露出想法", () => {
    for (const raw of [`[內心]${THOUGHT}`, `[內心]${THOUGHT}[/內心]`, `[內心]\n${THOUGHT}`]) {
        const parsed = parseAIResponse(raw, []);
        assert.deepEqual(parsed.parts, [], raw);
        assert.equal(parsed.innerMonologue, THOUGHT);
    }
    const quoted = parseAIResponse("[內心]剛接通就有點緊張。「喂？」", []);
    assert.equal(quoted.innerMonologue, "剛接通就有點緊張。");
    assert.equal(quoted.parts[0].content, "「喂？」");
});

test("狀態列漏收尾：連同欄位行收，後面的話留著", () => {
    const raw = "[狀態列]\n地點：客廳\n心情=還行\n今天好累\n妳呢";
    const parsed = parseAIResponse(raw, []);
    assert.equal(parsed.statusPanel, "地點：客廳\n心情=還行");
    assert.equal(spoken(raw), "今天好累\n妳呢");
    const both = parseAIResponse("[狀態列]\n地點：客廳\n[內心]想睡[/內心]\n晚安", []);
    assert.equal(both.statusPanel, "地點：客廳");
    assert.equal(both.innerMonologue, "想睡");
    assert.equal(both.parts[0].content, "晚安");
    const html = parseAIResponse("[狀態列]<div class=\"c\">\n客廳\n</div>\n晚安", []);
    assert.equal(html.statusPanel, "<div class=\"c\">\n客廳\n</div>");
    assert.equal(html.parts[0].content, "晚安");
    assert.equal(spoken("[狀態列]剛下班，妳呢？"), "剛下班，妳呢？");
});

test("狀態列正常寫法不受影響：欄位裡有方括號、樣式、空行", () => {
    const body = "<style>.c{color:red}</style>\n<div>\n\n[地點]: 客廳\n</div>";
    const parsed = parseAIResponse(`[狀態列]\n${body}\n[/狀態列]\n晚安`, []);
    assert.equal(parsed.statusPanel, body);
    assert.equal(parsed.parts[0].content, "晚安");
});

test("串流逐字：任何時刻都看不到想法和標記碎片", () => {
    for (const [name, raw] of FORMS) {
        if (name === "漏開頭") continue; // 沒有開頭標記，收尾出現前無從得知
        for (let i = 1; i <= raw.length; i += 1) {
            const shown = cleanStreamText(raw.slice(0, i));
            assert.ok(!/內|内|心|剛接通|緊張|[\[［【<]/.test(shown), `${name}@${i}: ${shown}`);
        }
    }
    const raw = `[內心]${THOUGHT}[/內心]\n${SAID}`;
    assert.equal(cleanStreamText(raw), SAID);
    assert.equal(cleanStreamText(raw.slice(0, -2)), SAID.slice(0, -2), "收尾後照常逐字出現");
});

test("群聊：每個人各收各的；[內心]: 不會被當成角色", () => {
    const ids = new Map([["小安", "a"], ["小北", "b"]]);
    const raw = "[小安]: [好感度:70]\n[內心]先看看\n早\n[小北]：[內心]: 好睏\n剛起床";
    const parts = parseGroupChatResponse(raw, ids);
    assert.deepEqual(parts.map(p => p.characterId), ["a", "b"]);
    const [a, b] = parts.map(p => parseAIResponse(p.responseText, []));
    assert.equal(a.innerMonologue, "先看看");
    assert.equal(a.parts[0].content, "早");
    assert.equal(b.innerMonologue, "好睏");
    assert.equal(b.parts[0].content, "剛起床");
    const inline = parseGroupChatResponse("[小安]: 早\n[內心]: 好睏\n剛起床", ids);
    assert.equal(inline.length, 1);
    assert.equal(parseAIResponse(inline[0].responseText, []).parts.map(p => p.content).join("\n"), "早\n剛起床");
    assert.equal(extractHiddenBlocks("[內心]想\n早\n[小北]: 午安").cleaned, "早\n[小北]: 午安");
});

test("舊訊息：顯示和清單預覽收起來，存檔的物件不動", () => {
    const old = { id: "m1", sessionId: "s", role: "assistant" as const, content: `[內心] ${THOUGHT}\n${SAID}`, createdAt: "2026-01-01T00:00:00.000Z" };
    const before = JSON.stringify(old);
    const shown = withHiddenBlocksFolded(old) as typeof old & { innerMonologue?: string };
    assert.equal(shown.content, SAID);
    assert.equal(shown.innerMonologue, THOUGHT);
    assert.equal(shown.id, old.id);
    assert.equal(withHiddenBlocksFolded(old), shown, "同一則不重算，泡泡不重畫");
    assert.equal(JSON.stringify(old), before);
    const only = withHiddenBlocksFolded({ ...old, content: `[內心]${THOUGHT}` }) as typeof shown;
    assert.equal(only.content, "");
    assert.equal(only.innerMonologue, THOUGHT);
    const plain = { ...old, content: "早安 [晚點說]" };
    assert.equal(withHiddenBlocksFolded(plain), plain);
    const mine = { ...old, role: "user" as const };
    assert.equal(withHiddenBlocksFolded(mine), mine, "使用者自己打的不動");
    assert.ok(!getChatMessagePreview(old as unknown as ChatMessage).includes("剛接通"));
});

test("一般聊天裡的方括號、心、狀態不誤收", () => {
    for (const text of ["我內心其實很開心", "[照片:內心小劇場]", "狀態列在上面", "他說[內心戲很多的人]都這樣", "a < b\n內心 > 外表"]) {
        const r = extractHiddenBlocks(text);
        assert.equal(r.cleaned, text);
        assert.equal(r.innerMonologue + r.statusPanel, "");
    }
});
