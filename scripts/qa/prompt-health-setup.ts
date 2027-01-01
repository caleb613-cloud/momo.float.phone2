// 提示詞體檢用的重度假資料：三個角色、1,000 多條世界書（親密、只限線下、只被設定段落提到的陷阱詞）、
// 100 則私聊（長慢信、舊的搜尋結果）、整週逐時日程、多條記憶、一個先不要提的詞。全部是假名，不連網。
import { calls as _calls } from "../../tests/memory/helpers/memory-kit";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";

void _calls;
type Any = any;
export const A = "h_a", B = "h_b", C = "h_c", NAME = "周遠", NAME_B = "林澄", NAME_C = "許河", USER = "小滿", SID = "s_heavy", GID = "g_heavy", RESTED = "黑傘";
/** 2026-12-22 星期二 21:30（台北）；TIME=早上 改成 09:10 */
export const NOW = process.env.HEALTH_MORNING ? Date.parse("2026-12-22T01:10:00Z") : Date.parse("2026-12-22T13:30:00Z");
const RealDate = Date, MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
class Pinned extends RealDate {
  constructor(...args: unknown[]) { super(...(args.length ? args : [NOW]) as []); }
  static now() { return NOW; }
}
export const iso = (at: number) => new RealDate(at).toISOString();
export const sink: LLMMessage[][] = [];
export const reseed = () => { let seed = 7; Math.random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); };
/** 每一次送出都記下來，回一句不會解析成功的話 */
let reply = "好。";
export const setReply = (text: string) => { reply = text; };
const textOfBody = (body: Any): LLMMessage[] => body.messages ?? [];

/** 陷阱詞：只出現在核心記憶／長期記憶／關係／日程，沒有人在對話裡說 */
export const TRAPS = { core: "銀懷錶", long: "舊倉庫", relation: "青梅竹馬", schedule: "船塢盤點" };
const pad = (head: string, size: number) => { let s = head; for (let i = 1; s.length < size; i++) s += `第${i}段寫碼頭的規矩、潮汐和人名。`; return s.slice(0, size); };

export function books(): Any[] {
  const entry = (uid: number, key: string, content: string, more = {}) => ({ uid, key, keysecondary: "", comment: "", content, constant: false, selective: false, disable: false, position: 1, depth: 4, probability: 100, useProbability: true, role: 0, insertion_order: uid, ...more });
  const main = [
    ...Array.from({ length: 12 }, (_, i) => entry(i + 1, "", pad(`【常駐${i}】`, 300), { constant: true })),
    entry(50, "紅豆湯", pad("【命中】紅豆湯只賣冬天。", 300)),
    entry(51, TRAPS.core, pad("【誤觸核心】", 300)), entry(52, TRAPS.long, pad("【誤觸長期】", 300)),
    entry(53, TRAPS.relation, pad("【誤觸關係】", 300)), entry(54, TRAPS.schedule, pad("【誤觸日程】", 300)),
    ...Array.from({ length: 1000 }, (_, i) => entry(i + 100, `冷門詞${i}號`, pad(`【沒提到${i}】`, 120))),
  ];
  return [
    { id: "wb_main", name: "河口鎮", entries: main },
    { id: "wb_offline", name: "線下寫法", entries: Array.from({ length: 5 }, (_, i) => entry(i + 1, i < 2 ? "" : "紅豆湯", pad(`【只限線下${i}】`, 300), { constant: i < 2, scenes: ["offline"] })) },
    { id: "wb_adult", name: "NSFW 親密場面", entries: Array.from({ length: 6 }, (_, i) => entry(i + 1, i < 2 ? "" : "紅豆湯", pad(`【親密${i}】`, 300), { constant: i < 2 })) },
  ];
}

const WORK = ["檢查焊縫", "確認零件", "整理工具間", "畫維修圖", "試新漆料", "搬貨上架", "回客戶電話", "清點庫存"];
export const WEEK = ["21", "22", "23", "24", "25", "26", "27"].map(d => `2026-12-${d}`);
function week(owner: string): Any[] {
  const item = (date: string, h: number, title: string, over = {}) => ({ id: `${owner}${date}${h}`, date, weekday: "", startTime: `${String(h).padStart(2, "0")}:00`, endTime: h === 23 ? "23:59" : `${String(h + 1).padStart(2, "0")}:00`, location: "碼頭工作室", title, availability: "busy", source: "generated", detail: "照平常的步調做", createdAt: "", updatedAt: "", ...over });
  return WEEK.flatMap((date, d) => Array.from({ length: 17 }, (_, i) => item(date, i + 7, d === 1 && i === 3 ? TRAPS.schedule : `${WORK[(i + d) % 8]}〔程${d}-${i + 7}〕`)).concat(d === 4 ? [item(date, 6, "陪小滿看日出〔手動〕", { source: "manual", agreed: true })] : []));
}

