// 她說過不要再提的事：每個 App 都帶同一份清單，也不准講「她叫我別提」；送出去的記憶和近況拿掉那一句，存著的不動（假 API，看實際送出的內容）
import "./helpers/env";
import "./helpers/fake-idb";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { CHAR, CHAR_NAME, MEMORY, OTHER, OTHER_NAME, STOP_LINE, USER_NAME, WORD, restedPlaces, sentFrom, setList, setupRested, type Place } from "./helpers/rested-places";
import { textOf, type Captured } from "./helpers/her-setup";
import { kvGet } from "../../lib/kv-db";
import { askedToStop, bringsUp, GROUP_REST_SILENCE, RESTED_TOPICS_KEY, restedBlock } from "../../lib/rested-topics";
import { withoutStopRequests } from "../../lib/rested-text";

const sink: Captured[] = [];
let places: Place[] = [];
before(async () => { await setupRested(sink); places = await restedPlaces(); });
const at = (name: string) => places.find(item => item.name === name)!;
const times = (text: string, part: string) => text.split(part).length - 1;
const NAMED = new Set(["群聊", "多人劇情", "一起排日程", "攻略本", "生成配角"]);
const SILENT = `禁止提到${USER_NAME}叫你不要提、你答應不提、你在忍著不說，也禁止用「不說了」的方式又講一次；說出口的話、內心、日記、備忘錄、信、劇情旁白都算。`;

test("查記憶、觸發世界書用的那幾份照原樣；只有送出去的拿掉", async () => {
  await setList([WORD]);
  const { prepareShortTermContext } = await import("../../lib/short-term-assembler");
  const ctx = prepareShortTermContext(CHAR, "diary", { history: [] });
  assert.ok(ctx.wbActivationContext.includes(STOP_LINE)); assert.ok(ctx.recallEvents.some(text => text.includes(STOP_LINE)));
  assert.ok(!JSON.stringify([ctx.recentBlocks, ctx.unifiedRecentItems]).includes(STOP_LINE));
  // 寫日記時，以前的日記改由「日記脈絡」帶，這裡看別的 App
  assert.match(JSON.stringify(prepareShortTermContext(CHAR, "moments", { history: [] }).unifiedRecentItems), /把傘掛在門後。燈換好了。/);
});

test("每個入口：帶著清單和不准講「她叫我別提」，各一次；記憶、日記裡那一句不送，同一條的其他事都在；清單不改", async () => {
  await setList([WORD]);
  for (const place of places) {
    const saved = kvGet(RESTED_TOPICS_KEY);
    const sent = await sentFrom(sink, place);
    assert.equal(sent.length, 1, `${place.name} 只送一次`);
    const [text] = sent, why = place.name;
    assert.equal(times(text, "### 先不要提的事"), ["一起排日程", "朋友圈貼文"].includes(why) ? 0 : 1, why);
    assert.equal(times(text, NAMED.has(why) ? GROUP_REST_SILENCE : SILENT), 1, why);
    assert.equal(times(text, /^群聊/.test(why) ? `群裡所有成員都禁止再提「${WORD}」` : why === "多人劇情" ? `在場所有人都禁止再提「${WORD}」` : NAMED.has(why) ? `${CHAR_NAME}：禁止再提「${WORD}」` : `${USER_NAME}說過不想再聽到「${WORD}」：立刻停，禁止再提「${WORD}」`), 1, why);
    assert.equal(times(text, STOP_LINE), 0, `${why} 不送那一句`);
    // 聊天室自己的對話紀錄（陪讀討論也是同一個聊天室）原樣；別的地方讀到的私聊不送那兩句
    const room = /^私聊/.test(why) || why === "閱讀討論";
    assert.equal(text.includes(`不要每天都提${WORD}`), room, why); assert.equal(text.includes(`我不提${WORD}了`), room, why);
    if (!place.noMemory) { assert.ok(text.includes("週末一起去河堤吃了豆花。"), why); assert.ok(text.includes("她下週三要考潛水執照。"), why); }
    if (["日記", "便籤", "備忘錄", "時光信", "脆"].includes(why)) assert.match(text, /晚餐吃了咖哩[\s\S]*我在曬棉被/, why);
    if (!/私聊|群聊/.test(why)) assert.equal(kvGet(RESTED_TOPICS_KEY), saved, `${why} 只讀`);
  }
  const { loadMemoryEntriesByType } = await import("../../lib/memory-storage");
  assert.ok((await loadMemoryEntriesByType(CHAR, "core")).some(entry => entry.content === MEMORY), "存著的記憶不動");
});

