// 查手機、日曆、手記、專注、背單字：真正送出去的內容。假網路、假資料。
import "./helpers/env";
import "./helpers/fake-idb";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CHAR, CHAR_NAME, setupStoryMeet, setWorldView, USER_NAME } from "./helpers/story-meet-setup";
import { textOf, type Captured } from "./helpers/her-setup";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { adaptCheckPhoneFactoryText, collectCheckPhoneFactoryLines, toCurrentCheckPhoneWording, zoneOffsetLabel } from "../../lib/checkphone-factory-compat";
import { adaptPresetFactoryText } from "../../lib/preset-factory-compat";
import { formatCheckPhoneTimeLabel, parseReplyTargetNumber } from "../../lib/checkphone-text-compat";

const OLD = readFileSync(new URL("./fixtures/checkphone-factory-v266-old.txt", import.meta.url), "utf8");
const SECTION = /<checkphone_([a-z]+)_instruction>[\s\S]*?<\/checkphone_\1_instruction>/g;
const oldSections = new Map([...OLD.matchAll(SECTION)].map(m => [m[1], m[0]]));
const freshPrompts = createBuiltinPreset().prompts;
const freshSections = new Map(freshPrompts.flatMap(p => [...p.content.matchAll(SECTION)].map(m => [m[1], m[0]] as const)));
const factory = collectCheckPhoneFactoryLines(freshPrompts.map(p => p.content));
/** 使用者手機裡存著的舊副本：同一份預設，查手機段落是舊出廠原文 */
const withOldText = (edit: (text: string) => string = t => t) =>
  freshPrompts.map(p => ({ ...p, content: p.content.replace(SECTION, (_all, id: string) => edit(oldSections.get(id)!)) }));

const sink: Captured[] = [];
let reply = "好。";
const sent = () => sink.at(-1)!.messages.map(textOf).join("\n\n");
type Any = (...args: unknown[]) => Promise<never>;
let cp: Record<string, Any>;
const apps = () => Object.keys(cp).filter(k => /^generateCheckPhone/.test(k) && !/Manifest|AppBatch/.test(k));

async function savePresetPrompts(prompts: typeof freshPrompts) {
  const { loadPresets, savePresets } = await import("../../lib/settings-storage");
  const presets = loadPresets();
  savePresets(presets.map(p => (p.builtIn ? { ...p, prompts } : p)));
}

before(async () => {
  await setupStoryMeet(sink);
  const fake = globalThis.fetch;
  (globalThis as { fetch: unknown }).fetch = async (url: string, init?: { body?: string }) => {
    if (!String(url).includes("llm.test")) return fake(url, init as never);
    sink.push({ messages: JSON.parse(init?.body ?? "{}").messages });
    return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: reply } }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  cp = await import("../../lib/checkphone-engine") as never;
});

test("舊出廠原文經相容後跟新出廠逐字相同；新版不會再被改；改過的行原樣保留", () => {
  assert.equal(oldSections.size, 24);
  for (const [id, text] of oldSections) {
    assert.equal(adaptCheckPhoneFactoryText(text, factory), freshSections.get(id), id);
    assert.equal(adaptCheckPhoneFactoryText(freshSections.get(id)!, factory), freshSections.get(id), `${id} 重跑一次`);
    assert.equal(adaptCheckPhoneFactoryText(text.split("輪回覆").join("輪迴復"), factory), freshSections.get(id), `${id} 更早的錯字版`);
  }
  const mine = "- 評論區要熱鬧，外賣和帖子我都想看";
  const edited = oldSections.get("douyin")!.replace("- 評論區要熱鬧一些，每條抖音下面5條以上評論。", mine);
  const out = adaptCheckPhoneFactoryText(edited, factory);
  assert.ok(out.includes(`\n${mine}\n`));
  assert.ok(out.includes("[點讚量]") && !out.includes("[點贊量]"));
  assert.equal(adaptCheckPhoneFactoryText("帖子和評論照我寫的", factory), "帖子和評論照我寫的");
});