export const LETTER = `外婆留給我的書桌要搬走了。${"後來我一直在想要怎麼跟你說這件事，每天都寫一點。".repeat(80)}〔信尾〕`;
export const SEARCH = `<action_result name="搜尋網頁">以下是「河口鎮 渡輪 時刻」的實際搜尋結果：\n${Array.from({ length: 12 }, (_, i) => `${i + 1}. 渡輪時刻第${i}篇 https://example.com/ferry/${i}\n${"第一班早上六點，末班晚上九點，颱風天停駛。".repeat(12)}`).join("\n")}〔搜尋尾〕</action_result>`;

export async function setupHeavy() {
  (globalThis as Any).Date = Pinned; reseed();
  (globalThis as Any).fetch = async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init?.body ?? "{}");
    if (textOfBody(body).length) sink.push(textOfBody(body));
    if (body.stream) return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: reply }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
    return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: reply }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const { createCharacter, saveCharacters } = await import("../../lib/character-storage");
  const settings = await import("../../lib/settings-storage"), chat = await import("../../lib/chat-storage");
  const cal = await import("../../lib/calendar-storage"), mem = await import("../../lib/memory-storage");
  const { getWeekStartIso } = await import("../../lib/calendar-utils");
  const { kvSet } = await import("../../lib/kv-db");
  const person = (id: string, name: string, persona: string) => ({ ...createCharacter({ name, persona, avatar: null, tags: [] } as Any), id, timeZone: "Asia/Taipei" });
  saveCharacters([
    person(A, NAME, `【身分】河口鎮修船的人，二十九歲。\n【說話方式】句子短，很少解釋，急了會先沉默。〔口吻甲〕\n【線下】線下以第三人稱敘述，寫滿動作。〔線下規則〕\n${pad("【經歷】", 2500)}`),
    person(B, NAME_B, `【身分】開麵攤。\n【說話方式】話多，愛用反問。〔口吻乙〕\n${pad("【經歷】", 900)}`),
    person(C, NAME_C, `【身分】燈塔管理員。\n【說話方式】慢，先停一下才開口。〔口吻丙〕\n${pad("【經歷】", 900)}`),
  ] as Any);
  settings.saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m" } as Any]);
  settings.saveUserIdentities([{ id: "me", name: USER, gender: "女", bio: "在花店上班，怕打雷。" } as Any]);
  settings.saveWorldBooks(books() as Any);
  settings.saveBindingConfig({ ...settings.loadBindingConfig(), globalDefaults: { apiConfigId: "api1", userIdentityId: "me", worldBookIds: ["wb_main", "wb_offline", "wb_adult"] }, memorySummaryApiConfigId: "api1" } as Any);
  mem.saveMemoryConfig({ ...mem.loadMemoryConfig(), memorySummaryApiConfigId: "api1", vectorRecallEnabled: false } as Any);
  const rw = await import("../../lib/real-world/types"), base = rw.loadRealWorldSettings();
  rw.saveRealWorldSettings({ ...base, characters: Object.fromEntries([A, B, C].map(id => [id, { ...rw.defaultRealWorldCharacter(), worldView: "same", relations: id === A ? ["青梅竹馬"] : ["朋友"] }])) } as Any);
  for (const id of [A, B, C]) cal.saveCalendarWeekPlan({ id: `p${id}`, ownerType: "character", ownerId: id, weekStart: getWeekStartIso(new Date(NOW)), updatedAt: "", items: week(id) } as Any);
  const routine = await import("../../lib/char-routine");
  for (const id of [A, B, C]) routine.saveCharRoutine(id, { sleepStart: "23:30", sleepEnd: "06:30", busy: [{ label: "修船", start: "09:00", end: "17:00", days: [] }], regularity: "normal" } as Any);

  const private1 = { id: SID, contactId: A, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: iso(NOW) };
  const group = (id: string, over = {}) => ({ id, contactId: `group:${id}`, isGroup: true, groupName: "河堤小隊", participantIds: [A, B, C], unreadCount: 0, isPinned: false, updatedAt: iso(NOW), ...over });
  chat.saveChatSessions([private1, group(GID), group(`${GID}_s`, { isSpectator: true })] as Any);
  // 100 則私聊：2 則一組，第 20 則後插一封長慢信，第 60 則後插一次舊搜尋
  const at = (i: number) => NOW - (101 - i) * 25 * MIN;
  const lines: Any[] = [];
  for (let i = 0; i < 100; i++) {
    lines.push({ id: `p${i}`, sessionId: SID, role: i % 2 ? "assistant" : "user", content: i === 99 ? "" : `${i % 2 ? "嗯，先把手邊的事做完，晚一點再說。" : "今天花店很忙，包了好多束花，手指被刺了一下。"}〔話${i}〕`, responseBatchId: i % 2 ? `b${i}` : undefined, status: "sent", createdAt: iso(at(i)) });
    if (i === 20) lines.push({ id: "pl", sessionId: SID, role: "system", mediaType: "system_instruction", content: `${USER}在 12 月 20 日寫給你的慢信，你在你那邊的早上收到。${USER}在信裡寫：\n「${LETTER}」\n你會另外寫一封回信寄回去。禁止為了這封信在聊天裡另外回一次。${USER}自己提起這封信時可以聊。`, status: "sent", createdAt: iso(at(i) + MIN), mediaData: { letterEvent: "arrived", compactSystemInstruction: true, shortTermMemoryEvent: true } });
    if (i === 60) lines.push({ id: "pt", sessionId: SID, role: "user", mediaType: "tool_result", content: SEARCH, status: "sent", createdAt: iso(at(i) + MIN) });
  }
  lines.pop();
  lines.push({ id: "p_last", sessionId: SID, role: "user", content: "好想喝紅豆湯", status: "sent", createdAt: iso(NOW - MIN) });
  for (const line of lines) chat.upsertImportedChatMessage(line as Any);
  for (let i = 0; i < 12; i++) chat.upsertImportedChatMessage({ id: `old${i}`, sessionId: GID, role: i % 2 ? "assistant" : "user", ...(i % 2 ? { senderCharacterId: B, senderName: NAME_B } : {}), content: `上禮拜說好要一起去看燈會，第${i}句。`, status: "sent", createdAt: iso(NOW - 9 * DAY + i * MIN) } as Any);
  for (const g of [GID, `${GID}_s`]) for (const [i, text] of ["今天市場人好多", "雨也很大", "好想喝紅豆湯"].entries()) {
    chat.upsertImportedChatMessage({ id: `${g}u${i}`, sessionId: g, role: g === GID ? "user" : "assistant", ...(g === GID ? {} : { senderCharacterId: C, senderName: NAME_C }), content: text, status: "sent", createdAt: iso(NOW - (9 - i * 3) * MIN) } as Any);
    if (i < 2) chat.upsertImportedChatMessage({ id: `${g}a${i}`, sessionId: g, role: "assistant", content: "嗯，路上小心。", senderCharacterId: i ? B : A, senderName: i ? NAME_B : NAME, status: "sent", createdAt: iso(NOW - (8 - i * 3) * MIN) } as Any);
  }

  // 前 75 則整理進記憶了（平常自動整理過的樣子）；RAW=1 是一則都還沒整理
  if (!process.env.HEALTH_RAW) for (const id of [A, B, C]) mem.setLastSummarizedTimestamp(id, iso(at(75) + 2 * MIN));

  const put = (id: string, type: string, content: string, daysAgo: number, over = {}) => mem.saveMemoryEntry({ id, characterId: A, sourceApp: "chat", type, content, importance: 0.8, createdAt: iso(NOW - daysAgo * DAY), updatedAt: iso(NOW - daysAgo * DAY), metadata: { timeSpan: iso(NOW - daysAgo * DAY) }, ...over } as Any);
  await put("core1", "core", `我把${TRAPS.core}交給小滿保管。我習慣先做完再說。`, 30);
  await put("long1", "long_term", `小滿跟我去過${TRAPS.long}，想喝紅豆湯。`, 20, { category: "experience" });
  for (let i = 0; i < 40; i++) await put(`lm${i}`, "long_term", `第 ${i} 次一起去市場買菜，那天下著雨，走到橋上才想起忘了買蔥。`, 5 + i, { category: "experience", importance: 0.5 });
  await put("rest1", "long_term", `小滿說起${RESTED}的事，很不高興。`, 3, { category: "emotion" });
  const { RESTED_TOPICS_KEY } = await import("../../lib/rested-topics");
  kvSet(RESTED_TOPICS_KEY, JSON.stringify(Object.fromEntries([A, B, C].map(id => [id, [{ word: RESTED, said: "", at: "2026-12-01T00:00:00Z" }]]))));

  // 寫過的：日記五篇、信四封、朋友圈六則
  const d = await import("../../lib/diary-entry-storage");
  d.saveDiaryEntries(Array.from({ length: 5 }, (_, i) => ({ id: `d${i}`, characterId: A, characterName: NAME, title: `舊日記題${i}`, dateLabel: "", mood: "", weather: "", tags: [], body: `舊日記內文${i}。`, blocks: [{ type: "paragraph", text: `舊日記內文${i}。` }], trigger: "manual", createdAt: iso(NOW - (i + 1) * DAY), updatedAt: iso(NOW - (i + 1) * DAY) })) as Any);
  const letters = await import("../../lib/future-letters");
  letters.saveFutureLetters(Array.from({ length: 4 }, (_, i) => ({ id: `fl${i}`, characterId: A, writtenAt: iso(NOW - (i + 5) * DAY), deliverOn: "2026-12-20", title: `舊信題${i}`, body: `舊信內文${i}。`, delivered: true, deliveredAt: iso(NOW - (i + 2) * DAY) })) as Any);
  const m = await import("../../lib/moments-storage");
  m.saveMomentPosts(Array.from({ length: 6 }, (_, i) => ({ id: `mo${i}`, authorType: i === 5 ? "user" : "character", authorId: i === 5 ? "user" : A, content: `舊貼文${i}，碼頭風很大。`, visibility: [A, B, C], likes: [], createdAt: iso(NOW - (6 - i) * 9 * HOUR) })) as Any);
  m.addMomentComment({ postId: "mo4", authorType: "user", authorId: "user", content: "我也想去", createdAt: iso(NOW - HOUR) } as Any);
  (globalThis as Any).window ??= globalThis;
}
