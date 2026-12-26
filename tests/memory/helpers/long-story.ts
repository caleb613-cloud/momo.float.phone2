// 長局測試共用：假故事（每段約一千字、內容各不相同，但故意一直重複幾句描述、一個比喻和角色特徵）、假模型、把實際送出的內容存檔
import "./env";
import { mkdirSync, writeFileSync } from "node:fs";
import type { TestContext } from "node:test";

export type Msg = { role: string; content: string };
const PLACES = ["河堤盡頭的倉庫", "頂樓的曬衣場", "打烊的書店", "渡船的甲板", "山腰的車站", "地下街的出口", "舊校舍的走廊"];
const THINGS = ["一盞綠燈", "半張船票", "結霜的杯子", "一隻紙鶴", "一捲錄音帶", "漏水的雨傘", "沒拆的信"];
const MOVES = ["推開側門", "踩上第三級臺階", "把外套鋪在地上", "繞到窗邊", "蹲下去撿東西", "跨過那道水痕", "靠著牆坐下"];
const TALK = ["「往上走，那邊有風。」", "「你聽，鐘停了。」", "「票給我，我去換。」", "「這裡以前沒有門。」", "「坐一會兒，不趕時間。」", "「我記得路，跟著我。」", "「燈滅了也沒關係。」"];
const at = <T,>(list: T[], i: number) => list[i % list.length];
const BEATS: Array<(place: string, move: string, thing: string, n: number) => string> = [
  (p, m, t, n) => `通往${p}的門只開了一條縫，他側身${m}，衣角勾住${t}。牆上的刻度停在${n}，漆皮一片一片往下掉，落在兩個人的鞋尖前面。`,
  (p, m, t, n) => `他數到${n}才${m}。腳底傳來細小的震動，${p}外頭有貨車經過，${t}一路滾到盡頭，撞出很悶的一聲。`,
  (p, _m, t, n) => `有人在${p}的另一頭喊了第${n}號。那聲音聽著耳熟，又想不起是誰，他把${t}塞到她手裡，叫她拿穩。`,
  (p, m, t, n) => `天花板垂下${n}條電線，風一來就互相敲打。他為了讓她看清楚${t}而${m}，袖口蹭了一層灰，${p}安靜得只剩水聲。`,
  (p, m, _t, n) => `月亮從${p}後面升上來，照得地板發白。他${m}的時候踩到第${n}塊鬆動的木板，整條走道跟著響了一下。`,
  (p, m, t, n) => `廣播說下一班要等${n}分鐘。他不信，${m}，拿${t}敲了敲牆面，裡頭果然有人應聲，${p}跟著亮起一排小燈。`,
  (p, _m, t, n) => `她的袖口沾了鹽，他注意到了，先把${t}擱在一旁，再替她捲起來，捲到第${(n % 5) + 2}折才停。${p}的風繞過他們，去翻別處的紙頁。`,
  (p, m, t, n) => `船身忽然傾斜，所有輕的東西都往左邊滑。他一手撐住門框${m}，另一手撈回${t}，心裡算著還剩${n}步，嘴上只說${p}快到了。`,
];
/** 第 1 段藏一個只出現一次的線索：黃銅鑰匙 */
export function storyProse(i: number, name = "阿澈", beats = 8): string {
  return [
    i === 1 ? `${name}把一把黃銅鑰匙放進小滿的口袋，說等到了最上面再拿出來。` : `第${i}段的開頭，${at(PLACES, i)}裡的光往東邊移了${i}步。`,
    ...Array.from({ length: beats }, (_, k) => at(BEATS, i * 5 + k * 3)(at(PLACES, i + k), at(MOVES, i * 3 + k), at(THINGS, i * 2 + k), i * 7 + k)),
    i % 2 ? "他用右臂攬過她的肩膀，把額頭抵在她肩上，呼吸像退潮的海水一樣慢。" : "他頓了頓，低聲笑了一下，把額頭抵在她肩上，右臂收得更緊。",
    at(TALK, i),
    `這一段停在第${i}個轉角，他的左手還握著${at(THINGS, i)}。`,
  ].join("\n\n");
}
export const storyEnd = (i: number) => `這一段停在第${i}個轉角，他的左手還握著${at(THINGS, i)}。`;
export const storySummary = (i: number) => (i === 1 ? "阿澈把黃銅鑰匙交給小滿保管，約好到最上面再拿出來。" : `第${i}段：兩人離開${at(PLACES, i)}，留下${at(THINGS, i)}。`);

/** 一個角色、一個使用者、一組假 API */
export async function setupLongStory(extra: string[] = []) {
  const { createCharacter, saveCharacters, loadCharacters } = await import("../../../lib/character-storage");
  const { saveApiConfigs, saveBindingConfig, loadBindingConfig, saveUserIdentities } = await import("../../../lib/settings-storage");
  const make = (name: string) => createCharacter({ name, persona: "遠航隊的飛行員，右臂是機械義肢。話少，做事乾脆。", avatar: null, tags: [] } as never);
  const chars = ["阿澈", ...extra].map(make);
  saveCharacters([...loadCharacters(), ...chars]);
  saveApiConfigs([{ id: "ls_api", name: "a", provider: "openai", baseUrl: "http://127.0.0.1:9/v1", apiKey: "k", defaultModel: "m" } as never]);
  saveUserIdentities([{ id: "ls_me", name: "小滿", gender: "女", createdAt: "", updatedAt: "" } as never]);
  const cfg = loadBindingConfig();
  cfg.globalDefaults = { ...cfg.globalDefaults, apiConfigId: "ls_api", userIdentityId: "ls_me" } as never;
  saveBindingConfig(cfg);
  return chars;
}

/** 假模型：記下每次送出的完整訊息 */
export function fakeModel(t: TestContext, reply: () => string) {
  const log = { calls: 0, sent: [] as Msg[] };
  t.mock.method(globalThis, "fetch", async (_u: unknown, init?: { body?: string }) => {
    log.sent = JSON.parse(String(init?.body)).messages.map((m: { role: string; content: unknown }) => ({ role: m.role, content: typeof m.content === "string" ? m.content : JSON.stringify(m.content) }));
    log.calls += 1;
    return new Response(JSON.stringify({ choices: [{ message: { content: reply() }, finish_reason: "stop" }] }), { status: 200 });
  });
  return log;
}

export const sizeOf = (sent: Msg[]) => sent.reduce((sum, m) => sum + m.content.length, 0);
/** 設 STORY_DUMP=資料夾 時存下實際送出的內容 */
export function dumpSent(name: string, sent: Msg[]): void {
  const dir = process.env.STORY_DUMP;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${name}.txt`, [`${name}：共 ${sent.length} 則、${sizeOf(sent)} 字`, ...sent.map((m, i) => `\n===== ${i + 1}. ${m.role} =====\n${m.content}`)].join("\n"));
}
