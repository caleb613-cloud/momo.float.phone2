// 夢境送給模型的規則整理：每條禁止都還在、同一件事只講一次、選了哪種只送那種、原本打架的不再打架。
// 對照表 fixtures/dream-tidy-map.json 跟 docs/qa/prompt-tidy/dreams.md 是同一份。假回覆，不打真的 API。
import { newChar } from "./helpers/memory-kit";
import test, { afterEach, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadChatAppSettings, saveChatAppSettings } from "../../lib/chat-storage";
import { generateDream } from "../../lib/dream-theatre";
import { buildDreamStoryMessages, newDreamStory, type DreamStory, type DreamStoryAction, type DreamStoryTurn } from "../../lib/dream-story";
import { houseProse, PROSE_DEFAULTS, saveProse } from "../../lib/house-prose";
import { saveLengthLimit } from "../../lib/length-limits";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { FOLD_TO_TURN } from "../../lib/prompt-fold";
import { LONG_TURN_LINES } from "../../lib/writing-habits";

type Msg = { role: string; content: string };
const all = (messages: Msg[]) => messages.map(m => m.content).join("\n");
const times = (text: string, part: string) => text.split(part).length - 1;
const he: DreamStoryTurn[] = [{ role: "char", text: "周遠推開門，海水停在門檻外面。", at: 1 }];
const limit = (on: boolean) => saveLengthLimit("dream", on ? { minChars: 1000, maxChars: 3000 } : {});
const reset = () => { const { houseProse: _off, houseProseText: _text, ...rest } = loadChatAppSettings(); saveChatAppSettings(rest); limit(false); };
afterEach(reset);

function build(over: Partial<DreamStory> = {}, action: DreamStoryAction = { kind: "continue" }): Msg[] {
  const { direction: _d, shadow: _s, oddness: _o, cast: _c, ...blank } = newDreamStory("nobody", "", "inner", false);
  const story = { ...blank, turns: he, direction: "absurd", oddness: "wild", ...over } as DreamStory;
  const character = { id: "nobody", name: "周遠", persona: "修船的人。話少。", personality: "" };
  return buildDreamStoryMessages({ name: "周遠", userName: "小滿", realWorld: "", character, identityLines: [], chatUse: story.direction === "memory" ? "memory" : undefined, wakeReality: "### 你醒來的此刻" } as never, story, action);
}
const USER: DreamStoryAction = { kind: "user", text: "我走過去" }, START: DreamStoryAction = { kind: "start" };
const PLAN = {
  稀奇: { direction: "absurd", oddness: "wild" }, 一處: { direction: "offkey", oddness: "one" }, 正常: { direction: "world", oddness: "plain" },
  回憶: { direction: "memory", oddness: "plain" }, 主題: { seed: "燈塔守夜人", direction: undefined, oddness: undefined }, 舊的: { direction: undefined, oddness: undefined },
} as const;
const styles = ["inner", "action", "hazy"] as const;
/** 夢還在進行的每一種：多怪 × 內心動作 × 開場、她寫、繼續、斷掉接著寫 */
const STEPS: Array<[string, Partial<DreamStory>, DreamStoryAction]> = [["開場", { turns: [] }, START], ["送出", {}, USER], ["繼續", {}, { kind: "continue" }], ["接著寫", { turns: [{ ...he[0], cut: "length" }] }, { kind: "resume" }]];
const DREAMS = Object.entries(PLAN).flatMap(([plan, drawn]) => styles.flatMap(style => STEPS.map(([step, over, action]) => ({
  name: `${plan}・${style}・${step}`, plan, style, step, make: (more: Partial<DreamStory> = {}) => build({ ...drawn, style, ...over, ...more }, action),
}))));