test("沒有清單：什麼都不多帶，記憶照原樣", async () => {
  await setList([]);
  for (const place of places.filter(item => !/私聊|群聊|朋友圈/.test(item.name))) {
    const [text] = await sentFrom(sink, place);
    assert.doesNotMatch(text, /先不要提的事|禁止再提|不說了/, place.name);
    if (!place.noMemory) assert.ok(text.includes(MEMORY), place.name);
  }
});

test("別的角色的清單不混進來；多人劇情在場的人都不提", async () => {
  await setList([WORD], [OTHER]);
  assert.doesNotMatch((await sentFrom(sink, at("日記")))[0], /先不要提的事/);
  const [scene] = await sentFrom(sink, at("多人劇情"));
  assert.match(scene, new RegExp(`- 在場所有人都禁止再提「${WORD}」`)); assert.doesNotMatch(scene, new RegExp(`${CHAR_NAME}：禁止再提|說過不想再聽到`));
});

test("她在那個 App 自己寫到：這次照她寫的，存著的清單不改；又叫他別提就照樣帶", async () => {
  await setList([WORD]);
  const saved = kvGet(RESTED_TOPICS_KEY), hers = `我們去河邊${WORD}吧`;
  const letters = await import("../../lib/future-letters"), threads = await import("../../lib/threads-reply-engine"), story = await import("../../lib/story-engine");
  const dream = await import("../../lib/dream-story"), xhs = await import("../../lib/xiaohongshu-engine"), wall = await import("../../lib/notewall-engine");
  const vn = await import("../../lib/vn-engine"), interview = await import("../../lib/interview-magazine-engine"), reading = await import("../../lib/reading-engine");
  const { momentsCareBlock } = await import("../../lib/moments-care"), { loadCharacters } = await import("../../lib/character-storage");
  const now = new Date().toISOString();
  const note = { id: "n1", source: "user", authorId: "me", authorName: "小禾", title: "週末", body: hers, tags: [], comments: [], createdAt: now };
  const ways: Record<string, (text: string) => Promise<unknown>> = {
    時光信: text => letters.writeFutureLetter(CHAR, text),
    脆: text => threads.generateThreadsReply({ id: "p", text, author: { name: USER_NAME } } as never, CHAR, []),
    劇情: text => story.generateStoryCompletion(CHAR, [{ id: "s", sessionId: "st", role: "user", rawContent: text, createdAt: now }] as never),
    漫卷: text => vn.generateVnCompletion(CHAR, [{ id: "v", sessionId: "vs", role: "user", rawContent: text, chapterIndex: 0, createdAt: now }] as never),
    入夢: text => dream.generateDreamStoryTurn({ ...dream.newDreamStory(CHAR, "列車"), direction: "memory" } as never, { kind: "user", text }),
    小紅書: text => xhs.generateXiaohongshuCharacterReactionToUserPost(CHAR, { ...note, body: text } as never),
    便籤回覆: text => wall.generateNoteWallCharacterReplies(CHAR, [{ note: { id: "w1", authorType: "user", authorId: "me", authorName: "小禾", summary: "便籤", body: text, createdAt: now }, comments: [] }] as never),
    專訪: text => interview.generateCharacterInterviewAnswer({ characterIds: [CHAR], characterId: CHAR, theme: "近況", question: "最近好嗎", transcript: [], round: 1, lastUserAnswer: text } as never),
    閱讀批註: text => reading.generateAnnotationBatch({ id: "b1", title: "潮聲" } as never, "一", [{ chapterIndex: 0, paragraphIndex: 0, text: "霧退了。" }], [], CHAR, { marks: [{ id: "m1", bookId: "b1", kind: "text", chapterIndex: 0, paragraphIndex: 0, start: 0, end: 2, quote: "霧退", content: text, createdAt: now }] } as never),
    朋友圈: async text => { sink.push({ messages: [{ role: "system", content: momentsCareBlock({ character: loadCharacters()[0], userName: USER_NAME, memories: "", hers: [text] }) }] } as never); },
  };
  for (const [name, run] of Object.entries(ways)) for (const [text, carries] of [[hers, false], [`不要再提${WORD}了`, true]] as const) {
    sink.length = 0;
    await run(text).catch(() => undefined);
    const sent = sink[0]?.messages.map(textOf).join("\n") ?? "";
    assert.ok(sent.length > 50, name);
    assert.equal(sent.includes(`禁止再提「${WORD}」`), carries, `${name}：${text}`);
    assert.equal(kvGet(RESTED_TOPICS_KEY), saved, `${name} 清單不改`);
  }
  assert.ok(bringsUp("講講放煙火那天", WORD)); assert.ok(!bringsUp("你怎麼一直提放煙火", WORD)); assert.ok(!bringsUp("放煙火聽膩了", WORD));
});