test("查手機每個 App 真正送出的內容：錯字、別人的帳號、對不上的欄位名都沒了；存著舊預設也一樣", async () => {
  const run = async () => {
    const out = new Map<string, string>();
    for (const k of apps()) { sink.length = 0; await cp[k](CHAR); assert.equal(sink.length, 1, `${k} 只打一次`); out.set(k, sent()); }
    return out;
  };
  const fresh = await run();
  await savePresetPrompts(withOldText());
  const { loadPresets } = await import("../../lib/settings-storage");
  assert.ok(loadPresets().some(p => p.prompts.some(x => x.content.includes("[點贊量]"))), "存著的還是舊副本");
  const old = await run();
  assert.ok(loadPresets().some(p => p.prompts.some(x => x.content.includes("[點贊量]"))), "不寫回使用者的預設");
  await savePresetPrompts(freshPrompts);
  assert.equal(fresh.size, 23);
  const section = (text: string) => [...text.matchAll(SECTION)].map(m => m[0]).join("\n");
  for (const [k, text] of fresh) {
    assert.equal(section(old.get(k)!), section(text), k);
    for (const bad of ["點贊", "獲贊", "已贊", "評論", "帖子", "外賣", "郵箱", "賬", "分割槽", "箇中", "剋制", "真即時", "回複", "可帶走文學", "便利店", "qiye", "supplemental", "homePosts", "messageThreads", "recents", "voicemails", "扣除100萬", "嚴重後果", "救助站登記", "Hades", "相對時間或具體時間", "{{char}}", "{{user}}", "格式要求：\n\n規則"]) {
      assert.ok(!section(text).includes(bad), `${k} 還有「${bad}」`);
    }
  }
  const of = (name: string) => section(fresh.get(`generateCheckPhone${name}`)!);
  assert.ok(of("Assets").includes("用負數") && !/\$ ?\d|NT\$/.test(of("Assets")));
  assert.ok(!/4 到 10 條|5條以上/.test(of("Douyin")) && of("Douyin").match(/5 到 8 條/g)!.length === 4);
  assert.ok(of("Steam").includes(`[帳號]<符合${CHAR_NAME}的帳號>`) && of("Steam").includes("不得照抄"));
  assert.ok(of("Xiaohongshu").includes("4 到 6 條 #首頁筆記、4 到 6 條 #影片筆記、4 到 6 條 #我的筆記、4 到 6 條 #訊息"), "數量收小，免得寫到一半被截斷");
  assert.equal(of("Xiaohongshu").match(/3 到 6 條留言/g)!.length, 1);
  assert.equal(of("Xiaohongshu").match(/不得寫熟人姓名/g)!.length, 1);
});

test("時區照角色：模板裡寫死的 +08:00 換成角色所在的時差", async () => {
  const { loadCharacters, saveCharacters } = await import("../../lib/character-storage");
  const all = loadCharacters();
  saveCharacters(all.map(c => ({ ...c, timeZone: "Asia/Tokyo" })));
  await cp.generateCheckPhoneTelegram(CHAR);
  assert.ok(sent().includes("YYYY-MM-DDTHH:mm:ss+09:00") && !sent().includes("+08:00"));
  saveCharacters(all);
  assert.equal(zoneOffsetLabel("UTC"), "+00:00");
  assert.equal(zoneOffsetLabel("America/New_York", new Date("2026-12-26T00:00:00Z")), "-05:00");
  assert.equal(zoneOffsetLabel("不存在"), "+08:00");
});

test("聊天、批次：真的有上一次才說延續", async () => {
  await cp.generateCheckPhoneChat(CHAR);
  assert.ok(sent().includes("只有真實會話資料就是第一次生成"));
  assert.ok(!sent().includes("不為空") && !sent().includes("[私聊] 區塊"));
  const { savePhoneSnapshot } = await import("../../lib/checkphone-storage");
  await savePhoneSnapshot({ id: `${CHAR}:notes`, characterId: CHAR, appId: "notes", payload: { headerTitle: "備忘錄", headerSubtitle: "", notes: [{ id: "n1", title: "買燈油", preview: "", body: "記得買燈油", tagLabel: "", updatedLabel: "", pinned: false, tone: "ivory" }] }, updatedAt: new Date().toISOString() } as never);
  await cp.generateCheckPhoneAppBatch(CHAR, ["chat", "notes", "email"]);
  assert.ok(sent().includes("[備忘錄上次快照]"));
  assert.ok(sent().includes("沒有上次的快照，是第一次生成，不要寫成重新整理或延續：chat、email。"));
  assert.ok(sent().includes("email（信箱）"));
});

