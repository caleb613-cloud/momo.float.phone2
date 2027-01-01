// 感情不是買賣的例外、身高體重的數字、小劇場和同一段的重複：每個範圍真的送出去的那份都有、只送一次。假模型，不打 API
import { newChar } from "./helpers/memory-kit";
import test, { afterEach, before } from "node:test";
import assert from "node:assert/strict";
import * as chat from "../../lib/chat-storage";
import * as settings from "../../lib/settings-storage";
import * as map from "../../lib/map-rpg-engine";
import * as maps from "../../lib/map-storage";
import * as mix from "../../lib/mixology/engine";
import * as cellar from "../../lib/mixology/storage";
import * as official from "../../lib/mixology/builtin";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { assembleGroupPromptPayload, assemblePromptPayload } from "../../lib/llm-prompt-assembler";
import { buildDreamStoryMessages, newDreamStory } from "../../lib/dream-story";
import { generateDream } from "../../lib/dream-theatre";
import { writeFutureLetter } from "../../lib/future-letters";
import { BODY_NUMBERS_RULE, PLAIN_TALK_RULE } from "../../lib/plain-talk";
import { lastAsides, usedPhrasesNote } from "../../lib/story-continuity";
import { generateStoryCompletion } from "../../lib/story-engine";

type Any = any;
const times = (text: string, part: string) => text.split(part).length - 1;
const joined = (messages: Any[]) => messages.map(m => String(m.content)).join("\n\n");
let id = "", other = "", sent = "";
before(() => {
  ({ id } = newChar({ name: "周遠", persona: "修船的人。話少。", personality: "嘴硬心軟。" })); other = `${id}b`;
  const him = loadCharacters().find(item => item.id === id)!;
  saveCharacters([him, { ...him, id: other, name: "林澄", persona: "開麵攤。" }]);
  settings.saveUserIdentities([{ id: "me", name: "小滿", gender: "女" } as Any]);
  settings.saveBindingConfig({ ...settings.loadBindingConfig(), globalDefaults: { apiConfigId: "api1", userIdentityId: "me" } });
  globalThis.fetch = (async (_url: string, init: { body: string }) => { sent = joined(JSON.parse(init.body).messages); return new Response(JSON.stringify({ choices: [{ message: { content: "好" }, finish_reason: "stop" }] }), { status: 200 }); }) as never;
});
afterEach(() => { const { houseProse: _off, ...rest } = chat.loadChatAppSettings() as Any; chat.saveChatAppSettings(rest); maps.saveDMPrompts({} as Any); });
const off = () => chat.saveChatAppSettings({ ...chat.loadChatAppSettings(), houseProse: false });
/** 真的跑一次產生，留下送出去的整包；假回覆讀不出東西沒關係 */
const caught = async (run: () => Promise<unknown>) => { sent = ""; await run().catch(() => null); assert.ok(sent, "沒有送出"); return sent; };

const ctx = { worldLore: "老村", currentLocation: "磨坊", eventType: "talk", eventBrief: "磨坊有怪聲", companionNames: ["周遠"], companionIds: [id], recentJournal: ["隊伍到了磨坊"], keyChoices: ["推開門"], gameTime: "清晨", playerName: "小滿", npcName: "許和", npcPersonality: "話少", director: { mainArc: { currentStage: 0, stageResults: [] }, keyItems: [], keyNpcsMet: ["許和"], worldChanges: [], plantedClues: [] }, dmDossier: { hiddenTruth: "封印", npcSecrets: { 許和: "後裔" }, foreshadowing: ["符文"], plotTwist: "背叛", endgame: "摧毀" }, mainQuestSynopsis: "封印", mainQuestStages: [{ brief: "找碎片" }, { brief: "找線索" }] } as Any;
const api = () => settings.loadApiConfigs()[0];
const rpg = async () => ({
  scene: await caught(() => map.dmScene(ctx, api())), resolve: await caught(() => map.resolveRound(ctx, [{ speaker: "小滿", speech: "走吧", action: "推開門" }] as Any, api())), ending: await caught(() => map.generateEnding(ctx, api())),
  world: await caught(() => map.generateWorldSkeleton("海邊的老村", ["周遠"], api(), { region_count: "3" })), mate: joined((await map.previewAdventureCompanionPromptPayload(id, [{ type: "narration", text: "門半開著。" }] as Any)).messages),
});
const OFFICIAL = { base: [{ materialId: "mix_builtin_base" }], glass: [{ materialId: "mix_builtin_glass" }], checklist: [{ materialId: "mix_builtin_checklist" }] };
function glass(slots: Any): string {
  const card = { id: "card", kind: "character", name: "周遠", charName: "周遠", persona: "修船的人", profile: "修船的人", content: "修船的人", openings: ["「進來吧。」他說。"], tags: [], createdAt: 1, updatedAt: 1 };
  for (const item of [card, official.createBuiltinBase(), official.createBuiltinGlass(), official.createBuiltinChecklist(), { ...card, id: "tk", kind: "ticket", name: "心情卡", contract: "心情：一句", renderHtml: "<b></b>" }, { ...card, id: "ec", kind: "encore", name: "幕後", contract: "幕後：一句", renderHtml: "<i></i>" }, { ...card, id: "mine", kind: "base", name: "我的", content: official.createBuiltinBase().content.split("\n").map(line => `${line}我加的。`).join("\n") }]) cellar.saveMixMaterial(item as Any);
  return joined(mix.previewMixPrompt(mix.startMixSession({ id: "r", name: "杯", createdAt: 1, updatedAt: 1, slots: { character: [{ materialId: "card" }], ...slots } } as Any, { userName: "小滿" }).id, "今天風很大").messages);
}