async function peek(t: TestContext, style: typeof styles[number]): Promise<Msg[]> {
  const { id } = newChar({ name: "周遠", persona: "修船的人。話少。" });
  saveUserIdentities([{ id: "u", name: "小滿", persona: "" }] as never);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "u" } });
  let sent: Msg[] = [];
  t.mock.method(globalThis, "fetch", async (_u: unknown, init?: { body?: string }) => {
    sent = JSON.parse(String(init?.body)).messages;
    return new Response(JSON.stringify({ choices: [{ message: { content: `【字幕】一。\n【字幕】二。\n【字幕】三。\n【醒來】空｜忘了\n【醒來後】\n${"他坐起來喝了半杯水。".repeat(10)}` }, finish_reason: "stop" }] }), { status: 200 });
  });
  const rolls = [0.1, 0, 0.9, 0.99]; let i = 0;
  t.mock.method(Math, "random", () => rolls[i++] ?? 0.99);
  await generateDream(id, style); t.mock.restoreAll();
  return sent;
}

type Row = { when: string; old: string; to: string; keys: string[] };
const rows = JSON.parse(readFileSync(new URL("./fixtures/dream-tidy-map.json", import.meta.url), "utf8")) as Row[];

test("原本每一條都有去處：對照表的關鍵字真的在送出去的整份裡", async t => {
  const of = (hit: (d: typeof DREAMS[number]) => boolean, more: Partial<DreamStory> = {}) => () => DREAMS.filter(hit).map(d => d.make(more));
  const drawn = (d: typeof DREAMS[number]) => !["主題", "舊的"].includes(d.plan);
  const texts: Record<string, () => Msg[][] | Promise<Msg[][]>> = {
    夢: of(() => true), 不知道: of(() => true), 知道: of(() => true, { aware: true }), 內心: of(d => d.style === "inner"), 動作: of(d => d.style === "action"),
    稀奇: of(d => d.plan === "稀奇" && d.step !== "開場"), 稀奇開場: of(d => d.plan === "稀奇" && d.step === "開場"), 一處: of(d => d.plan === "一處" && d.step !== "開場"), 正常: of(d => d.plan === "正常" && d.step !== "開場"),
    回憶: of(d => d.plan === "回憶"), 主題: of(d => d.plan === "主題"), 開場: of(d => d.step === "開場" && drawn(d)), 送出: of(d => d.step === "送出"), 繼續: of(d => d.step === "繼續" && drawn(d)),
    沒填: () => { limit(false); return DREAMS.map(d => d.make()); }, 醒來: () => styles.map(() => build({}, { kind: "wake" })), 入夢: async () => [await peek(t, "inner")],
    關掉: () => { saveChatAppSettings({ ...loadChatAppSettings(), houseProse: false }); return DREAMS.map(d => d.make()); },
  };
  assert.ok(rows.length > 60);
  for (const when of new Set(rows.map(row => row.when))) {
    reset(); limit(true);
    const sent = (await texts[when]()).map(all);
    assert.ok(sent.length > 0, when);
    for (const { old, keys } of rows.filter(row => row.when === when)) {
      assert.ok(keys.length > 0 && keys.every(key => key.length > 3), old);
      for (const key of keys) for (const text of sent) {
        // 「最近的回憶」本來就圍著聊過的事，不送「禁止拿聊過的事當主題」
        if (/^(?:禁止拿你們聊過的事|記憶裡的事當)/.test(key) && text.includes("【這場夢的方向】最近的回憶")) continue;
        assert.ok(text.includes(key), `${when}：${old.slice(0, 24)} 少了「${key}」`);
      }
    }
  }
});

