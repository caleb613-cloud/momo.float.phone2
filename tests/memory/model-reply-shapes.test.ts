// 模型沒照格式寫時：外層多包 ```、寫到一半就斷、照抄範本的錯格式。畫面上不能露出代碼，寫好的內容不能掉。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { unwrapModelFence } from "../../lib/model-wrap";
import { parseCompanionReply, parseDmScene } from "../../lib/map-dm-parse";
import { closeVnMarkup, parseVnResponse } from "../../lib/vn-parser";
import { CUT_ACTION_NOTE, parseCoCreateToolFlow } from "../../lib/cocreate-tools";
import { cleanAnnotationText, parseReadingDiscussResponse } from "../../lib/reading-engine";
import { extractMixBlocks } from "../../lib/mixology/prose";
import { parseStoryResponse } from "../../lib/story-parser";

test("外層的 ``` 拆掉；真的貼程式碼、話裡夾程式碼的不動", () => {
    assert.equal(unwrapModelFence("```\n燈亮了。\n```"), "燈亮了。");
    assert.equal(unwrapModelFence("好的，以下是內容：\n\n```xml\n燈亮了。\n```"), "燈亮了。");
    assert.equal(unwrapModelFence("```\n燈亮"), "燈亮");
    for (const raw of ["燈亮了。", "```js\nlet a = 1;\n```", "先看這段：\n```\n甲\n```\n再看\n```\n乙\n```"]) assert.equal(unwrapModelFence(raw), raw);
});

test("冒險：照抄範本的 move_to 讀得進來", () => {
    const scene = (move: string) => parseDmScene(`{"narration":"霧散了。","choices":[{"label":"走"}],"move_to":${move},"world_events":["市集：收攤了"]}`);
    assert.equal(scene('"節點名 或 {"小禾":"節點名","角色名":"節點名"}"').narration, "霧散了。");
    assert.deepEqual(scene('"節點名 或 {"小禾":"節點名","角色名":"節點名"}"').moveTo, {});
    assert.deepEqual(scene('"{"小禾":"市集","阿澈":"燈塔"}"').moveTo, { 小禾: "市集", 阿澈: "燈塔" });
    assert.deepEqual(scene('"{\\"小禾\\":\\"市集\\"}"').moveTo, { 小禾: "市集" });
    assert.equal(scene('"市集"').moveTo, "市集");
    assert.deepEqual(scene('"{"小禾":"市集"}"').worldEvents, ["市集：收攤了"]);
});

test("冒險：裁定寫到一半時事件不會被當成結束", () => {
    assert.deepEqual(parseDmScene('{"narration":"霧散了。","npc_lines":[{"speaker":"老周","text":"別').choices, [{ label: "繼續" }]);
    assert.deepEqual(parseDmScene('```json\n{"narration":"霧散了。","choices":[],"ending":true}\n```').choices, []);
    assert.deepEqual(parseDmScene('{"narration":"霧散了。","choices":[]}').choices, []);
});

test("冒險：角色回應寫到一半只留說出口的話；一般文字交給後面處理", () => {
    assert.equal(parseCompanionReply('{"speech":"去啊。不過先講好')?.speech, "去啊。不過先講好");
    assert.equal(parseCompanionReply('```json\n{"speech":"走吧。","action":"提燈"}\n```')?.action, "提燈");
    assert.equal(parseCompanionReply("（提起燈）走吧。"), null);
});

test("漫卷：全形直線、台詞後有字、寫到一半都不露出「名字|」", () => {
    const text = (raw: string) => parseVnResponse(closeVnMarkup(raw)).frames.map(f => [f.speaker, f.text]);
    assert.deepEqual(text('<content><scene>阿澈｜"走吧。"</scene></content>'), [["阿澈", "走吧。"]]);
    assert.deepEqual(text('<content><scene>阿澈|"走吧。" 他笑了笑。</scene></content>'), [["阿澈", "走吧。"], [undefined, "他笑了笑。"]]);
    assert.deepEqual(text('<content><scene>阿澈|"走得還挺'), [["阿澈", "走得還挺"]]);
    assert.equal(parseVnResponse("<scene bg='燈塔'>一</scene>").frames[0].bg, "燈塔");
    assert.deepEqual(parseVnResponse(closeVnMarkup('<content><scene>一</scene><options>"先喝茶"|"上樓"|"問他剛')).options?.choices, ["先喝茶", "上樓"]);
});

