// 「網頁搜尋」的說明會送給模型、程式庫也公開：例子只用空格子，不放真的帳號；舊安裝存下的說明也要換掉
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { loadRestTools, saveRestTools } from "../../lib/tool-storage";

test("說明裡沒有帳號 ID；舊安裝存著的舊說明換成新的，開關照她的", () => {
    const find = () => loadRestTools().find(tool => tool.id === "builtin_web_search")!;
    const fresh = find();
    saveRestTools([{ ...fresh, description: "舊說明，例如「小紅書 abcde123」", enabled: false }]);
    for (const tool of [fresh, find()]) assert.doesNotMatch(`${tool.description}${tool.parameterSchema}`, /[A-Za-z]{3,}\d{2,}/);
    assert.equal(find().description, fresh.description);
    assert.equal(find().enabled, false);
});
