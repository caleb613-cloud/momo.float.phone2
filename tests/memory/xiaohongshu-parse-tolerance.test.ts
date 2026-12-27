// 小紅書：模型回覆被截斷、標題加粗、多客套話、欄名自己一行時，照樣讀得到
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { parseXiaohongshuNpcDmReply } from "../../lib/xiaohongshu-engine";

const read = (raw: string) => parseXiaohongshuNpcDmReply(raw).messages.join("|");
const F = "```";

test("最後只剩半截標記時丟掉", () => {
    assert.equal(read("#私信1\n[內容]你好\n[內"), "你好");
    assert.equal(read("#私信1\n[內容]你好\n#"), "你好");
});
test("標題或欄名加粗照樣讀得到，內文的粗體不當標題", () => {
    assert.equal(read("**#私信1**\n**[內容]**你好"), "你好");
    assert.equal(read("**私信1**\n[內容]你好\n**私信2**\n[內容]在嗎"), "你好|在嗎");
    assert.match(read("#私信1\n[內容]你好\n**重點**"), /重點/);
});
test("程式碼框外的客套話不接進內容", () => {
    assert.equal(read(`${F}\n#私信1\n[內容]你好\n${F}\n希望你喜歡！`), "你好");
});
test("欄名自己一行，內容在下一行", () => {
    assert.equal(read("#私信1\n[內容]\n你好"), "你好");
});
