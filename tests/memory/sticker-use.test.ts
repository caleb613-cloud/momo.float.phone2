// 表情包：他知道平常就能用、寫的名字差一點也對得到、管理頁看得出沒給誰用和該改名的。
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import * as chat from "../../lib/chat-storage";
import { addStickerByUrlToPack, createStickerPack, findCustomStickerByName, loadStickerPacks, needsBetterName, togglePackAssignment } from "../../lib/custom-sticker-storage";
import { generateGroupRawCompletion } from "../../lib/group-chat-engine";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { parseAIResponse } from "../../lib/rich-message-parser";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadPresets, savePresets } from "../../lib/settings-storage";
import { isKnownStickerLabel } from "../../lib/sticker-data";
import { listStickerNames } from "../../lib/sticker-rule";

const give = (characterId: string, ...names: string[]) => { const pack = createStickerPack("貓"); for (const name of names) addStickerByUrlToPack(pack.id, name, `https://x.test/${encodeURIComponent(name)}.png`); togglePackAssignment(pack.id, characterId); return pack.id; };
const talk = (sid: string) => ["在嗎", "在", "今天好累"].map((content, i) => ({ id: `m${i}`, sessionId: sid, role: i % 2 ? "assistant" : "user", content, status: "sent", createdAt: new Date(Date.now() - (9 - i) * 60_000).toISOString() }));
const times = (text: string, part: string) => text.split(part).length - 1;
const send = async (sid: string, appTags = ["chat", "text"], options: object = {}) => (await buildChatPromptMessages(chat.loadChatSessions().find(s => s.id === sid)!, talk(sid) as never, { appTags, noLiveLocation: true, ...options } as never)).llmMessages.map(m => String(m.content)).join("\n");
const RULE = "平常聊天就能用，不是特別場合才發";
const withChatFormat = async (content: string, run: () => Promise<void>) => { const before = loadPresets(); savePresets(before.map(p => p.builtIn ? { ...p, prompts: p.prompts.map(item => item.identifier === "chat_output_format" ? { ...item, content } : item) } : p)); try { await run(); } finally { savePresets(before); } };

test("私聊、追發有指派才說能用；沒指派、通話、線下都不出現；該有的分寸都在", async () => {
  const { id, sid } = newChar({ name: "阿澈" }); assert.equal(times(await send(sid), RULE), 0, "沒指派");
  give(id, "小貓疑惑", "加油");
  for (const [tags, options] of [[["chat", "text"], {}], [["chat", "text", "followup"], { followUpCount: 1 }], [["chat", "text", "idle_wake"], { timedWakeElapsedMinutes: 180 }]] as const) {
    const text = await send(sid, [...tags], options); assert.equal(times(text, RULE), 1, tags.join("/")); assert.ok(text.length - text.indexOf(RULE) < 1000, "靠近最後");
    for (const part of [/可以只發圖不配字/, /剛發過就先不要/, /個性不會用的人就不用/, /難過、吵架、認真談事時，禁止拿表情包來敷衍/, /不得自創任何表情包/]) assert.match(text, part);
    assert.equal(times(text, "小貓疑惑，加油"), 1, "清單只給一次");
  }
  for (const tags of [["chat", "voice"], ["chat", "offline"]]) assert.equal(times(await send(sid, tags), RULE), 0, tags.join("/"));
});

test("改過聊天格式、舊出廠格式都收得到；格式裡沒有清單才補清單", async () => {
  const { id, sid } = newChar(); give(id, "小貓疑惑", "加油");
  await withChatFormat("<chat_output_format>\n我自己寫的格式，想說什麼就說。\n</chat_output_format>", async () => { const text = await send(sid); assert.equal(times(text, RULE), 1); assert.match(text, /\[表情包:名稱\][^\n]*清單：小貓疑惑，加油。/); });
  const now = createBuiltinPreset().prompts.find(p => p.identifier === "chat_output_format")!.content;
  await withChatFormat(`${now}\n我加的一行`, async () => { const text = await send(sid); assert.equal(times(text, RULE), 1); assert.doesNotMatch(text, /清單：小貓疑惑/); });
});