/** 同一件事的各種說法：整份加起來只能出現一次（內建文風開頭那句「不代寫使用者……都照樣有效」是在指路，不算） */
const ONCE: Record<string, RegExp> = {
  內心: /緊貼他的腦子走/g, 動作: /只寫看得到、聽得到的東西/g, 迷離: /可以忽然跳轉/g, 內心佔一半: /一半左右/g, 真的冒出來的念頭: /冒出來的念頭/g,
  旁白替情緒下註解: /旁白替角色的情緒下註解|旁白替他解說心事、解釋動機、替情緒下註解/g, 旁白解釋情緒: /旁白替他解釋是什麼情緒/g, 不說破: /不說破/g, 兩邊對比: /兩邊對比/g, 猜是不是夢: /是不是夢/g, 旁白不解說: /旁白不跳出來解說/g,
  隱約覺得怪: /隱約覺得/g, 不代寫她: /禁止代寫|不代寫(?!使用者)|不(?:要)?替小滿/g, 禁止替她寫: /禁止替小滿/g, 說停就停: /說停或明顯抗拒|明確說停/g,
  前文寫過也停用: /前文(?:如果)?(?:這樣)?寫錯?過(?:的)?(?:，|也|不|從)[^。\n]{0,12}(?:延續|停用)|毛病前文出現過也停用/g,
  不提聊天紀錄: /「聊天紀錄」/g, 禁止拿聊過的事: /禁止拿你們聊過的事/g, 重演聊天: /把聊天重演/g, 方向: /【這場夢的方向】/g, 中途換掉: /禁止中途換掉/g,
  不合邏輯的事: /禁止(?:硬加)?不合邏輯的事/g, 別的怪事: /別的怪事/g, 文藝腔: /文藝腔/g, 先對一次: /下筆前核對/g, 同一種口氣: /同一種口氣/g, 場景當背景: /只當背景|點綴|退到次要/g, 她的處境: /小滿的處境/g,
};
test("同一件事整份只講一次：每一種多怪、內心動作、每一步，知道是夢和不知道", () => {
  const must = ["猜是不是夢", "不代寫她", "禁止替她寫", "旁白替情緒下註解", "旁白不解說", "說停就停", "前文寫過也停用", "先對一次"];
  for (const filled of [true, false]) for (const aware of [false, true]) {
    limit(filled);
    for (const dream of DREAMS) {
      const text = all(dream.make({ aware }));
      for (const [what, rx] of Object.entries(ONCE)) {
        const said = text.match(rx) ?? [];
        assert.ok(must.includes(what) ? said.length === 1 : said.length <= 1, `${dream.name}：${what} 出現 ${said.length} 次 ${said.join("／")}`);
      }
    }
    const wake = all(build({ aware }, { kind: "wake" }));
    for (const [what, rx] of Object.entries(ONCE)) assert.ok((wake.match(rx) ?? []).length <= 1, `醒來：${what}`);
  }
});

test("入夢：選的寫法、旁白解釋情緒、不提聊天、方向各一次；補寫醒來那次自己帶得齊", async t => {
  for (const style of styles) {
    const text = all(await peek(t, style));
    for (const rx of [/- \*\*(?:內心|動作|迷離跳躍)\*\*：/g, /「聊天紀錄」/g, /把聊天重演/g, /【這場夢的方向】/g, /禁止拿你們聊過的事/g, /禁止不合邏輯的事/g, /「夢裡」/g]) assert.equal(text.match(rx)?.length, 1, `${style} ${rx}`);
    assert.equal(text.match(/旁白替[你他]解釋是什麼情緒/g)?.length ?? 0, style === "inner" ? 1 : 0);
  }
  const { id } = newChar({ name: "周遠" }); const sent: Msg[][] = [];
  t.mock.method(globalThis, "fetch", async (_u: unknown, init?: { body?: string }) => {
    sent.push(JSON.parse(String(init?.body)).messages);
    return new Response(JSON.stringify({ choices: [{ message: { content: sent.length === 1 ? "【字幕】一。\n【字幕】二。\n【字幕】三。\n【醒來】空｜忘了" : "他坐起來喝了半杯水。".repeat(10) }, finish_reason: "stop" }] }), { status: 200 });
  });
  await generateDream(id, "inner");
  assert.equal(sent.length, 2, "次數沒變");
  assert.match(all(sent[1]), /第三人稱[\s\S]*不引用聊天原句，也不提聊天紀錄[\s\S]*用他平常說話的口氣[\s\S]*禁止旁白替他解釋是什麼情緒/);
});

