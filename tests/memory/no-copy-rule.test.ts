// 日記寫法、備忘錄不抄日記：看真正送出去的內容（假 API）
import "./helpers/env";
import "./helpers/fake-idb";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { CHAR, CHAR_NAME, setupStoryMeet } from "./helpers/story-meet-setup";
import { textOf, type Captured } from "./helpers/her-setup";
import { NO_COPY_RULE, wantsNoCopy } from "../../lib/no-copy-rule";
import { TONE_RULE } from "../../lib/tone-rule-text";
import { saveAppStyle } from "../../lib/app-styles";
import { saveLengthLimit } from "../../lib/length-limits";

const sink: Captured[] = [];
const run = async (fn: () => Promise<unknown>) => {
  sink.length = 0;
  await fn().catch(() => undefined);
  assert.equal(sink.length, 1, "只送一次");
  return sink[0].messages.map(textOf).join("\n");
};
const times = (text: string, part: string) => text.split(part).length - 1;

before(async () => {
  await setupStoryMeet(sink);
  const d = await import("../../lib/diary-entry-storage");
  const at = new Date(Date.now() - 3 * 3600_000).toISOString();
  d.saveDiaryEntries([{ id: "d1", characterId: CHAR, characterName: CHAR_NAME, title: "收傘的人", dateLabel: "", mood: "", weather: "", tags: [], body: "傘還在滴水，我先把鑰匙掛好。", blocks: [{ type: "paragraph", text: "傘還在滴水，我先把鑰匙掛好。" }], trigger: "manual", createdAt: at, updatedAt: at }] as never);
});

test("備忘錄：帶得到日記，禁止照抄的規則和口氣規則各一次，實用為主", async () => {
  const { generateCheckPhoneNotes, generateCheckPhoneEmail } = await import("../../lib/checkphone-engine");
  const text = await run(() => generateCheckPhoneNotes(CHAR));
  assert.match(text, /收傘的人/);
  assert.equal(times(text, NO_COPY_RULE), 1);
  assert.equal(times(text, TONE_RULE), 1);
  assert.match(text, /整體以真的手機備忘為主/);
  assert.match(text, /同一件事日記已經寫過，備忘錄就不再寫感想/);
  assert.match(text, /生成 5 到 9 條備忘錄/);
  assert.equal(times(await run(() => generateCheckPhoneEmail(CHAR)), NO_COPY_RULE), 1);
});

test("日記：兩種寫法都有共同那段；自己設的字數在後面；規則各一次", async () => {
  const { generateDiaryEntryForCharacter } = await import("../../lib/diary-entry-engine");
  for (const [id, own] of [["jot", /禁止只剩兩三句/], ["earnest", /其中一件寫得深一點/]] as const) {
    saveAppStyle("diary", CHAR, id);
    const text = await run(() => generateDiaryEntryForCharacter(CHAR, []));
    assert.match(text, own);
    assert.match(text, /禁止整篇只有段落在講同一件事；禁止為了湊花樣硬塞；禁止編沒發生過的事/);
    assert.match(text, /大約 150 到 400 字/);
    assert.equal(times(text, NO_COPY_RULE), 1);
    assert.equal(times(text, TONE_RULE), 1);
  }
  saveLengthLimit("diary", { minChars: 600, maxChars: 900 });
  const text = await run(() => generateDiaryEntryForCharacter(CHAR, []));
  assert.ok(text.indexOf("600") > text.indexOf("【寫法："));
  saveLengthLimit("diary", {});
});

test("寫新內容的才加：朋友圈貼文、小紅書貼文、便籤有；留言、回覆、私聊、群聊沒有", () => {
  for (const tags of [["checkphone", "manifest"], ["checkphone", "notes"], ["diary", "entries"], ["diary", "notewall"], ["moments", "post"], ["xiaohongshu", "activity"]]) assert.ok(wantsNoCopy(tags), tags.join());
  for (const tags of [["chat", "text"], ["group_chat"], ["diary", "notewall_reply"], ["moments", "comment"], ["moments", "reply"], ["xiaohongshu", "comment"], ["story"], ["calendar"]]) assert.ok(!wantsNoCopy(tags), tags.join());
});