const OLD = "劇情本身就是交易", NEW = "使用者或劇本寫明這段是付錢、僱用或交易（只有角色自己在前文這樣講，不算寫明）";
const ONCE = (text: string, where: string) => {
  assert.equal(times(text, PLAIN_TALK_RULE), 1, `${where}：感情不是買賣`);
  assert.equal(times(text, NEW), 1, where); assert.equal(times(text, OLD), 0, where);
  assert.equal(times(text, BODY_NUMBERS_RULE), 1, `${where}：身高體重`);
};
test("規則本身：換掉舊例外、其他例外照舊、詞補齊，一條禁止都沒少", () => {
  assert.ok(PLAIN_TALK_RULE.includes(NEW) && !PLAIN_TALK_RULE.includes(OLD));
  for (const word of ["算帳", "記帳", "欠我的", "先欠著", "討回來", "連本帶利", "收利息", "敲詐", "勒索", "虧本", "划算", "穩賺不賠", "回本", "交易", "酬勞", "雇主", "合約到期", "結算"]) assert.ok(PLAIN_TALK_RULE.split("\n")[1].includes(word), word);
  for (const kept of ["真的在談錢、買東西、轉帳、工作報酬、記帳", "角色設定寫明是角色的口頭禪", "使用者主動用這個玩笑"]) assert.ok(PLAIN_TALK_RULE.includes(kept), kept);
});

const solo: Record<string, string[]> = { 私聊: ["chat", "text"], 他主動: ["chat", "text", "followup"], 語音: ["chat", "voice"], 視訊: ["chat", "video"], 線下: ["chat", "offline"], 劇情: ["story"], 漫卷: ["vn"], 共創聊天: ["cocreate"], 共創寫作: ["cocreate", "write"], 日記: ["diary", "entries"], 專訪: ["interview_magazine", "answer"], 冒險同伴: ["adventure"], 黑市小劇場: ["black_market_theater"] };
const groups: Record<string, string[]> = { 群聊: ["group_chat"], 群聊語音: ["group_chat", "voice"], 群聊線下: ["group_chat", "offline"], 圍觀群: ["group_chat", "spectator"] };
const user = (content: string) => [{ id: "u1", sessionId: "s", role: "user", content, status: "sent", createdAt: new Date().toISOString() }];
for (const house of ["開", "關"]) test(`內建文風${house}：每個範圍送出的都有這兩條，各一次`, async () => {
  if (house === "關") off();
  for (const said of ["我付錢請你假扮男友", "我們今天假裝情侶"]) {
    for (const [where, appTags] of Object.entries(solo)) ONCE(joined(assemblePromptPayload({ character: { id: "c1", name: "周遠", persona: "修船的人" }, history: user(said), preset: createBuiltinPreset(), regexes: [], userName: "小滿", appId: appTags[0], appTags } as Any)), where);
    for (const [where, appTags] of Object.entries(groups)) ONCE(joined(assembleGroupPromptPayload({ members: [], history: user(said), preset: createBuiltinPreset(), regexes: [], userName: "小滿", groupName: "群", appTags } as Any)), where);
  }
  const { scene, resolve, ending, mate } = await rpg();
  ONCE(scene, "地圖開場"); ONCE(resolve, "地圖回合"); ONCE(ending, "地圖結局"); ONCE(mate, "地圖同伴");
  ONCE(glass(OFFICIAL), "調酒");
  ONCE(await caught(() => writeFutureLetter(id)), "信");
  ONCE(await caught(() => generateDream(id)), "夢境小劇場");
  for (const action of [{ kind: "continue" }, { kind: "wake" }]) ONCE(joined(buildDreamStoryMessages({ name: "周遠", userName: "小滿", realWorld: "", wakeReality: "" } as Any, { ...newDreamStory(id, "海邊"), turns: [{ role: "char", text: "他在海邊等。", at: 1 }] } as Any, action as Any)), `夢境 ${action.kind}`);
});

