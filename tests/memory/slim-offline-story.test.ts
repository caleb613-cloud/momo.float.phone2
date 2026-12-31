// 線下、劇情：內建文風和「這一輪的寫法」講同一件事的只留一份，留在最後那段；一條都沒少、改過的行不動、她關掉時照舊。
// 對照表 docs/slim-talk/offline-story.md 由同一份清單（lib/prompt-fold.ts）產生。真的組出整包來看，不打真的 API。
import { newChar } from "./helpers/memory-kit";
import test, { afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as chat from "../../lib/chat-storage";
import * as settings from "../../lib/settings-storage";
import * as storage from "../../lib/story-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { previewStoryPromptPayload } from "../../lib/story-engine";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { houseProse, PROSE_DEFAULTS, saveProse } from "../../lib/house-prose";
import { FOLD_IN_PLACE, FOLD_TO_TURN, shippedLine, TURN_BANS_HEAD } from "../../lib/prompt-fold";
import { tidyOfflineMessages } from "../../lib/prompt-once";
import { ACTION_TEXT, BRISK_TEXT, INNER_TEXT } from "../../lib/style-texts";
import { LONG_TURN_LINES } from "../../lib/writing-habits";

type Any = any;
type Kind = "私聊線下" | "群聊線下" | "圍觀" | "劇情" | "劇情多人";
const KINDS: Kind[] = ["私聊線下", "群聊線下", "圍觀", "劇情", "劇情多人"];
const times = (text: string, part: string) => text.split(part).length - 1;
let id = "", other = "", sid = "";
before(() => {
  ({ id, sid } = newChar({ name: "周遠", persona: "修船的人。話少。", personality: "嘴硬心軟。" })); other = `${id}b`;
  const him = loadCharacters().find(item => item.id === id)!;
  saveCharacters([him, { ...him, id: other, name: "林澄", persona: "開麵攤。" }]);
  settings.saveUserIdentities([{ id: "me", name: "小滿", gender: "女" } as Any]);
  settings.saveBindingConfig({ ...settings.loadBindingConfig(), globalDefaults: { apiConfigId: "api1", userIdentityId: "me" } });
});
afterEach(() => { const { houseProse: _off, houseProseText: _text, ...rest } = chat.loadChatAppSettings(); chat.saveChatAppSettings(rest); });
async function pack(kind: Kind, style = "inner"): Promise<string> {
  const base = { unreadCount: 0, isPinned: false, updatedAt: "", offlineStyle: style };
  const solo = { ...base, id: sid, contactId: id, isGroup: false }, group = { ...base, id: `g${kind}`, contactId: `group:g${kind}`, isGroup: true, groupName: "河堤小隊", participantIds: [id, other], isSpectator: kind === "圍觀" };
  chat.saveChatSessions([solo, group] as Any);
  const talk = ["我走到碼頭", "<content>周遠把傘收起來。</content>\n<summary>躲雨。</summary>", "我把圍巾遞給他"].map((content, i) => ({ id: `t${i}`, sessionId: sid, role: i % 2 ? "assistant" : "user", content, status: "sent", createdAt: new Date(Date.now() - (9 - i) * 60_000).toISOString() }));
  let messages: Any[];
  if (kind === "私聊線下") messages = (await buildChatPromptMessages(solo as Any, talk as Any, { appTags: ["chat", "offline"], noLiveLocation: true } as Any)).llmMessages;
  else if (kind === "群聊線下" || kind === "圍觀") messages = (await previewGroupPromptRequestSnapshot(group as Any, talk as Any, { appTags: ["group_chat", "offline", ...(kind === "圍觀" ? ["spectator"] : [])] } as Any)).messages as Any[];
  else {
    const cast = kind === "劇情多人" ? [id, other] : [id];
    const session = storage.createOrGetStorySession(id, { ownerType: cast.length > 1 ? "group" : "single", ownerId: cast.length > 1 ? "duo" : id, participantIds: cast } as Any);
    storage.updateStorySession(session.id, { participantIds: cast, settings: { activeProseStyleSchemeId: `style-novel-${style}` } } as Any);
    messages = (await previewStoryPromptPayload(id, talk.map(m => ({ id: m.id, sessionId: session.id, role: m.role, rawContent: m.content, createdAt: m.createdAt })) as Any)).messages as Any[];
  }
  return messages.filter(m => m.role === "system").map(m => String(m.content)).join("\n\n");
}

/** 一句話拆成一小段一小段，前面的「禁止、也、或」不看 */
const bits = (text: string) => text.split(/[，。；：、／\n]/).map(bit => bit.replace(/^[-\s]*(?:也|或|並)?(?:禁止|都禁止)?(?:也)?/, "").trim()).filter(bit => bit.length > 1);
/** 說法換過、意思一樣的：[原本, 現在] */
const REWORDED: Record<string, string> = {
  "敘述和對白都一樣": "敘述和對白都一律禁止", "每一條一律禁止": "下面每一條", "角色卡和世界書寫明的說法除外": "角色卡、世界書明寫了不同說法或做法時，只有那一條照它們", "【禁用 AI 腔】敘述和對白都一樣": "【禁用 AI 腔】下面每一條，敘述和對白都一律禁止",
  "【敘事與收尾】範圍和例外跟【禁用 AI 腔】一樣": "【禁用 AI 腔】下面每一條", "情緒翻湧這類讓抽象的東西自己動起來的句子": "讓抽象的東西自己動起來的句子：沉默蔓延、情緒翻湧", "替他解說心事的旁白": "旁白替他解說心事", "旁白解釋動機": "解釋動機", "宣誓收尾": "宣誓、好不好、行不行收尾", "用好不好": "好不好",
  "平常收尾禁止擺出等對方回話的樣子": "平常收尾擺出等對方回話的樣子", "對白禁止像說明書": "對白像說明書", "情緒濃的時候禁止過度解說": "情緒濃的時候過度解說", "老子": "包括老子", "角色卡沒寫就禁止用": "給角色加設定沒有的自稱", "套霸總": "套霸總、高冷、深情的樣板", "深情的通用樣板": "深情的樣板",
  "每次都是同一種反應": "每次同一種反應", "代寫使用者的想法": "表情、想法或決定", "決定和沒說過的話": "或小滿沒說", "替使用者回答": "禁止替小滿寫台詞", "大陸用語": "禁止大陸用語", "角色的職業": "前文點過的職業", "「無奈」禁止當套話用": "當套話用的「無奈」", "「神經」禁止當套話用": "當套話用的「神經」",
  "敘述禁止用初戀臉": "敘述用初戀臉", "敘述裡禁止用湊出來的四字詞形容動作": "敘述裡用湊出來的四字詞形容動作", "旁白和對白都禁止一直強調自己或彼此是成年人": "旁白和對白一直強調自己或彼此是成年人", "「不是……而是……」": "先否定再翻轉的句子：不是……，而是……",
  "「沒有……也沒有……」這類連著否定（「不A不B」套話也算）": "「不A不B」套話也算", "「最": "更／最／真正", "令人……的是……」": "令人……的是……", "居然硬轉": "居然硬做轉折", "瞳孔一縮這類現成反應": "用現成的身體反應", "旁白替角色的情緒下註解": "替情緒下註解", "段尾點題或昇華": "在段尾補一句點題、昇華",
  "表態承諾收尾": "習慣性用表態、承諾", "先捧場或簽收": "捧場再回應", "對白解釋自己的動機": "把前因後果和自己的動機解釋一遍", "同一層意思換句話講": "把同一層意思換句話講", "數對方喊了幾聲或傳了幾則": "對方喊了幾聲或傳了幾則", "外貌特徵又拿出來寫": "過去的創傷又拿出來寫",
  "下面這些毛病前文出現過也停用": "前文出現過也停用", "寫成另一個人": "寫久了變成另一個人", "每次都照總說": "每段都照總說", "草草道歉或一秒變溫柔": "草草道歉、一秒變溫柔",
};
test("原本內建文風和每輪那段的每一句，整包裡都還在（說法換過的列在這裡）", async () => {
  for (const kind of KINDS) for (const style of ["inner", "action"]) {
    const text = await pack(kind, style), missing: string[] = [];
    const was = [houseProse("story", [], { canReply: kind !== "圍觀", noThoughts: style === "action" }), ...LONG_TURN_LINES].join("\n");
    for (const bit of bits(was)) if (!text.includes(bit) && !(REWORDED[bit] && text.includes(REWORDED[bit])) && !(kind === "圍觀" && /使用者/.test(bit))) missing.push(bit);
    assert.deepEqual([...new Set(missing)], [], `${kind}・${style}`);
  }
});

test("搬到最後那段的，整包只有一份；簡短版不再另外送", async () => {
  for (const kind of KINDS) {
    const text = await pack(kind), turn = text.slice(text.indexOf("### 這一輪的寫法"));
    assert.equal(times(text, TURN_BANS_HEAD), 1, kind);
    for (const { start, to, brief } of FOLD_TO_TURN) {
      assert.ok(shippedLine(start), `出廠沒有這一行了：${start}`);
      assert.equal(times(text, shippedLine(start)!), 0, `${kind} 前面還有：${start}`);
      assert.equal(times(turn, to), 1, `${kind} 最後那段少了：${start}`); assert.equal(times(text, to), 1, kind);
      if (brief && !to.includes(brief)) assert.equal(times(text, brief), 0, `${kind} 簡短版還在：${brief}`);
    }
    for (const { start } of FOLD_IN_PLACE) assert.ok(shippedLine(start), `出廠沒有這一行了：${start}`);
    assert.match(turn, /同一種身體反應換說法一直寫（真的有變化才再寫；不同的反應、情緒一路加重都可以）、拿對方說過的同一個詞反覆念。/, "只有每輪那段才有的照留");
    assert.doesNotMatch(text, /【(?:禁用 AI 腔|敘事與收尾)】[^\n]*\n【/, "搬空的標題不留");
  }
});

test("「禁止、不要、不得」比原本少三成以上；內心、動作、輕快、預設各自的寫法一字不動", async () => {
  const was: Record<Kind, number> = { 私聊線下: 159, 群聊線下: 167, 圍觀: 164, 劇情: 184, 劇情多人: 185 };
  for (const kind of KINDS) { const now = ((await pack(kind)).match(/禁止|不要|不得/g) ?? []).length; assert.ok(now <= was[kind] * 0.7, `${kind} ${now}`); }
  const by = { inner: INNER_TEXT, action: ACTION_TEXT, brisk: BRISK_TEXT };
  for (const [style, words] of Object.entries(by)) for (const [name, other] of Object.entries(by)) assert.equal(times(await pack("私聊線下", style), other), name === style ? 1 : 0, `${style} ${words.slice(0, 6)}`);
  const plain = await pack("私聊線下", "plain");
  for (const words of Object.values(by)) assert.equal(times(plain, words), 0);
  for (const kind of ["私聊線下", "劇情"] as const) { const text = await pack(kind); assert.match(text, /第三人稱/); assert.doesNotMatch(text, /大約 15 個字/); }
  assert.match(plain, /1000 字左右是起點，不是上限/);
});

test("她改過、刪掉的行不動，那一條照送簡短版；整份關掉時最後那段照原本", async () => {
  const flip = shippedLine("- 禁止先否定再翻轉的句子")!, mine = `${flip}我加的`;
  saveProse("common", PROSE_DEFAULTS.common.replace(flip, mine));
  let text = await pack("私聊線下");
  assert.equal(times(text, mine), 1); assert.match(text, /- 「不是……而是……」、同一種身體反應/); assert.match(text, /【禁用 AI 腔】敘述和對白都一樣/, "她的行還在，標題就留著");
  saveProse("common", PROSE_DEFAULTS.common.replace(`${flip}\n`, ""));
  text = await pack("劇情"); assert.match(text, /- 「不是……而是……」、同一種身體反應/);
  chat.saveChatAppSettings({ ...chat.loadChatAppSettings(), houseProse: false });
  for (const kind of KINDS) { text = await pack(kind); for (const line of LONG_TURN_LINES.slice(1, 3)) assert.equal(times(text, line), 1, kind); assert.equal(times(text, TURN_BANS_HEAD), 0); }
});

test("她的世界書裡有一模一樣的行：書的不動，內建那一行照常合併", () => {
  const flip = shippedLine("- 禁止先否定再翻轉的句子")!, book = `我的書\n${flip}\n尾巴`;
  const messages = [{ role: "system", content: book }, { role: "system", content: `${book}\n\n${houseProse("story")}\n\n${flip}` }, { role: "system", content: ["### 這一輪的寫法（線下）", ...LONG_TURN_LINES].join("\n") }];
  tidyOfflineMessages(messages as never, { char: "周遠", user: "小滿" });
  assert.equal(messages[0].content, book); assert.ok(messages[1].content.startsWith(`${book}\n\n`) && messages[1].content.endsWith(`\n\n${flip}`));
  assert.equal(times(messages[1].content, flip), 2); assert.ok(messages[2].content.includes(FOLD_TO_TURN[0].to));
});

test("對照表跟清單是同一份", () => {
  const doc = readFileSync(new URL("../../docs/slim-talk/offline-story.md", import.meta.url), "utf8");
  for (const { to } of FOLD_TO_TURN) assert.ok(doc.includes(to.split("\n")[0]), to.slice(0, 20));
  for (const { to } of FOLD_IN_PLACE) assert.ok(doc.includes(to.slice(2)), to.slice(0, 20));
});