test("群聊：只提有指派的成員；都沒有就不出現；群通話沒有", async () => {
  const { id } = newChar({ name: "阿澈" }), other = `${id}b`; saveCharacters([...loadCharacters(), { ...loadCharacters()[0], id: other, name: "林澄" }]);
  const gid = chat.createGroupSession("倉庫群", [id, other]).id, group = chat.loadChatSessions().find(s => s.id === gid)!, real = globalThis.fetch; let sent = "";
  globalThis.fetch = (async (url: string, init: { body: string }) => { sent ||= init.body; return real(url, init as never); }) as never; setModel(() => "[阿澈]: 好");
  const run = async (kind: string) => { sent = ""; await generateGroupRawCompletion(group, talk(gid) as never, { appTags: ["group_chat", kind] } as never).catch(() => undefined); return sent; };
  try {
    assert.equal(times(await run("text"), RULE), 0); give(id, "小貓疑惑");
    const text = await run("text"); assert.equal(times(text, RULE), 1); assert.match(text, /- 阿澈有自己的表情包/); assert.equal(times(text, "阿澈：小貓疑惑"), 1);
    assert.equal(times(await run("voice"), RULE), 0);
  } finally { globalThis.fetch = real; }
});

test("他寫的標記差一點也認得；單獨一張、夾在字中間都不會不見", () => {
  const read = (text: string) => parseAIResponse(text, [], { splitLines: true }).parts.map(part => part.mediaType ? `<${part.mediaData?.label}>` : part.content);
  for (const text of ["[表情包:小貓疑惑]", "［表情包：小貓疑惑］", "【表情包:小貓疑惑】", "[ 表情包 : 小貓疑惑 ]", "`[表情包:小貓疑惑]`", "**[表情包:小貓疑惑]**", "[好感度:50]\n[內心]想一下[/內心]\n[表情包:小貓疑惑]"]) assert.deepEqual(read(text), ["<小貓疑惑>"], text);
  assert.deepEqual(read("好喔\n\n[表情包:小貓疑惑]\n\n先忙"), ["好喔", "<小貓疑惑>", "先忙"]);
  assert.deepEqual(read("[表情包:笑死[1]][表情包:【可愛】貓]"), ["<笑死[1]>", "<【可愛】貓>"]);
  assert.deepEqual(read("[表情包:100]"), ["<100>"]); assert.deepEqual(read("他說【表情】很重要"), ["他說【表情】很重要"]);
});

test("名字只差空白、標點、全半形、簡繁、副檔名：對得到圖，也不會被當成無效丟掉；真的不同的不亂配", () => {
  const { id } = newChar(); give(id, "小貓疑惑", "OK！", "表情1", "表情2");
  for (const [said, name] of [["小貓 疑惑", "小貓疑惑"], ["「小貓疑惑」", "小貓疑惑"], ["小猫疑惑", "小貓疑惑"], ["小貓疑惑.png", "小貓疑惑"], ["ＯＫ", "OK！"], ["ok!", "OK！"], ["表情2", "表情2"]]) { assert.equal(findCustomStickerByName(id, said)?.name, name, said); assert.ok(isKnownStickerLabel(said, [id]), said); }
  for (const said of ["小貓", "表情3", "！", ""]) { assert.equal(findCustomStickerByName(id, said), undefined, said); }
});

test("清單：名字自己有逗號就包起來；空的、重複的不列。該改名的看得出來，看得懂的不煩她", () => {
  assert.equal(listStickerNames(["貓", " 貓 ", "", "加油"]), "貓，加油"); assert.equal(listStickerNames(["好，走", "貓"]), "「好，走」「貓」");
  for (const name of ["IMG_1234", "微信图片_20260101", "mmexport1700000000", "Screenshot 2026-01-02 at 3.04.05", "螢幕截圖 2026-01-02", "表情1", "表情包 (3)", "1", "貓.png", "3f2a9c1b7d", "a]b", "download (1)"]) assert.ok(needsBetterName(name), name);
  for (const name of ["小貓疑惑", "加油！", "OK", "happy cat", "哈哈哈", "123木頭人", "😀", "笑死[1]", "love2024", "cat_happy_01", "おはよう", "???"]) assert.ok(!needsBetterName(name), name);
  assert.ok(loadStickerPacks().length > 0);
});

test("圖集的淺色樣式不蓋掉選中的角色按鈕", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../../styles/chat-sticker-art.css", import.meta.url), "utf8");
    assert.doesNotMatch(css, /\.ui-chip\s*\{/, "沒排除選中的，指派給誰就看不出來");
    assert.match(css, /\.ui-chip:not\(\[data-selected\]\)\s*\{/);
});
