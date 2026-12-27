// 清單 99、115、124：手記截斷時看得到全文；劇情摺疊標題與環境聲。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseDiaryEntryContent, readableDiaryBlocks } from "../../lib/diary-entry-utils";
import { StoryHtmlRenderer } from "../../components/ui/story-html-renderer";

(globalThis as { React?: unknown }).React = React; // tsx 用舊式 JSX
const PARAS = ["早上去港口擦燈，霧還沒散，欄杆摸起來濕濕的。", "中午跟老船長吃了魚湯，他又講了一次年輕時的事。", "傍晚把備用的燈芯換好，順便寫了這一頁，寫完就去睡。"];
const texts = (e: Parameters<typeof readableDiaryBlocks>[0]) => readableDiaryBlocks(e).map(b => (b.type === "todo" ? "" : b.type === "image" ? b.description : b.text));

test("手記：分段寫到一半被截斷，改顯示完整正文；寫完整的照原本的分段", () => {
    const full = JSON.stringify({ title: "擦燈", body: PARAS.join("\n\n"), blocks: PARAS.map(text => ({ type: "paragraph", text })) });
    const cut = parseDiaryEntryContent(full.slice(0, full.lastIndexOf(PARAS[1]) + 6));
    assert.ok(cut.blocks.length < 3, "真的少了分段");
    assert.deepEqual(texts(cut), PARAS);
    const whole = parseDiaryEntryContent(full);
    assert.equal(readableDiaryBlocks(whole), whole.blocks);
    assert.deepEqual(texts({ body: "只有正文", blocks: [] }), ["只有正文"]);
    const image = { type: "image" as const, description: "燈塔的照片" };
    assert.deepEqual(texts({ body: PARAS.join("\n"), blocks: [image] }), [...PARAS, image.description]);
    const mixed = [{ type: "quote" as const, text: PARAS[0] }, { type: "todo" as const, title: "", items: [{ text: "換燈芯", done: false }] }];
    assert.equal(readableDiaryBlocks({ body: PARAS[0], blocks: mixed }), mixed);
});

const render = (content: string, voice = true) => renderToStaticMarkup(createElement(StoryHtmlRenderer, { content, messageId: "m1", ...(voice ? { onVoicePlay: () => {} } : {}) }));

test("劇情：think 摺疊標題寫「思考過程」，標籤名留著給自訂樣式用；自己取名的不動", () => {
    for (const tag of ["think", "thinking"]) {
        const html = render(`<!--RHR-FOLD:${tag}-->\n先想一下\n<!--/RHR-FOLD-->`);
        assert.ok(html.includes("<summary>思考過程") && html.includes(`data-fold-tag="${tag}"`));
    }
    assert.ok(render("<!--RHR-FOLD:線索-->\n燈\n<!--/RHR-FOLD-->").includes("<summary>線索"));
});

test("劇情：只有「」算對白；環境聲“”照原樣顯示，沒有朗讀按鈕", () => {
    const html = render("鐘擺“嗒嗒”地響。\n\n「你來了。」他說。\n\n⌈阿澈：坐吧⌋");
    assert.ok(html.includes("“嗒嗒”"));
    assert.equal(html.split('class="story-voice-play"').length - 1, 2);
    assert.ok(html.includes("「你來了。」<button") && html.includes("「坐吧」<button"));
    assert.ok(!render("「你來了。」", false).includes("story-voice-play"), "沒有朗讀的地方不變");
});
