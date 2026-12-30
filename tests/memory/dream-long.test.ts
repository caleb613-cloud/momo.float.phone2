// 長夢（35 回合）：整場前文與每段結尾都送到、從上一段接、只按繼續也往前推進、用過的描述列成短清單。假回覆，只驗送出去的內容。
// 設 STORY_DUMP=資料夾 會把第 3／15／30／35 回與連續只按繼續的幾回，實際送出的內容存成純文字。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { USED_PHRASES_MAX_CHARS, collectUsedPhrases, fitStoryTurns, storyTail, usedPhrasesNote } from "../../lib/story-continuity";

type Msg = { role: string; content: string };
const ROUNDS = 35;
const PLACES = ["沉在水底的月台", "倒掛著樹的長廊", "沒有屋頂的圖書室", "停在半空的纜車", "鋪滿細沙的廚房", "會慢慢轉動的鐘樓", "長滿蘆葦的機庫"];
const THINGS = ["一盞綠燈", "半張船票", "結霜的杯子", "一隻紙鶴", "生鏽的扶手", "一捲錄音帶", "漏水的雨傘"];
const MOVES = ["推開側門", "踩上第三級臺階", "把外套鋪在地上", "繞到窗邊", "蹲下去撿東西", "跨過那道水痕", "靠著牆坐下"];
const TALK = ["「往上走，那邊有風。」", "「你聽，鐘停了。」", "「票給我，我去換。」", "「這裡以前沒有門。」", "「坐一會兒，不趕時間。」", "「我記得路，跟著我。」", "「燈滅了也沒關係。」"];
const BEATS: Array<(place: string, move: string, thing: string, n: number) => string> = [
  (place, move, thing, n) => `通往${place}的門只開了一條縫，他側身${move}，衣角勾住${thing}。牆上的刻度停在${n}，數字的邊緣慢慢暈開，沿著磚縫淌到兩個人的鞋尖前面。`,
  (place, move, thing, n) => `他數到${n}才${move}。腳底傳來細小的震動，整座${place}正往高處挪，${thing}一路滾到盡頭，撞出很悶的一聲。`,
  (place, _move, thing, n) => `有人在${place}的另一頭喊了第${n}號。那聲音聽著耳熟，又想不起是誰，他把${thing}塞到她手裡，叫她拿穩。`,
  (place, move, thing, n) => `天花板垂下${n}條細線，每一條都繫著一樣舊東西。他為了讓她看清楚${thing}而${move}，線就全部鬆了，${place}安靜得只剩水聲。`,
  (place, move, _thing, n) => `月亮從${place}底下升上來，照得地板透亮。他${move}的時候，影子慢了半拍才跟上，第${n}塊地磚因此暗了一格。`,
  (place, move, thing, n) => `廣播說下一班要等${n}分鐘。他不信，${move}，拿${thing}敲了敲牆面，裡頭果然傳來火車進站的動靜，${place}跟著亮起一排小燈。`,
  (place, _move, thing, n) => `她的袖口沾了鹽，他注意到了，先把${thing}擱在一旁，再替她捲起來，捲到第${n % 5 + 2}折才停。${place}的風繞過他們，去翻別處的紙頁。`,
  (place, move, thing, n) => `${place}忽然傾斜，所有輕的東西都往左邊滑。他一手撐住門框${move}，另一手撈回${thing}，心裡算著還剩${n}步，嘴上只說快到了。`,
  (place, move, thing, n) => `底下有魚群游過，把${place}的倒影攪碎。他等水面平了才${move}，${thing}浮在第${n}圈漣漪中央，怎麼也不肯沉。`,
  (place, move, thing, n) => `記憶在這裡缺了一塊：他明明${move}過，回頭看，${thing}還在原處，灰塵上連一個腳印也沒有。${place}的門牌換成了${n}。`,
  (place, move, thing, n) => `樓上有人彈琴，彈到第${n}個音就重來。他聽得煩，${move}，順手拿${thing}卡住琴蓋，${place}總算靜了下來。`,
];
const at = <T,>(list: T[], i: number) => list[i % list.length];
/** 每段約一千字、內容各不相同，但故意一直重複幾句描述、一個比喻和角色特徵 */
function prose(i: number): string {
  const lines = [
    i === 1 ? "阿澈把一把黃銅鑰匙放進小滿的口袋，說等到了最上面再拿出來。" : `第${i}段的開頭，${at(PLACES, i)}裡的光往東邊移了${i}步。`,
    ...Array.from({ length: 8 }, (_, k) => at(BEATS, i * 5 + k * 3)(at(PLACES, i + k), at(MOVES, i * 3 + k), at(THINGS, i * 2 + k), i * 7 + k)),
    i % 2 ? "他用右臂攬過她的肩膀，把額頭抵在她肩上，呼吸像退潮的海水一樣慢。" : "他頓了頓，低聲笑了一下，把額頭抵在她肩上，右臂收得更緊。",
    at(TALK, i),
    `這一段停在第${i}個轉角，他的左手還握著${at(THINGS, i)}。`,
  ];
  return lines.join("\n\n");
}

