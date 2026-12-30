// 劇情的記號：【場景】沒寫冒號也是場景行；對白、內心裡的 ~強調~ 照強調顯示，拖長音的 ~ 照留。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StoryHtmlRenderer } from "../../components/ui/story-html-renderer";
import { parseStoryResponse } from "../../lib/story-parser";
import { storySpeechText } from "../../lib/story-voice-groups";
import { stripStoryAccents } from "../../lib/story-accent";

(globalThis as { React?: unknown }).React = React;
const show = (content: string, voice: boolean) => renderToStaticMarkup(createElement(StoryHtmlRenderer, { content, messageId: "m", ...(voice ? { onVoicePlay() {}, voiceCharacter: "周遠", voiceUser: "小滿" } : {}) }));
const read = (html: string) => html.replace(/<button[\s\S]*?<\/button>/g, "").replace(/<[^>]*>/g, "").replace(/&#126;/g, "~").replace(/&amp;/g, "&");

test("場景行：有冒號、沒冒號、接空格都不露出【場景】", () => {
    for (const line of ["【場景】：河堤，入夜", "【場景】河堤，入夜", "【場景】 河堤，入夜", "　【場景】　河堤，入夜"]) {
        const text = parseStoryResponse(`<content>${line}\n風很大。</content>`, []).renderedText;
        assert.ok(text.includes("【河堤，入夜】") && !text.includes("【場景】"), line);
        assert.ok(show(text, false).includes('class="story-scene"'), line);
    }
    assert.ok(parseStoryResponse("他說【場景】這個詞很怪。", []).renderedText.includes("【場景】這個詞"), "寫在句子裡的不動");
});

test("對白、內心、敘述裡的 ~強調~：記號不露出，字都在；有沒有開語音都一樣", () => {
    const text = "「那~妳~呢？」他遞過來。「~這個季節的蘋果最好吃~」\n\n*他~真的~記得。*\n\n燈~很亮~。「A~B&C~D」";
    for (const voice of [false, true]) {
        const html = show(text, voice);
        assert.equal(html.split('class="story-accent"').length - 1, 5, String(voice));
        assert.ok(!read(html).includes("~")); assert.ok(read(html).includes("「那妳呢？」") && read(html).includes("「AB&CD」"));
        assert.equal(html.split("story-dialogue").length - 1, 3);
    }
});

test("拖長音、單獨一個 ~ 照留，不會變刪除線", () => {
    for (const voice of [false, true]) for (const text of ["「好啦~」", "「好啦~走吧~」", "好啦~走吧~", "「來嘛 ~ 走 ~」"]) {
        const html = show(text, voice);
        assert.equal(read(html).trim(), text); assert.ok(!/<del>|story-accent/.test(html), text);
    }
});

test("朗讀、複製、摘要都沒有記號", () => {
    assert.equal(storySpeechText("那~妳~呢？"), "那妳呢？"); assert.equal(storySpeechText("好啦~走吧~"), "好啦~走吧~");
    assert.equal(stripStoryAccents("「~真的~好吃~」"), "「真的好吃~」");
    assert.equal(parseStoryResponse("<content>好。</content><summary>他~答應~了。</summary>", []).summaryText, "他答應了。");
});