const names = { char: "阿澈", user: "小滿" };
const PLAY = (text: string) => `<content>他坐下。</content><story_theater><style>.a{color:red}</style><div class="a">${text}</div></story_theater><summary>坐下</summary>`;
test("小劇場：最近兩次各取一小段，標籤和樣式不算；沒寫過就不列", () => {
  const raws = [PLAY("賣魚的說他們遲早成一對。"), PLAY("隔壁阿姨說這兩人眼神不對勁，菜都忘了秤。"), "<content>他起身。</content>", PLAY("隔壁阿姨又說這兩人眼神不對勁，連菜都忘了秤，一條街都在傳這件事，傳到後來連巷口修鞋的都知道了。")];
  const got = lastAsides(raws);
  assert.equal(got.length, 2); assert.match(got[0], /^隔壁阿姨說這兩人/); assert.match(got[1], /^隔壁阿姨又說/);
  for (const text of got) { assert.ok(text.length <= 36); assert.doesNotMatch(text, /[<>{}]/); }
  assert.deepEqual(lastAsides(["<content>他起身。</content>", "<think>寫個 <story_theater>範例在這裡喔</story_theater></think><content>好</content>"]), []);
  const note = usedPhrasesNote({ texts: ["他坐下。"], names, asides: got });
  assert.match(note, /^【前文用過，禁止再用】/); assert.ok(note.includes(got[0]) && note.includes(got[1]));
  assert.equal(usedPhrasesNote({ texts: ["他坐下。"], names }), "");
});
test("小劇場：真的送出去的那份列在【前文用過】裡，只有一次；整份小劇場照舊不送", async () => {
  const at = (i: number) => new Date(1.7e12 + i * 60_000).toISOString();
  const history = [["user", "早"], ["assistant", PLAY("隔壁阿姨說這兩人眼神不對勁。")], ["user", "嗯"], ["assistant", PLAY("修鞋的說他們遲早在一起。")], ["user", "然後"]].map(([role, rawContent], i) => ({ id: `m${i}`, sessionId: "s", role, rawContent, createdAt: at(i) }));
  const text = await caught(() => generateStoryCompletion(id, history as Any));
  assert.equal(times(text, "【前文用過，禁止再用】"), 1);
  assert.equal(times(text, "隔壁阿姨說這兩人眼神不對勁"), 1); assert.equal(times(text, "修鞋的說他們遲早在一起"), 1);
  assert.doesNotMatch(text, /class="a"/);
});

test("同一段自己一直寫的動作也列；東西的名字、只寫一次的不列", () => {
  const T = "他往前一步拉近距離，伸手擋住視線。小滿往後靠。他又拉近距離，掌心再次擋住視線。窗外下雨，客廳沙發很舊。他把外套丟在客廳沙發。";
  const note = usedPhrasesNote({ texts: ["第一段在講海。", T], names });
  assert.match(note, /拉近距離/); assert.match(note, /擋住視線/); assert.doesNotMatch(note, /沙發|下雨/);
  assert.equal(usedPhrasesNote({ texts: ["他拉近距離。小滿抬頭。外面起風了。"], names }), "");
  assert.equal(usedPhrasesNote({ texts: [T, "他去開門。", "他坐下喝水。"], names }), "", "隔了兩段就不再列");
});