test("欄位改名：新舊標籤讀出來的內容一樣", async () => {
  const iso = new Date(Date.now() - 3_600_000).toISOString();
  const wrap = (id: string) => {
    const text = oldSections.get(id)!;
    const body = text.slice(text.indexOf("輸出格式"));
    return body.slice(body.indexOf("\n[") >= 0 && body.indexOf("\n[") < body.indexOf("\n#") ? body.indexOf("\n[") : body.indexOf("\n#"), body.search(/\n(規則|格式要求)：/))
      .replace(/<ISO 8601 時間>|<?YYYY-MM-DDTHH:mm:(ss|00)\+08:00>?/g, iso).replace(/^(\[[^\]]*(量|數|贊|讚|粉絲|關注|點贊|收藏|轉發|Karma|互關|熱度|被關注|想看|想讀|回應|評論)\]).*$/gm, "$112")
      .replace(/^(\[(已贊|已收藏|未讀)\]).*$/gm, "$1是").replace(/<影片時長>/g, "10:00").replace(/<已看時間>/g, "05:00")
      .replaceAll("{{char}}", CHAR_NAME).replace(/direct 或 group/g, "direct").replace(/incoming 或 outgoing/g, "incoming").replace(/[<>]/g, "");
  };
  const names: Record<string, string> = { douyin: "Douyin", x: "X", reddit: "Reddit", youtube: "Youtube", instagram: "Instagram", weibo: "Weibo", xiaohongshu: "Xiaohongshu", email: "Email", assets: "Assets", messages: "Messages" };
  const read = async (id: string, text: string) => {
    reply = text;
    const fn = apps().find(k => k.toLowerCase() === `generatecheckphone${names[id].toLowerCase()}`)!;
    const result = await cp[fn](CHAR) as { payload: unknown; error?: string };
    assert.ok(result.payload, `${id}：${result.error}`);
    return toCurrentCheckPhoneWording(JSON.stringify(result.payload)).replace(/"[^"]*(generatedAt|updatedAt)[^"]*":"[^"]*"/g, "");
  };
  for (const id of Object.keys(names)) {
    const oldText = wrap(id);
    const newText = toCurrentCheckPhoneWording(oldText);
    assert.notEqual(newText, oldText, id);
    assert.equal(await read(id, newText), await read(id, oldText), id);
  }
  reply = wrap("reddit").replace("#Comments", "#留言").replace("##評論1", "##留言1");
  assert.equal(((await cp.generateCheckPhoneReddit(CHAR)) as { payload: { comments: unknown[] } }).payload.comments.length, 1);
  reply = "好。";
  assert.deepEqual(["評論2", "留言 2", "2"].map(parseReplyTargetNumber), [2, 2, 2]);
  assert.ok(Number.isNaN(parseReplyTargetNumber("小滿")));
});

