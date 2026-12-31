// 敘述裡用「」引用的詞不是台詞：不放播放鍵、不朗讀、不上對白色，原樣留在敘述裡。拿不準的照舊當對白。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StoryHtmlRenderer } from "../../components/ui/story-html-renderer";
import { splitProse } from "../../lib/prose-segments";
import { parseMixProse } from "../../lib/mixology/prose";
import { splitChoice } from "../../lib/vn-parser";
import * as quoted from "../../lib/quoted-speech";
import { mountFile } from "./helpers/mount-file";

(globalThis as { React?: unknown }).React = React;

const REFERENCES = [
    "幾場「門當戶對」的會面，她都沒去。",
    "她似乎對「女朋友」這個稱呼很滿意。",
    "他脫口而出的「哥哥」讓她愣住。",
    "他口中的「老地方」其實是巷口那間店。",
    "他叫她「小滿」。",
    "門上寫著「休息中」。",
    "所謂的「朋友」，不過如此。",
    "阿澈把「對不起」三個字嚥了回去。",
    "她翻開那本「河堤手記」看了很久。",
    "手機跳出「已讀」兩個字。",
    "阿澈知道「老地方」是哪裡。",
    "那就是他們的「秘密基地」",
    "所謂的「假裝情侶」不過是藉口",
    "那個「老地方」他還記得",
    "手機上存著「哥哥」兩個字",
    "他對「情侶」這個詞沒意見",
    "門上貼著「外出中」。",
    "她扮演的「女朋友」很稱職。",
];
const SPOKEN = [
    "「發什麼呆？」他敲敲桌子。",
    "他說：「好」",
    "「失陪。」",
    "他問「在嗎」就走了。",
    "她喊「等等」",
    "他低聲道「走」",
    "「過來。」他說。",
    "「嗯」",
    "他說「好」",
    "他低聲道：「別動」",
    "阿澈問「誰」",
    "小滿回了一句「不要」",
    "他抬起頭「走」",
    "小滿點頭「好」",
    "阿澈看著她「真的嗎」",
    "他丟下一句「走了」就出門。",
    "他說「好」，又補了句「老地方」見。",
    "他伸出手「給我」然後等著。",
    "他忽然「不准走！」地攔住她。",
    "阿澈把「這句話長得超過十個字所以照舊算台詞」說完。",
    "阿澈：「早」",
    "「早」「嗯」",
    "他告訴她「別怕」。",
    // 引號後面直接接著寫動作：還是台詞
    "他湊近她耳邊「別動」手沒鬆開",
    "他把她拉回來「笨蛋」語氣卻是軟的",
    "她點頭「想你」聲音很小",
    "他打斷她「不准」眼神沉下來",
    "他敲了敲桌面「專心」筆尖點在題目上",
    "他按住她「別鬧」這時門開了",
    "他說「好」的時候沒抬頭",
];
const found = (line: string) => [...line.matchAll(/「[^「」]*」/g)].map((m) => quoted.isQuotedReference(line, m.index!, m.index! + m[0].length));

