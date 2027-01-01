// 小紅書、行事曆、地圖冒險、獨家特調送給模型的規則整理：每條禁止都還在、同一件事只講一次、她改過的和她自己做的材料一個字都不動。純字串，不打 API。
// 對照表 fixtures/apps-tidy-map.json 跟 docs/qa/prompt-tidy/ 的 xiaohongshu.md、calendar.md、adventure.md、mixology.md 是同一份。
import { newChar } from "./helpers/memory-kit";
import test, { afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as chat from "../../lib/chat-storage";
import * as settings from "../../lib/settings-storage";
import * as calendar from "../../lib/calendar-engine";
import * as map from "../../lib/map-rpg-engine";
import * as maps from "../../lib/map-storage";
import * as mix from "../../lib/mixology/engine";
import * as cellar from "../../lib/mixology/storage";
import * as official from "../../lib/mixology/builtin";
import * as xhs from "../../lib/xiaohongshu-engine";
import * as xhsStore from "../../lib/xiaohongshu-storage";
import * as xhsTypes from "../../lib/xiaohongshu-types";
import { buildBatchMessages, planScheduleBatches } from "../../lib/calendar-batch";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { houseProse, titledProse } from "../../lib/house-prose";
import { PLAIN_TALK_RULE } from "../../lib/plain-talk";
import { tidyCalendarMessages, tidyCompanionMessages, tidyDungeonMaster, tidyMixSystem, tidyNetizenPrompt, tidyWorldGen, tidyXiaohongshuMessages } from "../../lib/prompt-once-apps";
import { TONE_RULE } from "../../lib/tone-rule-text";

type Any = any;
const times = (text: string, part: string) => text.split(part).length - 1;
const joined = (messages: Any[]) => messages.map(m => String(m.content)).join("\n\n");
const names = { char: "周遠", user: "小滿" }, SET = xhsTypes.DEFAULT_XIAOHONGSHU_SETTINGS;
let id = "", other = "", sent = "", note: Any, comment: Any;
before(() => {
  ({ id } = newChar({ name: "周遠", persona: "修船的人。話少。", personality: "嘴硬心軟。" })); other = `${id}b`;
  const him = loadCharacters().find(item => item.id === id)!;
  saveCharacters([him, { ...him, id: other, name: "林澄", persona: "開麵攤。" }]);
  settings.saveUserIdentities([{ id: "me", name: "小滿", gender: "女" } as Any]);
  settings.saveBindingConfig({ ...settings.loadBindingConfig(), globalDefaults: { apiConfigId: "api1", userIdentityId: "me" } });
  const at = new Date(Date.now() - 6e5).toISOString();
  comment = { id: "c1", noteId: "n1", authorType: "user", authorName: "小滿日記", text: "@周遠 你看", createdAt: at, likeCount: 0 };
  note = xhsStore.normalizeXiaohongshuNote({ id: "n1", type: "post", source: "user", authorId: "user", authorName: "小滿日記", title: "碼頭的傍晚", body: "今天風很大。", tags: ["碼頭"], comments: [{ ...comment, id: "c0", authorType: "npc", authorName: "路過的貓", text: "好美" }, comment], createdAt: at, updatedAt: at } as Any);
  globalThis.fetch = (async (_url: string, init: { body: string }) => { sent = joined(JSON.parse(init.body).messages); return new Response(JSON.stringify({ choices: [{ message: { content: "好" }, finish_reason: "stop" }] }), { status: 200 }); }) as never;
});
afterEach(() => { const { houseProse: _off, ...rest } = chat.loadChatAppSettings() as Any; chat.saveChatAppSettings(rest); maps.saveDMPrompts({} as Any); });
const off = () => chat.saveChatAppSettings({ ...chat.loadChatAppSettings(), houseProse: false });
/** 真的跑一次產生，留下送出去的整包；假回覆讀不出東西沒關係 */
const caught = async (run: () => Promise<unknown>) => { sent = ""; await run().catch(() => null); assert.ok(sent, "沒有送出"); return sent; };

const role = async (mode: "activity" | "reaction" | "comment" | "mention") => joined((await xhs.previewXiaohongshuPromptPayload(id, mode, [note], SET)).messages);
const follow = (on: boolean) => { const state = xhsStore.loadXiaohongshuState() as Any; xhsStore.saveXiaohongshuState({ ...state, socialGraph: { ...state.socialGraph, followers: on ? [{ type: "character", id, name: "周遠" }] : [] } }); };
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
const day = (dates: string[]) => calendar.buildCalendarTriggerInstruction("周遠", dates, { recentLines: [], threads: [], userName: "小滿" } as Any);

type Row = { when: string; old: string; keys: string[] };
const rows = JSON.parse(readFileSync(new URL("./fixtures/apps-tidy-map.json", import.meta.url), "utf8")) as Row[];
test("原本每一條都有去處：對照表的關鍵字真的在送出去的整包裡", async () => {
  follow(false);
  const [activity, reaction, reply, mention] = [await role("activity"), await role("reaction"), await role("comment"), await role("mention")];
  follow(true); const known = [await role("reaction"), await role("comment"), await role("mention")]; follow(false);
  const feed = await caught(() => xhs.generateXiaohongshuNpcFeed(SET, [], "", "小滿日記")), hers = await caught(() => xhs.generateXiaohongshuNpcReactionForUserPost(note, SET)), back = await caught(() => xhs.generateXiaohongshuNpcReplyToUserComment(note, comment, SET)), more = await caught(() => xhs.generateXiaohongshuNpcMoreComments(note, SET));
  const dm = await caught(() => xhs.generateXiaohongshuNpcDmReply({ threadName: "路過的貓", userName: "小滿日記", latestUserText: "你好", settings: SET, messages: [] }));
  const week = await caught(() => calendar.generateWeeklyCalendarSchedule("character", id, calendar.getCurrentWeekStart())), today = await caught(() => calendar.generateTodayCalendarSchedule("character", id));
  const many = joined(planScheduleBatches([id, other], "2099-01-05").flatMap(plan => buildBatchMessages(plan, "2099-01-05")));
  const preset = joined((await calendar.previewCalendarPromptPayload("character", id, "2099-01-05")).messages), one = day(["2099-01-05"]), days = day(["2099-01-05", "2099-01-06"]);
  const run = await rpg(), full = glass({ ...OFFICIAL, ticket: [{ materialId: "tk" }], encore: [{ materialId: "ec" }] }); off(); const plain = glass(OFFICIAL);
  const texts: Record<string, string[]> = {
    "小紅書・活動": [activity], "小紅書・看筆記": [reaction, known[0]], "小紅書・回覆": [reply, mention, known[1], known[2]], "小紅書・沒關注": [reaction, reply, mention], "小紅書・有關注": known, "小紅書・被@": [mention],
    "網友・首頁": [feed], "網友・看她的筆記": [hers], "網友・其他": [back, more], "網友・更多": [more], "網友・私訊": [dm],
    行事曆: [preset, week, today], "行事曆・多天": [preset, days], "行事曆・一天": [today, one], "行事曆・多人": [many], 行事曆全部: [week, today, many],
    "冒險・主持": [run.scene, run.resolve], "冒險・旁白": [run.scene], "冒險・裁定": [run.resolve], "冒險・結局": [run.ending], "冒險・建世界": [run.world], "冒險・隊友": [run.mate], 特調: [full], "特調・全裝": [full], "特調・關文風": [plain],
  };
  assert.ok(rows.length > 40);
  for (const { when, old, keys } of rows) for (const key of keys) { assert.ok(texts[when]?.length, when); for (const text of texts[when]) assert.ok(text.includes(key), `${when}：${old.slice(0, 24)} 少了「${key}」`); }
  // 定案的各一次、一字不差
  for (const text of Object.values(texts).flat().filter(text => text !== many && text !== one && text !== days && !texts.行事曆.includes(text) && text !== run.world)) { assert.equal(times(text, PLAIN_TALK_RULE), 1); assert.equal(times(text, TONE_RULE), 1); }
});

test("同一件事只講一次；打架的只剩一邊；內建文風一字不差", async () => {
  const count = (text: string, what: Record<string, RegExp>) => { for (const [name, rx] of Object.entries(what)) assert.ok((text.match(rx) ?? []).length <= 1, `${name} ${(text.match(rx) ?? []).join("／")}`); };
  follow(false);
  for (const mode of ["reaction", "comment", "mention"] as const) count(await role(mode), { 裝熟: /裝熟/g, 語氣關係狀態: /當下狀態/g, 像真實評論: /像真實(?:小紅書)?評論|像隨手一打的真實評論/g, 互相搭話: /互相搭話/g });
  assert.doesNotMatch(await role("reaction"), /已有記憶判斷是否熟悉/);
  const run = await rpg();
  for (const text of [run.scene, run.resolve, run.ending]) { assert.equal(times(text, titledProse(houseProse("base"))), 1); count(text, { 稱呼她: /不要[寫用]"你"或"你們"/g, 全隊: /"隊伍"[或、]"眾人"/g, 打轉: /原地打轉|原地轉圈|劇情停滯/g, 替成員說話: /不替(?:任何|隊伍)成員說話/g }); }
  assert.doesNotMatch(run.scene + run.resolve, /隨機選隊伍中一個人/); assert.doesNotMatch(run.world, /personality欄位/); count(run.world, { 五到八句: /5-8 ?句/g });
  // 核對只核對這一杯真的有的
  const none = glass(OFFICIAL), full = glass({ ...OFFICIAL, ticket: [{ materialId: "tk" }], encore: [{ materialId: "ec" }] });
  assert.doesNotMatch(none, /\[狀態列\]|\[小劇場\]/); assert.match(none, /- 正文符合「正文輸出要求」。/);
  count(full, { 沒有開場白: /沒有開場白就用第三人稱/g }); assert.equal(times(full, titledProse(houseProse("base"))), 1);
  const text = day(["2099-01-05", "2099-01-06"]); count(text, { 每天一樣: /不要每天一樣|不要每天同一套|重複吃同樣/g, 打算: /只寫他打算做什麼/g });
});

test("冒險主線到關鍵節點就推：三種節奏都不再數輪數；她自己寫的主持人提示詞照舊", async () => {
  const want = { relaxed: "敘事節奏：悠閒（多展開日常互動、支線、角色關係，不急著推主線。充分展開劇情和角色關係再推進）", normal: "敘事節奏：適中（平衡推進和探索）", fast: "敘事節奏：緊湊（積極推進主線，每個場景都往前趕）" };
  for (const [pacing, line] of Object.entries(want)) for (const run of [() => map.dmScene({ ...ctx, pacing }, api()), () => map.resolveRound({ ...ctx, pacing }, [{ speaker: "小滿", speech: "走吧", action: "" }] as Any, api())]) {
    const text = await caught(run);
    assert.ok(text.includes(line), pacing); assert.doesNotMatch(text, /輪互動/); assert.match(text, /advance=true[^\n]*關鍵[^\n]*設為true/);
  }
  maps.saveDMPrompts({ scene: "你是我寫的主持人。" } as Any);
  assert.match(await caught(() => map.dmScene(ctx, api())), /每個主線階段經過10-12輪互動後再設advance=true/);
});

test("她改過的行、她自己做的材料原樣送；別處沒講的就照送", async () => {
  // 每一行都加了字，就一行都不換
  const mine = (text: string) => text.split("\n").map(line => (line.trim() ? `${line}我加的。` : line)).join("\n");
  const factory = settings.loadPresets().find(preset => preset.builtIn)!.prompts.filter((entry: Any) => /xiaohongshu|calendar_plan|adventure/.test(entry.identifier)).map((entry: Any) => mine(String(entry.content).split("{{char}}").join("周遠").split("{{user}}").join("小滿"))) as string[];
  assert.ok(factory.length >= 6);
  for (const text of factory) for (const tidy of [tidyXiaohongshuMessages, tidyCalendarMessages, tidyCompanionMessages]) { const box = [{ role: "system", content: text }]; tidy(box, names); assert.equal(box[0].content, text); }
  for (const text of [SET.npcFeedPrompt, SET.npcUserPostReactionPrompt, SET.npcCommentReplyPrompt, SET.npcMoreCommentsPrompt, SET.npcDmReplyPrompt].map(item => mine(item!))) assert.equal(tidyNetizenPrompt(text), text);
  assert.equal(tidyWorldGen(mine(map.DEFAULT_WORLD_GEN_PROMPT)), mine(map.DEFAULT_WORLD_GEN_PROMPT));
  // 她自己寫的主持人提示詞：原樣送，現況那段的稱呼、不替人說話、擲骰整段照送
  maps.saveDMPrompts({ scene: "你是我寫的主持人。" } as Any); const text = await caught(() => map.dmScene(ctx, api()));
  for (const part of ["你是我寫的主持人。", "指代使用者都必須寫\"小滿\"，不要寫\"你\"或\"你們\"；其餘成員也用名字。不替任何成員說話。需要指代全隊時寫\"隊伍\"或\"眾人\"。", "系統會隨機選隊伍中一個人擲骰", "用第三人稱記錄（用 小滿 而不是\"我\"或\"你\"）"]) assert.ok(text.includes(part), part);
  assert.equal(tidyDungeonMaster(mine(map.DEFAULT_DM_RESOLVE_PROMPT), "").system, mine(map.DEFAULT_DM_RESOLVE_PROMPT));
  // 特調：改過的基底留著，杯型那句人稱就照送
  const cup = glass({ ...OFFICIAL, base: [{ materialId: "mine" }] });
  assert.ok(cup.includes("不重複已說過的內容。我加的。") && cup.includes("敘述的人稱照開場白、整局不換（沒有開場白就用第三人稱）"));
  assert.equal(tidyMixSystem("- 只有我自己寫的材料", names), "- 只有我自己寫的材料");
  // 設定頁和酒櫃看到的出廠字沒變
  assert.ok(official.createBuiltinGlass().content.includes("沒有開場白就用第三人稱") && official.createBuiltinChecklist().content.includes("任何一輪都不能缺") && map.DEFAULT_DM_SCENE_PROMPT.includes("原地轉圈"));
});
