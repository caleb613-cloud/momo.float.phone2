// 打到一半的內容：離開畫面再回來還在；每本作品、每條劇情各記各的；送出（清空）後不留。
import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { readPageDraft, usePageDraft, writePageDraft } from "../../lib/use-page-draft";

const NONE: string[] = [];

test("草稿：各記各的，清空後不留", () => {
    writePageDraft("cocreate:a", "寫到一半");
    writePageDraft("vn:a:0:pending", ["先排好的一句"]);
    assert.equal(readPageDraft<string>("cocreate:a", ""), "寫到一半");
    assert.equal(readPageDraft<string>("cocreate:b", ""), "", "換一本作品不會帶過去");
    assert.deepEqual(readPageDraft("vn:a:0:pending", NONE), ["先排好的一句"]);
    writePageDraft("cocreate:a", "");
    writePageDraft("vn:a:0:pending", []);
    assert.equal(readPageDraft<string>("cocreate:a", ""), "");
    assert.equal(readPageDraft("vn:a:0:pending", NONE), NONE);
});

test("草稿：輸入區重新掛載時直接帶回原本的字", () => {
    writePageDraft("story:s1", "我把傘收起來");
    const Box = ({ id }: { id: string }) => {
        const [value] = usePageDraft<string>(`story:${id}`, "");
        return createElement("p", null, value);
    };
    assert.match(renderToString(createElement(Box, { id: "s1" })), /我把傘收起來/);
    assert.doesNotMatch(renderToString(createElement(Box, { id: "s2" })), /我把傘收起來/);
    writePageDraft("story:s1", "");
});