test("微信雲端先備好的提示詞也帶，記憶裡那句一樣不送", async () => {
  await setList([WORD]);
  const settings = await import("../../lib/settings-storage"), chat = await import("../../lib/chat-storage"), wx = await import("../../lib/weixin-cloud-sync");
  const { loadCharacters } = await import("../../lib/character-storage"), { loadMemoryConfig } = await import("../../lib/memory-storage");
  const character = loadCharacters().find(item => item.id === CHAR)!, session = chat.createOrGetSession(CHAR), apiConfig = settings.loadApiConfigs()[0];
  const preset = settings.loadPresets().find(item => item.builtIn) ?? null, userIdentity = settings.resolveUserIdentity(CHAR, "chat");
  const promptContext = await wx.buildWeixinCloudPromptContext({ character, session, messages: chat.loadChatMessages(session.id), apiConfig, preset, worldBooks: [], regexes: [], userIdentity, memoryConfig: loadMemoryConfig(), chatAppSettings: chat.loadChatAppSettings(), now: new Date() } as never);
  const text = wx.buildWeixinCloudPromptMessages({ createdAt: new Date().toISOString(), character, session, apiConfig, preset, worldBooks: [], regexes: [], userIdentity, promptContext } as never).map(textOf).join("\n");
  assert.equal(times(text, SILENT), 1); assert.equal(times(text, "### 先不要提的事"), 1); assert.equal(times(text, STOP_LINE), 0);
  assert.ok(text.includes("她下週三要考潛水執照。"));
});