test("聊過的事不當主題：抽了方向的放最後一則，整包只講一次；主題、舊的夢、醒來留在素材那條；最近的回憶不送", () => {
  for (const dream of DREAMS) {
    const messages = dream.make(), text = all(messages), last = messages.at(-1)!.content, short = "- 禁止拿你們聊過的事當主題或情節。", long = "禁止拿你們聊過的事、記憶裡的事當整場的主題或情節（小滿自己寫進夢裡的除外）";
    const where = dream.plan === "回憶" ? "不送" : ["主題", "舊的"].includes(dream.plan) ? "素材" : "最後";
    assert.deepEqual([times(text, short), times(last, short), times(text, long)], where === "最後" ? [1, 1, 0] : [0, 0, where === "素材" ? 1 : 0], dream.name);
    if (where === "最後") assert.ok(messages[0].content.includes("禁止拿記憶裡的事當整場的主題或情節（小滿自己寫進夢裡的除外）"), dream.name);
  }
  assert.equal(times(all(build({}, { kind: "wake" })), "禁止拿你們聊過的事、記憶裡的事當整場的主題或情節"), 1);
});

test("禁止替她決定或說話：字數那句拿掉了，但關掉、清空、改過文風，填不填字數，每一步都還有一條，只講一次", () => {
  const changes = [() => {}, () => saveChatAppSettings({ ...loadChatAppSettings(), houseProse: false }), () => { saveProse("common", ""); saveProse("fiction", ""); }, () => saveProse("fiction", `${PROSE_DEFAULTS.fiction}\n- 我自己加的。`)];
  for (const [i, change] of changes.entries()) for (const filled of [true, false]) {
    reset(); change(); limit(filled);
    for (const dream of DREAMS) assert.equal(times(all(dream.make()), "禁止替小滿寫台詞、動作、表情、想法或決定"), 1, `${i} ${filled} ${dream.name}`);
  }
});

test("選了哪種只送那種：內心動作、多怪、知不知道", () => {
  for (const dream of DREAMS) {
    const text = all(dream.make()), plan = dream.plan === "回憶" ? "正常" : dream.plan;
    assert.doesNotMatch(text, { inner: /只寫看得到|可以忽然跳轉|光影、聲音、溫度、場景裡的物件/, action: /緊貼他的腦子|一半左右|可以忽然跳轉/, hazy: /緊貼他的腦子|一半左右|只寫看得到/ }[dream.style], dream.name);
    const marks: Record<string, RegExp> = { 稀奇: /這場可以不合常理/, 一處: /只有一處不對，從頭到尾/, 正常: /禁止不合邏輯的事/, 主題: /照小滿寫的主題：/, 舊的: /【夢的質感】/ };
    for (const [name, rx] of Object.entries(marks)) assert.equal(rx.test(text), name === plan, `${dream.name} ${name}`);
    // 正常的、照主題的：不叫他覺得怪
    assert.equal(/隱約覺得/.test(text), !["正常", "主題"].includes(plan), dream.name);
    assert.doesNotMatch(text, /心裡有數|知道但不說破/); assert.doesNotMatch(all(dream.make({ aware: true })), /眼前的一切正在發生/);
  }
});

