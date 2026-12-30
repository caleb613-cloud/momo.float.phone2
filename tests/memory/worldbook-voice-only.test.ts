// 世界書「只限語音」：會唸出聲音的地方才讀得到，打字讀不到；跟著主回覆送的註明只用在語音條，送雲端的拿掉。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { entryInScenes, sanitizeWorldBookScenes, scenesForTags, toggleScene } from "../../lib/worldbook-scenes";
import { buildVoiceBookNote, isVoiceBookNote } from "../../lib/voice-books";
import { assemblePromptPayload } from "../../lib/llm-prompt-assembler";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { parseWorldBookFromJson } from "../../lib/settings-storage";
import type { WorldBookScene } from "../../lib/settings-types";

const TAGS: Record<string, string[]> = { 私聊: ["chat", "text"], 語音: ["chat", "voice"], 視訊: ["chat", "video"], 主動: ["chat", "text", "followup"], 線下: ["chat", "text", "offline"], 群聊: ["group_chat", "text"], 群聊語音: ["group_chat", "voice"], 群聊線下: ["group_chat", "offline"], 劇情: ["story"], 日記: ["diary"] };
const where = (scenes?: WorldBookScene[]) => Object.entries(TAGS).filter(([, tags]) => entryInScenes({ scenes }, scenesForTags(tags))).map(([name]) => name);
const ALL: WorldBookScene[] = ["private", "proactive", "group", "offline", "other_apps"];

test("場合：只限語音只在通話和語音條；跟只限打字一起勾是兩邊都用；沒設定的照舊", () => {
    assert.deepEqual(where(["voice"]), ["語音", "視訊", "群聊語音"]);
    assert.deepEqual(where([...ALL, "voice"]), ["語音", "視訊", "群聊語音"]);
    assert.deepEqual(where(["group", "voice"]), ["群聊語音"]);
    assert.deepEqual(where(["typing", "voice"]), ["私聊", "語音", "視訊", "主動", "群聊", "群聊語音"]);
    assert.deepEqual(where([...ALL, "typing", "voice"]), where(undefined).filter(name => name !== ""));
    assert.deepEqual(where(undefined), Object.keys(TAGS)); assert.equal(entryInScenes({ scenes: ["voice", "memory"] }, ["memory"]), false);
});

test("點按鈕：勾只限語音會取消用不到的場合；亮著的都真的有用", () => {
    assert.deepEqual(toggleScene(ALL, "voice"), ["private", "proactive", "group", "voice"]);
    assert.deepEqual(toggleScene(["private", "voice"], "offline"), ["private", "offline"]);
    assert.deepEqual(toggleScene([...ALL, "typing"], "voice"), [...ALL, "typing", "voice"]);
    assert.deepEqual(toggleScene([...ALL, "typing", "voice"], "typing"), ["private", "proactive", "group", "voice"]);
    assert.deepEqual(toggleScene(["group"], "group"), []);
});

const entry = (content: string, over = {}): any => ({ uid: content, key: "", content, comment: "", constant: true, disable: false, position: "after_char", insertion_order: 50, scenes: ["voice"], ...over });
const book = (id: string, entries: any[], over = {}): any => ({ id, name: id, entries, createdAt: "", updatedAt: "", ...over });
const who = (name: string): any => ({ id: name, name, persona: "寡言", tags: [] });
const history: any[] = [{ id: "1", sessionId: "s", role: "user", content: "今天下雨", status: "sent", createdAt: "2026-12-30T00:00:00Z" }];

test("真的組出來的提示詞：打字、線下、劇情沒有；通話和重說語音條有一份，外加不准拉長那句", () => {
    const text = (tags: string[]) => assemblePromptPayload({ character: who("周遠"), history, preset: createBuiltinPreset(), worldBooks: [book("v", [entry("{{char}}換氣輕一點。")])], regexes: [], userIdentity: null, appId: tags[0], appTags: tags } as never).map((m: any) => String(m.content)).join("\n");
    const count = (all: string, part: string) => all.split(part).length - 1;
    for (const name of ["私聊", "主動", "線下", "劇情"]) { const all = text(TAGS[name]); assert.deepEqual([count(all, "換氣輕一點"), count(all, "禁止因此把話拉長")], [0, 0], name); }
    for (const name of ["語音", "視訊"]) { const all = text(TAGS[name]); assert.deepEqual([count(all, "周遠換氣輕一點。"), count(all, "禁止因此把話拉長")], [1, 1], name); }
});

test("跟主回覆一起送的那段：註明只用在語音條；關鍵字、停用、場合照算；沒有就空的", () => {
    const books = [book("v", [entry("{{char}}停一下。"), entry("下雨聲音低。", { constant: false, key: "下雨" }), entry("沒提到。", { constant: false, key: "颱風" }), entry("關掉的。", { disable: true }), entry("只在群聊。", { scenes: ["group", "voice"] }), entry("兩邊都用。", { scenes: ["typing", "voice"] }), entry("一般。", { scenes: undefined })])];
    const note = buildVoiceBookNote([{ character: who("周遠"), worldBooks: books }], { place: "proactive", history });
    assert.ok(note.includes("周遠停一下。") && note.includes("下雨聲音低。"));
    for (const no of ["沒提到。", "關掉的。", "只在群聊。", "兩邊都用。", "一般。"]) assert.ok(!note.includes(no), no);
    assert.ok(isVoiceBookNote({ content: note })); assert.doesNotMatch(note, /例如|比如/);
    assert.equal(buildVoiceBookNote([{ character: who("周遠"), worldBooks: [book("x", [entry("一般。", { scenes: undefined })])] }], { place: "group", history }), "");
    const group = buildVoiceBookNote([{ character: who("周遠"), worldBooks: [book("g", [entry("慢一點。")])] }, { character: who("阿澈"), worldBooks: [book("g", [entry("慢一點。")]), book("h", [entry("只有他。")])] }], { place: "group", history, named: true });
    assert.equal(group.split("慢一點。").length - 1, 1); assert.ok(group.includes('name="周遠、阿澈"') && group.includes('name="阿澈"'));
    if (process.env.SHOW) process.stdout.write(`${group}\n`);
});

test("匯入、清理都留著 voice", () => {
    assert.deepEqual(sanitizeWorldBookScenes(["voice", "亂寫"]), ["voice"]);
    assert.deepEqual(parseWorldBookFromJson(JSON.stringify({ name: "語音", entries: [{ content: "慢一點。", constant: true, scenes: ["voice"] }] }))!.entries[0].scenes, ["voice"]);
});