test("拿掉哪一句：只在講叫他別提的才拿，分不清的整句留著", () => {
  const clean = (text: string) => withoutStopRequests(text, ["放煙火"], { him: ["周遠"], her: ["林澄", "使用者", "對方"] });
  const cases: Array<[string, string]> = [
    ["她叫我不要一直提放煙火的事。", ""],
    ["妳昨天才警告過我，叫我不要一直提放煙火的事。行，我答應妳不說。今晚風很大。", "今晚風很大。"],
    ["她叫我別再提放煙火，等她自己提起。我答應了。她很累。", "她很累。"],
    ["她說週五要考試，叫我別再提放煙火。", "她說週五要考試。"],
    ["她叫我別再提放煙火，她週五要考試。", "她週五要考試。"],
    ["我們約好元旦去河邊，但她叫我別再提放煙火。", "我們約好元旦去河邊。"],
    ["林澄：不要再提放煙火了，我下週要考試", "林澄：我下週要考試"],
    ["[私聊 (2026-12-29 10:57)] 林澄: 不要再提放煙火了", ""],
    ["周遠：好，我不提放煙火了\n周遠：晚上吃什麼", "周遠：晚上吃什麼"],
    ["- [感受] 昨天（12/28） 她叫我別再提放煙火\n  - 當時記下：[經歷] 12/28 她考完試了", "- 當時記下：[經歷] 12/28 她考完試了"],
    ["【近期要記得】週三考試；她說別再提放煙火", "【近期要記得】週三考試"],
    ["「她叫我別再提放煙火。我們去吃飯。」", "「我們去吃飯。」"],
  ];
  for (const [from, to] of cases) assert.equal(clean(from), to, from);
  for (const keep of [
    "她叫我別再提放煙火，還說週五要考試。", "我們約好要放煙火，她說先別提。", "因為我說溜嘴，她叫我別再提放煙火。",
    "我叫她不要再提放煙火。", "周遠：不要再提放煙火", "[私聊 (2026-12-29 10:57)] 周遠: 不要再提放煙火", "許和：不要再提放煙火", "小晴叫我不要再提放煙火。",
    "我答應了。", "我答應了她的求婚。", "她很期待放煙火。", "她不說放煙火的事。", "她忘了叫我別提放煙火的那家店。", "她叫我別再提搬家。", "林澄：我好期待放煙火",
  ]) assert.equal(clean(keep), keep, keep);
});

test("叫他別提的說法：每天都提也抓得到；抱怨要他真的一直提過才算", () => {
  const often = ["等放煙火那天", "放煙火要穿厚一點", "想帶你去放煙火", "你好可愛", "你好可愛喔", "真的可愛", "今天工作", "工作忙", "工作完", "多喝水"];
  const cases: Array<[string, string[], string | null]> = [
    ["你可以不要每天都提放煙火嗎", [], "放煙火"], ["可不可以不要天天提放煙火", [], "放煙火"], ["不要每天都講搬家的事了", [], "搬家"],
    ["你怎麼一直提放煙火", often, "放煙火"], ["幹嘛每天都在講放煙火啦", often, "放煙火"],
    ["你怎麼一直提放煙火", ["等放煙火那天"], null], ["你怎麼一直提放煙火", [], null], ["你怎麼一直提放煙火，好可愛", often, null],
    ["你怎麼都不提工作", often, null], ["你怎麼又提工作", often, null], ["不要每天都吃泡麵", often, null], ["不要每天都熬夜", often, null],
    ["你怎麼一直說我可愛", often, null], ["你怎麼一直提我", often, null], ["我沒說不要每天都提放煙火", often, null], ["你怎麼一直提醒我喝水", often, null],
  ];
  for (const [text, recent, word] of cases) assert.equal(askedToStop(text, recent), word, text);
});

test("私聊、群聊都照同一套抓：抱怨之後這次就停", async () => {
  await setList([]);
  const { updateRestedTopics } = await import("../../lib/rested-topics");
  const line = (role: string, content: string, i: number) => ({ role, content, createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(), senderCharacterId: role === "assistant" ? CHAR : undefined }) as never;
  const history = [line("assistant", "等看流星雨", 1), line("user", "嗯", 2), line("assistant", "看流星雨要帶毯子", 3), line("user", "好", 4), line("assistant", "看流星雨那天請假", 5), line("user", "你怎麼一直提看流星雨", 6)];
  assert.deepEqual(updateRestedTopics([CHAR], history).map(item => item.word), ["看流星雨"]);
  assert.equal(restedBlock(CHAR, USER_NAME).includes("禁止再提「看流星雨」"), true);
  assert.deepEqual(updateRestedTopics([CHAR], [...history, line("user", "看流星雨那天要準備什麼", 7)]), [], "她自己又聊起才解除");
});
