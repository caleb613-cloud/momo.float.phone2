// 設定頁修正：工具箱編輯草稿、參數定義檢查、連線錯誤說明、微信未部署說明、動態圖片範圍。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { explainMcpDiscoverError, mergeDraftIntoList, parameterSchemaProblem, pickMcpOAuthFields } from "../../lib/toolbox-draft";
import { WEIXIN_NEEDS_CLOUD_MESSAGE, weixinNoReplyReason } from "../../lib/weixin-reply-hint";
import { dynamicImageDaysFor, loadDynamicImageRange, saveDynamicImageRange } from "../../lib/dynamic-image-range";

type Item = { id: string; name: string; key?: string; token?: string; updatedAt: number };

const original: Item = { id: "a", name: "舊名", key: "example-key", updatedAt: 1 };

test("草稿沒改：清單原樣回傳", () => {
    const latest = [original];
    assert.equal(mergeDraftIntoList(latest, original, { ...original }, 9), latest);
});

test("存檔只換這一筆、只套用改過的欄位，背景更新的權杖保留", () => {
    const latest: Item[] = [{ ...original, token: "refreshed" }, { id: "b", name: "別人剛改的", updatedAt: 5 }];
    const next = mergeDraftIntoList(latest, original, { ...original, name: "新名" }, 9);
    assert.deepEqual(next, [{ id: "a", name: "新名", key: "example-key", token: "refreshed", updatedAt: 9 }, latest[1]]);
});

test("清掉欄位會生效；這筆已被刪掉就不復活", () => {
    assert.equal(mergeDraftIntoList([original], original, { ...original, key: undefined }, 9)[0].key, undefined);
    assert.deepEqual(mergeDraftIntoList([], original, { ...original, name: "新名" }, 9), []);
});

test("OAuth 欄位只挑授權相關", () => {
    const fields = pickMcpOAuthFields({ id: "m", name: "n", url: "u", enabled: true, createdAt: 1, updatedAt: 1, accessToken: "t" });
    assert.equal(fields.accessToken, "t");
    assert.ok(!("name" in fields) && !("url" in fields));
});

test("AI 參數定義：空白放行，壞掉或不是物件要擋", () => {
    assert.equal(parameterSchemaProblem(""), null);
    assert.equal(parameterSchemaProblem("   "), null);
    assert.equal(parameterSchemaProblem('{"type":"object"}'), null);
    for (const bad of ["{", "abc", "[]", "1", "null", '"x"']) assert.ok(parameterSchemaProblem(bad), bad);
});

test("MCP 連不上改成白話，其他錯誤保留原文", () => {
    for (const raw of ["Failed to fetch", "HTTP 502: fetch failed", "Load failed", "getaddrinfo ENOTFOUND example.invalid", "工具代理請求失敗：Request was cancelled."]) {
        assert.match(explainMcpDiscoverError(raw), /^連不上這個網址/, raw);
    }
    assert.equal(explainMcpDiscoverError("需要 OAuth 授權。"), "需要 OAuth 授權。");
});

test("微信：沒部署雲端、也沒用本機助手才提示", () => {
    assert.equal(weixinNoReplyReason(false, false), WEIXIN_NEEDS_CLOUD_MESSAGE);
    assert.equal(weixinNoReplyReason(true, false), null);
    assert.equal(weixinNoReplyReason(false, true), null);
});

test("動態圖片範圍：沒存過是全部，存了讀得回；不含圖片時不限天數", () => {
    assert.equal(loadDynamicImageRange(), "all");
    saveDynamicImageRange("7d");
    assert.equal(loadDynamicImageRange(), "7d");
    assert.equal(dynamicImageDaysFor("7d", false), 7);
    assert.equal(dynamicImageDaysFor("3d", false), 3);
    assert.equal(dynamicImageDaysFor("7d", true), undefined);
    assert.equal(dynamicImageDaysFor("all", false), undefined);
});
