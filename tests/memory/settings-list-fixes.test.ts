import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { lineListText, parseStripTexts, parseTrimStrings } from "../../lib/line-list";
import { bindingUsageText, describeRegexBindings } from "../../lib/binding-usage";
import { loadBindingConfig, loadWorldBooks, parsePresetFromJson, parseRegexFromJson, saveBindingConfig, saveWorldBooks } from "../../lib/settings-storage";
import { parseOfflineResponse } from "../../lib/chat-offline-storage";
import { deleteWorldBooks, loadWorldBookDeleteRecords, restoreWorldBooks } from "../../lib/worldbook-delete-backup";
import { kvSet } from "../../lib/kv-db";

test("剔除文字：打字中保留換行與頭尾空格，存的是整理後的清單", () => {
    for (const draft of ["甲乙\n", " 甲", "甲 ", "甲乙\n\n丙"]) {
        assert.equal(lineListText(draft, parseStripTexts(draft), parseStripTexts), draft);
    }
    assert.deepEqual(parseStripTexts(" 甲 \n\n丙\n"), ["甲", "丙"]);
});

test("要移除的文字：空格保留，只拿掉空行", () => {
    assert.deepEqual(parseTrimStrings(" aa \n\nbb\n"), [" aa ", "bb"]);
    assert.equal(lineListText("aa\n", ["aa"], parseTrimStrings), "aa\n");
});

test("清單從外面換掉、或離開欄位後，顯示存檔內容", () => {
    assert.equal(lineListText("舊的\n", ["新的", "二"], parseStripTexts), "新的\n二");
    assert.equal(lineListText(null, ["甲"], parseStripTexts), "甲");
});

test("整組匯入正則：匯出有的規則欄位都帶回來", () => {
    const rule = {
        id: "r1", scriptName: "規則", findRegex: "/a/g", replaceString: "b", tags: ["story"], trimStrings: ["x"],
        disabled: true, placement: [1], markdownOnly: true, promptOnly: true, runOnEdit: true, historyOnly: true,
        substituteRegex: 2, minDepth: 1, maxDepth: 3,
    };
    const group = parseRegexFromJson(JSON.stringify({ name: "組", description: "說明", rules: [rule] }));
    assert.deepEqual(group?.rules[0], rule);
    const old = parseRegexFromJson(JSON.stringify({ name: "組", rules: [{ findRegex: "a" }] }));
    assert.equal(old?.rules[0].historyOnly, undefined);
});

test("正則用在哪裡：全域與 App 層都算，沒綁就是空的", () => {
    saveBindingConfig({ globalDefaults: { regexIds: ["g1"] }, appDefaults: { "custom_app:abc": { regexIds: ["g1"] } }, characterBindings: [] });
    assert.equal(bindingUsageText(describeRegexBindings("g1")), "用在：全域預設、所有角色的自訂 App");
    assert.deepEqual(describeRegexBindings("g2"), []);
});

test("用在哪裡的文字：沒有綁定、超過三個", () => {
    assert.equal(bindingUsageText([]), "目前沒有角色在用，到「API 套用規則」勾選後才會生效");
    assert.equal(bindingUsageText(["全域預設", "甲", "乙"]), "用在：全域預設、甲、乙");
    assert.equal(bindingUsageText(["全域預設", "甲", "乙", "丙"]), "用在：全域預設、甲、乙等 4 處");
});

test("刪單本世界書：可復原；備份寫不進去就不刪", async () => {
    saveWorldBooks([{ id: "solo", name: "單本", createdAt: 1, updatedAt: 1, entries: [] }] as never);
    saveBindingConfig({ globalDefaults: { worldBookIds: ["solo"] }, characterBindings: [] });
    await assert.rejects(deleteWorldBooks(["solo"], async () => { throw new Error("滿了"); }));
    assert.equal(loadWorldBooks().length, 1);
    const { record } = await deleteWorldBooks(["solo"], async (key, value) => { kvSet(key, value); });
    assert.equal(loadWorldBooks().length, 0);
    assert.equal(loadWorldBookDeleteRecords().at(-1)?.id, record?.id);
    restoreWorldBooks(record!.id);
    assert.deepEqual(loadWorldBooks().map(book => book.id), ["solo"]);
    assert.deepEqual(loadBindingConfig().globalDefaults.worldBookIds, ["solo"]);
});

test("標籤欄位清空：照空字串保存，讀取時用預設字", () => {
    const preset = parsePresetFromJson(JSON.stringify({ name: "預設", prompts: [], story_summary_tag: "", thinking_tag: "", online_thinking_tag: "" }));
    assert.equal(preset?.story_summary_tag, "");
    assert.equal(preset?.thinking_tag, "");
    assert.equal(preset?.online_thinking_tag, "");
    assert.equal(parseOfflineResponse("<summary>重點</summary>", "").summaryTag, "summary");
});