test("備忘錄、相簿、閱讀的時間：日期換算成昨天幾點，舊資料原樣", () => {
  const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(21, 14, 0, 0);
  const p = (n: number) => String(n).padStart(2, "0");
  assert.equal(formatCheckPhoneTimeLabel(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T21:14`), "昨天 21:14");
  for (const old of ["今天 21:14", "上週", "", "2026年3月1日"]) assert.equal(formatCheckPhoneTimeLabel(old), old);
});

test("日曆：格式只寫一份、跨夜寫清楚、講明使用者是誰", async () => {
  const { generateWeeklyCalendarSchedule } = await import("../../lib/calendar-engine");
  const { generateScheduleBatches } = await import("../../lib/calendar-batch");
  const d = new Date(); d.setDate(d.getDate() - d.getDay() + 7);
  const p = (n: number) => String(n).padStart(2, "0");
  const week = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  sink.length = 0;
  await generateWeeklyCalendarSchedule("character", CHAR, week);
  const single = sink[0].messages.map(textOf).join("\n");
  sink.length = 0;
  await generateScheduleBatches([CHAR], week);
  const batch = sink[0].messages.map(textOf).join("\n");
  for (const text of [single, batch]) {
    assert.equal(text.split("YYYY-MM-DD|週幾").length - 1, 1);
    assert.equal(text.split("前一段到 23:59，後一段從隔天 00:00 開始").length - 1, 1);
    assert.ok(!text.includes("周幾") && !text.includes("真的沒有地點才寫"));
  }
  assert.ok(batch.includes(`使用者就是「${USER_NAME}」`));
  assert.ok(!batch.includes("{{"));
});

test("日曆舊預設：沒改過的換成新的，改過一行就整段照原樣", () => {
  const fresh = freshPrompts.find(p => p.content.includes("<calendar_generation_instruction>"))!.content;
  const oldRules = ["- 每行只輸出一條日程，不要輸出標題、說明、編號、專案符號或程式碼塊", "- 必須嚴格使用這個格式：YYYY-MM-DD|周幾|開始時間|結束時間|地點|emoji|事項", "- emoji 段填一個最貼合該事項的表情符號（如 🏃 📚 🎬），想不到合適的就寫“無”", "- 開始時間和結束時間必須使用24小時制 HH:MM", "- 作息時間不受限制，可以按{{char}}的生活方式安排早起、深夜甚至通宵的事項", "- 每一天最多 5 條日程，寧缺毋濫", "- 地點不確定時寫“無”", "- 星期幾要與日期匹配", "- 事項要具體自然，符合{{char}}近期生活節奏", "- 應優先參考已有日程，避免無意義地推翻已經存在的安排", "", "示例：", "2026-03-16|週一|09:00|11:30|公司會議室|💼|部門週會", "2026-03-17|週二|19:00|21:00|家裡|🎬|整理書櫃並看電影"].join("\n");
  const at = fresh.indexOf("- 格式、日期、條數");
  const stored = `${fresh.slice(0, at)}${oldRules}\n</calendar_generation_instruction>`;
  assert.equal(adaptPresetFactoryText(stored), fresh);
  assert.ok(adaptPresetFactoryText(stored.replace("- 星期幾要與日期匹配", "- 我想要每天都去看海")).includes("- 我想要每天都去看海"));
});

test("手記：有 quote 範例、長度與塗改怎麼寫；舊預設沒改過的行跟著換", async () => {
  const { generateDiaryEntryForCharacter } = await import("../../lib/diary-entry-engine");
  sink.length = 0;
  await generateDiaryEntryForCharacter(CHAR, []).catch(() => undefined);
  const text = sent();
  for (const want of ['{"type":"quote"', "150 到 400 字", "body 只放改過的句子", "吐槽、待辦、回顧"]) assert.ok(text.includes(want), want);
  assert.ok(!text.includes("復盤"));
  const example = JSON.parse(text.split("\n").find(line => line.startsWith('{"title":"標題"'))!);
  assert.equal(example.blocks.length, 5);
  const stored = "<diary_entry_instruction>\n- 日記不是正式報告，可以是碎碎念、記錄、吐槽、待辦、復盤、塗改痕跡或夾一張文字圖片。\n- 我的規則：復盤一定要有\n</diary_entry_instruction>";
  assert.ok(adaptPresetFactoryText(stored).includes("待辦、回顧") && adaptPresetFactoryText(stored).includes("- 我的規則：復盤一定要有"));
});

test("專注、背單字：帶現在時間、使用者資料、世界觀；沒設定的不留空標籤，記帳不受影響", async () => {
  const focus = await import("../../lib/focus");
  const { sayVocabCheer } = await import("../../lib/vocab");
  const { saveUserIdentities } = await import("../../lib/settings-storage");
  const ask = async () => {
    sink.length = 0;
    await focus.sayFocusEnd({ id: "f", characterId: CHAR, phase: "focus", minutes: 25, calls: 0, lines: {}, fired: {} } as never);
    await sayVocabCheer(CHAR, 20, 3);
    assert.equal(sink.length, 2);
    return sink.map(s => textOf(s.messages[0]));
  };
  await setWorldView("parallel");
  for (const text of await ask()) {
    assert.ok(/當前系統時間：\d+年/.test(text));
    assert.ok(text.includes(`${USER_NAME}的資料：簡介：開花店的人，怕打雷。`));
    assert.ok(text.includes("世界觀：你在另一個真實世界"));
  }
  await setWorldView("default");
  saveUserIdentities([{ id: "u1", name: USER_NAME, bio: "長".repeat(900) } as never]);
  for (const text of await ask()) {
    // 只數她的簡介留了多少：固定規則長短會變，不拿整段的字數來守
    const kept = text.split("長").length - 1;
    assert.ok(kept > 0 && kept <= 400, `簡介留了 ${kept} 字`);
    assert.ok(!text.includes("世界觀"));
  }
  saveUserIdentities([{ id: "u1", name: USER_NAME } as never]);
  for (const text of await ask()) assert.ok(!text.includes("的資料：") && !text.includes("undefined"));
  const { generateCompanionText } = await import("../../lib/companion-line");
  await generateCompanionText(CHAR, () => "記了一筆帳。", "請說這一句。", 40, 120);
  assert.ok(!sent().includes("當前系統時間"));
});