test("35 回合的夢：第一回到最後一回都在，結尾完整，只按繼續會推進，清單不蓋過劇情，每回只送一次", async t => {
  const { createCharacter, saveCharacters, loadCharacters } = await import("../../lib/character-storage");
  const { saveApiConfigs, saveBindingConfig, loadBindingConfig } = await import("../../lib/settings-storage");
  const { generateDreamStoryTurn, newDreamStory, loadDreamStories } = await import("../../lib/dream-story");
  const c = createCharacter({ name: "阿澈", persona: "遠航隊的飛行員，右臂是機械義肢。話少，做事乾脆。", avatar: null, tags: [] } as never);
  saveCharacters([...loadCharacters(), c]);
  saveApiConfigs([{ id: "dl_api", name: "a", provider: "openai", baseUrl: "http://127.0.0.1:9/v1", apiKey: "k", defaultModel: "m" } as never]);
  const cfg = loadBindingConfig();
  cfg.globalDefaults = { ...cfg.globalDefaults, apiConfigId: "dl_api" };
  saveBindingConfig(cfg);

  let sent: Msg[] = [];
  let calls = 0;
  let round = 0;
  t.mock.method(globalThis, "fetch", async (_u: unknown, init?: { body?: string }) => {
    sent = JSON.parse(String(init?.body)).messages;
    calls += 1;
    return new Response(JSON.stringify({ choices: [{ message: { content: prose(round) }, finish_reason: "stop" }] }), { status: 200 });
  });

  const QUIET = [20, 21, 22, 23, 24, 25];
  const typed = (i: number) => i > 1 && !QUIET.includes(i) && i % 3 !== 0;
  const steps = ["我拉著他往樓梯跑", "「你剛剛在看什麼？」我把燈舉高", "我鬆開手，坐到窗臺上", "我把紙鶴拆開來看"];
  const out = process.env.STORY_DUMP;
  if (out) mkdirSync(out, { recursive: true });
  let story = newDreamStory(c.id, "一座越走越高的車站", "inner");
  const sizes: number[] = [];
  for (round = 1; round <= ROUNDS; round += 1) {
    const before = story;
    const text = `${steps[round % steps.length]}（第${round}回）`;
    story = await generateDreamStoryTurn(story, round === 1 ? { kind: "start" } : typed(round) ? { kind: "user", text } : { kind: "continue" });
    const last = sent[sent.length - 1].content;
    const total = sent.reduce((sum, m) => sum + m.content.length, 0);
    sizes.push(total);
    const kind = round === 1 ? "開場" : typed(round) ? "她有打字" : "只按繼續";
    if (out && ([3, 15, 30, 35].includes(round) || QUIET.includes(round))) {
      writeFileSync(`${out}/夢境-第${String(round).padStart(2, "0")}回-${kind}.txt`, [`第 ${round} 回（${kind}），共 ${sent.length} 則、${total} 字`, ...sent.map((m, i) => `\n===== ${i + 1}. ${m.role} =====\n${m.content}`)].join("\n"));
    }
    assert.equal(calls, round, "一回只送一次");
    // 前文逐段原樣送到，沒有在哪裡又被截一次
    assert.deepEqual(sent.filter(m => m.role === "assistant").map(m => m.content), before.turns.filter(x => x.role === "char").map(x => x.text));
    for (let i = 1; i < sent.length; i += 1) assert.notEqual(sent[i].role, sent[i - 1].role, "一問一答交替");
    if (round === 1) continue;
    assert.ok(last.includes(`他的左手還握著${at(THINGS, round - 1)}。`), "接點是上一段的最後一句");
    const used = /【前文用過，禁止再用】[\s\S]*?(?=\n\n)/.exec(last)?.[0] ?? "";
    assert.ok(used.length <= USED_PHRASES_MAX_CHARS, String(used.length));
    if (round > 5) {
      assert.match(used, /(?:把額頭抵在|一手撐住門框|左手還握著)/);
      assert.match(used, /像退潮的海水/);
      assert.match(used, /特徵[^\n]*右臂/);
      assert.doesNotMatch(used, /阿澈把|小滿/);
      assert.ok(last.length < total * 0.35, "最後的提醒遠比劇情短");
    }
    if (typed(round)) {
      assert.ok(last.includes(text) && /剛寫的這一步為準/.test(last));
      assert.doesNotMatch(last, /由阿澈推進/);
    } else {
      assert.match(last, /由阿澈推進/);
      assert.match(last, /照自己的心意帶著走/);
      assert.match(last, /同一個動作或姿勢可以延續好幾段[\s\S]*禁止為了推進或避免重複，每一段都換動作/);
      if (QUIET.indexOf(round) > 0) assert.ok(last.includes(`已經連續 ${QUIET.indexOf(round) + 1} 次`) || /已經連續 \d+ 次/.test(last));
    }
  }
  assert.ok(sent.some(m => m.content.includes("黃銅鑰匙")), "第 35 回看得到第 1 回的事");
  assert.deepEqual(loadDreamStories().find(s => s.id === story.id), story, "存檔原樣讀回");
  if (out) writeFileSync(`${out}/夢境-每回字數.txt`, sizes.map((n, i) => `第 ${i + 1} 回：${n} 字`).join("\n"));
});