test("原本打架的：各留一邊，或寫清楚各管什麼", () => {
  const inner = all(build()), last = build().at(-1)!.content;
  assert.match(inner, /念頭、動作、神情、對白交織著寫。挑一兩個[\s\S]*場景只當背景，夠交代在哪裡就好/); assert.doesNotMatch(inner, /退到次要|比重少一些/);
  // 怪：可以寫，禁止的只有猜是不是夢，同一句講完；開場的怪留著
  assert.match(last, /推敲這是不是夢，肯定、否定、假設、反問都算；隱約覺得哪裡怪、又說不上來的感覺可以寫/);
  assert.match(build({ turns: [] }, START).at(-1)!.content, /開場就有對不上的地方[\s\S]*隱約覺得哪裡怪、又說不上來的感覺可以寫/);
  // 已經發生的事：只對這場夢的前文
  assert.match(last, /核對角色設定、誰先說了什麼和這場夢前文發生過的事/); assert.doesNotMatch(inner, /說了什麼和已經發生的事/);
});

test("這一輪要照做的都在最後一則；前面那份整場不變，寫到第幾輪都一字不差", () => {
  for (const [name, plan] of Object.entries(PLAN)) for (const style of styles) {
    const sent: Msg[][] = [build({ ...plan, style, turns: [] }, START), build({ ...plan, style }), build({ ...plan, style }, USER)];
    for (const messages of sent) {
      assert.equal(messages[0].content, sent[0][0].content, name);
      for (const part of [{ inner: "- **內心**：", action: "- **動作**：", hazy: "- **迷離跳躍**：" }[style], "不代寫小滿", "是不是夢", "文筆提醒", "這一段照做"]) assert.ok(!messages[0].content.includes(part) && messages.at(-1)!.content.includes(part), `${name} ${part}`);
    }
  }
});

test("醒來那段：不叫他繼續寫夢、不送 1000 字和對白句數、不送配角，也不說她能接話", () => {
  for (const style of styles) {
    const text = all(build({ style }, { kind: "wake" }));
    assert.match(text, /用小說的筆法寫他醒來之後/); assert.match(text, /只輸出醒來這一段的正文/); assert.match(text, /300～500 字/);
    assert.doesNotMatch(text, /把這場夢一段一段寫下去|只輸出這一段夢|1000 字|4–7 句|\*\*配角\*\*|可以接話或行動的地方/);
  }
});

test("關掉、清空、改過內建文風：那邊收不到的整條照送；她改過的那段一個字都不動", () => {
  const bans = LONG_TURN_LINES[2].slice("- 一律禁止：".length, LONG_TURN_LINES[2].indexOf("。角色固定"));
  const own = ["- 禁止代寫使用者的想法、決定和沒說過的話。", "- 使用者明確說停或不要時，一律停下，禁止用「個性如此」當理由。"];
  const sent = all(build());
  assert.equal(times(sent, bans), 0, "文風有送時換成完整的那幾條，只在最後講一次（slim-dream-vn.test.ts 逐句對）"); assert.ok(FOLD_TO_TURN.every(({ to }) => times(sent, to) === 1 && build().at(-1)!.content.includes(to)));
  for (const line of own) { assert.ok(houseProse("story").includes(line) && houseProse("dream").includes(line), "別的地方照送"); assert.ok(!sent.includes(line)); }
  const changes: Array<[string, () => void]> = [
    ["關掉", () => saveChatAppSettings({ ...loadChatAppSettings(), houseProse: false })], ["清空", () => { saveProse("common", ""); saveProse("fiction", ""); }],
    ["改過共用", () => saveProse("common", `${PROSE_DEFAULTS.common}\n- 我自己加的。`)], ["改過線下", () => saveProse("fiction", `${PROSE_DEFAULTS.fiction}\n- 我自己加的。`)],
  ];
  for (const [name, change] of changes) {
    reset(); change();
    for (const style of styles) {
      const text = all(build({ style }));
      assert.equal(times(text, bans), 1, name); assert.ok(text.includes(LONG_TURN_LINES[3]), name); assert.match(text, /不用小說套話和 AI 腔（「嘴角勾起一抹弧度」/, name);
      assert.equal(text.includes(own[0]), name === "改過線下", name); assert.equal(text.includes(own[1]), name === "改過共用", name);
      if (name.startsWith("改過")) assert.match(text, /我自己加的/);
    }
  }
});