test("共創：動作寫到一半不露出指令，也說清楚沒存；外面多包的 ``` 不留在話裡", () => {
    const cut = parseCoCreateToolFlow('寫好了。\n[執行動作: 寫入章節({"mode":"append","content":"霧是從');
    assert.equal(cut.toolCalls.length, 0);
    assert.equal(cut.cleanText, `寫好了。\n\n${CUT_ACTION_NOTE}`);
    const wrapped = parseCoCreateToolFlow('寫好了。\n```json\n[執行動作: 寫入章節({"content":"霧先起。"})]\n```\n換你。');
    assert.equal(wrapped.toolCalls.length, 1);
    assert.equal(wrapped.cleanText, "寫好了。\n\n換你。");
});

test("閱讀：批註不帶 [角色:…]；聊天裡的批註標籤變成批註，不留在泡泡裡", () => {
    assert.equal(cleanAnnotationText("[角色:阿澈] 五點還沒熄。"), "五點還沒熄。");
    for (const line of ["像啊。\n[批註:2]好像。[/批註]", "像啊。【新增批註 段落=2】好像。", "像啊。\n- **【新增批註 段落=2】**好像。", "像啊。\n【新增批註 段落=2】\n好像。"]) {
        assert.deepEqual(parseReadingDiscussResponse(line), { reply: "像啊。", actions: [{ type: "add_annotation", paragraphIndex: 1, content: "好像。" }] }, line);
    }
    assert.equal(parseReadingDiscussResponse("```\n像啊。\n```").reply, "像啊。");
});

test("獨家特調：狀態列沒收尾時正文還在；外層與各塊的 ``` 不留下", () => {
    const body = "雨還在下。\n\n他轉身。";
    const kept = extractMixBlocks(`[狀態列]\n<state>\n好感度: 55\n</state>\n\n${body}`);
    assert.equal(kept.text, body);
    assert.match(kept.ticketRaw ?? "", /55/);
    assert.equal(extractMixBlocks("```\n[狀態列]\n好感度: 55\n[/狀態列]\n\n" + body + "\n```").text, body);
    assert.equal(extractMixBlocks("```\n[狀態列]\n好感度: 55\n[/狀態列]\n```\n\n" + body).text, body);
    assert.equal(extractMixBlocks("```html\n<div>卡</div>\n```").text, "```html\n<div>卡</div>\n```");
});

test("劇情：外層 ``` 拆掉；摘要、狀態列寫到一半不印在正文裡", () => {
    const parse = (raw: string) => parseStoryResponse(raw, [], { foldTags: "think,thinking,story_status,story_theater" });
    assert.doesNotMatch(parse("```xml\n<content>燈亮了。</content>\n<summary>點燈。</summary>\n```").renderedText, /```|點燈/);
    assert.match(parse("<content>\n【場景】：燈塔頂層，入夜\n\n燈亮了。</content>").renderedText, /^【燈塔頂層，入夜】$/m);
    const cut = parse("<content>燈亮了。</content>\n<story_status>\n時間：入夜\n</story_status>\n<summary>\n點燈的那");
    assert.doesNotMatch(cut.renderedText, /點燈的那|summary/);
    assert.equal(cut.summaryText, "點燈的那");
    assert.match(parse("<content>燈亮了。</content>\n<story_status>\n時間：入夜\n地點：燈").renderedText, /RHR-FOLD:story_status-->\n時間：入夜\n地點：燈\n<!--\/RHR-FOLD/);
    assert.match(parse("<think>先寫 <summary> 再寫正文</think>\n<content>燈亮了。</content>\n<summary>點燈。</summary>").summaryText, /^點燈。$/);
});