test("真的太長：從最舊的縮，縮過的結尾也完整，最近幾段一字不少", () => {
  const texts = Array.from({ length: 200 }, (_, i) => prose(i + 1));
  const fitted = fitStoryTurns(texts, 60_000, 8);
  assert.deepEqual(fitted.slice(-8), texts.slice(-8));
  assert.notEqual(fitted[0], texts[0]);
  fitted.forEach((text, i) => { if (text !== null) assert.ok(text.endsWith(texts[i].slice(-20)), `第 ${i + 1} 段結尾`); });
  assert.deepEqual(fitStoryTurns(texts.slice(0, 60)), texts.slice(0, 60), "六十段還不用縮");
  assert.ok(fitStoryTurns(texts, 100, 8).slice(-8).every(Boolean), "再緊也留最近幾段");
  assert.equal(storyTail("短短一句。"), "短短一句。");
  const tail = storyTail(prose(9));
  assert.ok(tail.length <= 201 && prose(9).endsWith(tail.slice(1)));
});

test("用過的描述：沒重複就不列，她自己寫的字不列，名字不列", () => {
  const names = { char: "阿澈", user: "小滿" };
  assert.equal(usedPhrasesNote({ texts: [], names }), "");
  assert.equal(usedPhrasesNote({ texts: ["門開了。"], names }), "");
  const texts = ["阿澈扣住小滿的手腕往前帶。", "風停了，阿澈扣住小滿的手腕往前帶，像踩在雲上。", "阿澈把燈放下，扣住她的手腕。"];
  const used = collectUsedPhrases({ texts, names });
  assert.ok(used.phrases.every(p => !/阿澈|小滿/.test(p)), used.phrases.join());
  assert.deepEqual(used.similes, ["像踩在雲上"]);
  assert.deepEqual(collectUsedPhrases({ texts, names, latest: "我像踩在雲上一樣跳過去" }).similes, []);
});
