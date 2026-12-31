// 警告框、檔案欄位：樣子在一處，各頁不自己調位置；複製音色一次只送一個
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Alert } from "../../components/ui/feedback";
import { FileField, MiddleName } from "../../components/ui/file-field";
import { clearUnseenClone, isVoiceCloning, noteUnseenClone, runVoiceClone, unseenClone } from "../../lib/voice-clone-lock";

(globalThis as Record<string, unknown>).React = React;
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(`${dir}/${e.name}`) : e.name.endsWith(".tsx") ? [`${dir}/${e.name}`] : []);

test("警告框自己帶圖示和一行字高的容器，沒有哪一頁再自己放圖示或調位置", () => {
    const html = renderToStaticMarkup(h(Alert, { variant: "danger", title: "標題", children: "內容" }));
    assert.match(html, /class="ui-alert" data-variant="danger"><span class="ui-line-icon"/); assert.match(html, /<strong>標題<\/strong>內容/);
    for (const file of files("components")) {
        const code = readFileSync(file, "utf8");
        if (!file.endsWith("ui/feedback.tsx")) assert.doesNotMatch(code, /className="ui-alert/, file);
        for (const [block] of code.matchAll(/<Alert\b[\s\S]*?<\/Alert>/g)) assert.doesNotMatch(block, /<(AlertCircle|AlertTriangle|Info|Check) size/, file);
        assert.doesNotMatch(code, /<(AlertCircle|AlertTriangle|TriangleAlert|Info|ShieldAlert) [^>]*(mt-0\.5|mt-\[2px\])/, file);
    }
});

test("檔案欄：顯示「選擇檔案」或檔名，長檔名省略中間、副檔名看得到，原生欄位和格式限制還在", () => {
    const empty = renderToStaticMarkup(h(FileField, { file: null, onPick() { }, label: "音訊樣本", accept: ".mp3" }));
    assert.match(empty, /選擇檔案<\/span>/); assert.match(empty, /<input type="file" accept="\.mp3" aria-label="音訊樣本：選擇檔案"/);
    const name = "很長很長很長很長的錄音檔名稱第一版.m4a", html = renderToStaticMarkup(h(MiddleName, { name }));
    assert.match(html, /<span>稱第一版|<span>.{4}\.m4a<\/span>/u); assert.equal(html.replace(/<[^>]+>/g, ""), name);
    assert.ok(readFileSync("components/settings/voice-settings.tsx", "utf8").includes('accept="audio/mpeg,audio/mp3,audio/mp4,audio/x-m4a,audio/wav,.mp3,.m4a,.wav"'));
});

test("複製音色：還在送的時候再送一次不會執行；失敗後放開；人不在時複製好的記得住", async () => {
    let sent = 0, done = () => { };
    const first = runVoiceClone(() => { sent++; return new Promise<void>(resolve => { done = resolve; }); });
    assert.equal(isVoiceCloning(), true); assert.equal(await runVoiceClone(async () => { sent++; }), false); assert.equal(sent, 1);
    done(); assert.equal(await first, true); assert.equal(isVoiceCloning(), false);
    await assert.rejects(runVoiceClone(async () => { throw new Error("x"); })); assert.equal(isVoiceCloning(), false);
    noteUnseenClone("a", "v1"); assert.equal(unseenClone("a"), "v1"); clearUnseenClone("a"); assert.equal(unseenClone("a"), undefined);
});