test("判斷：引用", () => { for (const line of REFERENCES) assert.deepEqual(found(line), [true], line); });
test("判斷：台詞", () => { for (const line of SPOKEN) assert.ok(found(line).every((r) => !r), line); });
test("判斷：雙引號、強調記號旁邊", () => {
    for (const line of ['他口中的“老地方”其實很近。', '他口中的"老地方"其實很近。', "他口中的**「老地方」**其實很近。"]) {
        const m = /[「“"][^「」“”"]+[」”"]/.exec(line)!;
        assert.equal(quoted.isQuotedReference(line, m.index, m.index + m[0].length), true, line);
    }
});

const MIXED = "他說「好」，又想起他們的「老地方」。";
const show = (content: string, voice: boolean) => renderToStaticMarkup(createElement(StoryHtmlRenderer, { content, messageId: "m", ...(voice ? { onVoicePlay() {}, voiceCharacter: "阿澈", voiceUser: "小滿" } : {}) }));
const read = (html: string) => html.replace(/<button[\s\S]*?<\/button>/g, "").replace(/<[^>]*>/g, "").trim();
const count = (text: string, part: string) => text.split(part).length - 1;

test("劇情正文：引用不上色、不放播放鍵；台詞照舊；字一個不少", () => {
    for (const voice of [false, true]) {
        for (const line of REFERENCES) {
            const html = show(line, voice);
            assert.ok(!/story-dialogue|story-voice/.test(html), line);
            assert.equal(read(html), line);
        }
        const html = show(MIXED, voice);
        assert.equal(count(html, "story-dialogue"), 1);
        assert.equal(count(html, "story-voice-play="), voice ? 1 : 0);
        assert.equal(read(html), MIXED);
        for (const line of SPOKEN) assert.ok(show(line, voice).includes("story-dialogue"), line);
    }
    const html = show("「走吧。」阿澈指著那塊寫著「休息中」的牌子。「改天。」", true);
    assert.equal(count(html, "story-voice-play="), 2);
    assert.ok(!html.includes(`data-story-voice-text="${encodeURIComponent("休息中")}"`));
});

test("攻略本分段：引用併在旁白裡", () => {
    for (const line of REFERENCES) assert.deepEqual(splitProse(line), [[{ text: line, dialogue: false }]]);
    for (const line of SPOKEN) assert.ok(splitProse(line)[0].some((run) => run.dialogue), line);
    assert.deepEqual(splitProse(MIXED)[0], [{ text: "他說", dialogue: false }, { text: "「好」", dialogue: true }, { text: "，又想起他們的「老地方」。", dialogue: false }]);
    assert.equal(splitProse(MIXED)[0].map((run) => run.text).join(""), MIXED);
});

const mix = (line: string) => { const p = parseMixProse(line)[0]; assert.equal(p.type, "text"); return p.type === "text" ? p.segments : []; };

test("特調正文：引用併在敘述裡，雙引號原樣", () => {
    for (const line of [...REFERENCES, "他口中的“老地方”其實很近。"]) assert.deepEqual(mix(line), [{ type: "narration", text: line }]);
    for (const line of SPOKEN) assert.ok(mix(line).some((s) => s.type === "dialogue"), line);
    assert.deepEqual(mix(MIXED).map((s) => [s.type, s.text]), [["narration", "他說"], ["dialogue", "「好」"], ["narration", "，又想起他們的「老地方」。"]]);
});

test("漫卷選項：引用不拆成台詞", () => {
    assert.deepEqual(splitChoice("走到他們的「秘密基地」"), [{ type: "narration", text: "走到他們的「秘密基地」" }]);
    assert.deepEqual(splitChoice("點頭說「好」"), [{ type: "narration", text: "點頭說" }, { type: "dialogue", text: "好" }]);
    assert.deepEqual(splitChoice("「過來」"), [{ type: "dialogue", text: "過來" }]);
});

test("聊天氣泡：引用不包 <q>，台詞照包", () => {
    const wrap = mountFile("components/chat/message-bubble.tsx", "wrapQuotedDialogue", { "@/lib/quoted-speech": quoted }).out.wrapQuotedDialogue as (t: string) => string;
    for (const line of [...REFERENCES, "他口中的“老地方”其實很近。", '他口中的"老地方"其實很近。']) assert.equal(wrap(line), line);
    assert.equal(wrap(MIXED), "他說<q>「好」</q>，又想起他們的「老地方」。");
    assert.equal(wrap('他說“好”'), "他說<q>“好”</q>");
    for (const line of SPOKEN) { const out = wrap(line); assert.ok(out.includes("<q>"), line); assert.equal(out.replace(/<\/?q>/g, ""), line); }
});

test("巢狀、沒收尾、沒有引號、很長的段落", () => {
    const nested = "他口中的「那間『老』店」其實很近。";
    assert.deepEqual(splitProse(nested), [[{ text: nested, dialogue: false }]]);
    assert.ok(splitProse("「他說『好』。」")[0][0].dialogue);
    for (const text of ["他口中的「老地方其實很近。", "今天風很大，沒有人說話。"]) {
        assert.deepEqual(splitProse(text), [[{ text, dialogue: false }]]);
        assert.deepEqual(mix(text), [{ type: "narration", text }]);
        assert.equal(read(show(text, true)), text);
    }
    const long = "他口中的「老地方」很近，她說「好」".repeat(20000);
    const start = performance.now();
    assert.equal(splitProse(long)[0].map((run) => run.text).join(""), long);
    mix(long);
    assert.ok(performance.now() - start < 1000);
});
