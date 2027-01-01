// 越聊越衝：他連兩輪都在頂回去才提醒；一輪、隔了一輪、普通反問、平常逗人、真的在吵架都不提醒。
import "./helpers/memory-kit";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isSharp, sharpLine, sharpStreak } from "../../lib/sharp-turns";

let at = Date.parse("2026-12-30T12:00:00Z");
const line = (role: string, content: string, who?: string) => ({ id: String(at += 60_000), sessionId: "s", role, content, senderCharacterId: who, createdAt: new Date(at).toISOString() });
const her = (text: string) => line("user", text), him = (text: string, who?: string) => line("assistant", text, who);
const run = (...lines: unknown[]) => sharpStreak(lines as never);

test("連兩輪撂話才提醒；好幾個泡泡合起來看", () => {
  assert.equal(run(her("恐怖片耶"), him("你敢看嗎"), her("敢啊"), him("好啊"), him("到時候看誰先躲"), her("🥺")), true);
  assert.equal(run(her("才沒有"), him("裝委屈都是假的"), her("哪有"), him("下次見面我親自驗收"), her("好嘛")), true);
  assert.equal(run(her("恐怖片耶"), him("你敢看嗎"), her("敢啊")), false);
  assert.equal(run(him("你敢看嗎"), her("敢啊"), him("那週六去看，我買票"), her("好"), him("看誰先躲"), her("🥺")), false);
  assert.equal(run(him("你敢看嗎"), her("敢啊"), him("看誰先躲"), her("好"), him("爆米花要甜的還是鹹的"), her("甜的")), false);
});

test("普通反問、平常逗人、吃醋、嘴硬不算", () => {
  for (const text of ["你吃了沒？", "你在哪裡？", "誰先到就先點餐", "下次見面再拿給你", "我在樓下等著", "回去再說，我在開車", "他是誰，你們很熟？", "我才沒有吃醋", "笨蛋，又忘了帶傘", "你還想吃什麼", "不敢相信，真的下雪了", "你是不是又熬夜了", "我不敢吃辣", "到時候我去接你", "你試試看這家的湯", "跑不動了", "你要不要試試？"]) assert.equal(isSharp(text), false, text);
  for (const text of ["你敢看嗎", "看誰先不敢看", "誰先不敢看誰就輸", "你給我等著", "有本事你就來", "下次見面看你往哪躲", "我親自驗收", "心虛了？", "少跟我裝可憐"]) assert.equal(isSharp(text), true, text);
});

test("真的在吵架、隔了很久不提醒", () => {
  assert.equal(run(her("我真的很生氣"), him("你敢說你沒有嗎"), her("你根本不在乎，我要哭了"), him("你給我等著"), her("不想理你")), false);
  const old = [him("你敢看嗎"), her("敢啊"), him("看誰先躲")]; at += 7 * 3_600_000;
  assert.equal(run(...old, her("早安")), false);
});

test("群聊只看那個人、只提醒那個人；線下不加", () => {
  const talk = [her("恐怖片耶"), him("你敢看嗎", "a"), him("我買票", "b"), her("敢"), him("看誰先躲", "a"), him("爆米花我請", "b"), her("🥺")] as never;
  assert.deepEqual([sharpStreak(talk, "a"), sharpStreak(talk, "b")], [true, false]);
  assert.match(sharpLine("周遠"), /^周遠前兩輪.*禁止再加碼.*其他人照常/); assert.match(sharpLine(), /^你前兩輪.*平常對對方的樣子.*真的在吵架時不算/);
  assert.match(readFileSync("lib/chat-engine.ts", "utf8"), /sharp: !session\.isGroup && !isOfflineMode/);
  assert.match(readFileSync("lib/group-chat-engine.ts", "utf8"), /const online = !isOfflineMode && !promptProfile[\s\S]*if \(online\) for \(const \{ character \} of members\) if \(sharpStreak\(history, character\.id\)\) hints\.push/);
});
