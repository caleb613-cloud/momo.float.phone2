// 私聊線下：篇幅有硬下限、示例不再示範一小段、日程只帶今天剩下的和明天的重點、睡覺和即時天氣不帶進場景。
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { adaptOfflineFormatRules, buildOfflineTurnReminder } from "../../lib/chat-offline-bridge";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { SCENE_NOW, sceneCurrentSchedule } from "../../lib/group-schedule";
import { buildRealWorldGroupBlock, buildRealWorldPromptParts } from "../../lib/real-world/prompt";
import { saveLengthLimit } from "../../lib/length-limits";

const reminder = (more = {}) => buildOfflineTurnReminder({ charName: "周遠", userName: "小滿", novel: true, factoryLength: true, rand: () => 0, ...more });

test("篇幅：禁止少於 800 字，禁令後面再講一次，沒有上限", () => {
  const lines = reminder().split("\n");
  assert.match(lines.find(line => line.includes("1000 字左右是起點，不是上限"))!, /禁止少於 800 字/);
  assert.match(lines.at(-1)!, /^- 最後看篇幅：.*禁止少於 800 字。.*禁止因此寫短/);
  assert.ok(!lines.join("").includes("最多 1800"));
  // 她自己改過篇幅的不插手
  assert.ok(!reminder({ factoryLength: false }).includes("800"));
  saveLengthLimit("offline", { minChars: 1500 });
  assert.match(reminder().split("\n").at(-1)!, /禁止少於規定的最低字數/);
  assert.ok(!reminder().includes("800"));
  saveLengthLimit("offline", {});
});

test("示例只示範格式；本體照原本", () => {
  const raw = createBuiltinPreset().prompts.find(p => p.identifier === "chat_offline_format")!.content!;
  const mine = adaptOfflineFormatRules("chat_offline_format", raw);
  assert.match(mine, /## 輸出示例（只示範格式；〈〉裡是說明，禁止照抄）\n<content>〈這一輪的正文/);
  assert.ok(!mine.includes("手機扣在桌面上") && !mine.includes("剛才那件事"));
  assert.ok(adaptOfflineFormatRules("chat_offline_format", raw, undefined, true).includes("手機扣在桌面上"));
});

test("真的送出的那份：短版日程、篇幅收尾，只有一份", async () => {
  const { id, sid } = newChar({ name: "周遠" });
  const now = Date.now();
  const sent = (tags: string[]) => buildChatPromptMessages({ id: sid, contactId: id, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" } as never,
    [{ id: "u", sessionId: sid, role: "user", content: "傍晚下雨，我撐傘走過去", status: "sent", createdAt: new Date(now).toISOString() }] as never, { appTags: tags, now, noLiveLocation: true } as never)
    .then(r => r.llmMessages.map(m => String(m.content)).join("\n"));
  const offline = await sent(["chat", "offline"]), online = await sent(["chat", "text"]);
  assert.ok(offline.includes("你自己的日程") && !offline.includes("角色本週日程"));
  assert.ok(online.includes("角色本週日程"));
  assert.equal(offline.split("最後看篇幅").length, 2);
});

test("線下不帶即時天氣；睡覺不算，其他的讓給場景", () => {
  const { id } = newChar({ name: "周遠" });
  const settings = { weatherEnabled: true, holidaysEnabled: false, user: { city: "台北" }, characters: { [id]: { worldView: "same", city: "台北" } } } as never;
  const readWeather = () => ({ fetchedAt: Date.now(), temp: 17, text: "晴" }) as never;
  assert.ok(!buildRealWorldGroupBlock([{ id, name: "周遠" }], "小滿", { settings, readWeather, offline: true }).includes("天氣"));
  assert.ok(!buildRealWorldPromptParts({ characterId: id, characterName: "周遠", userName: "小滿", offline: true, includeLocation: true, location: { kind: "near", zoneName: "宿舍", at: Date.now() } as never } as never).live.join("").includes("宿舍"));
  assert.equal(sceneCurrentSchedule(id, new Date(), "無"), SCENE_NOW);
  assert.equal(sceneCurrentSchedule(id, new Date(), "09:00-10:00 修船", true), SCENE_NOW, "場景演起來了就照場景");
  assert.match(sceneCurrentSchedule(id, new Date(), "09:00-10:00 修船"), /就照場景，這條不算/);
});

test("群聊線下：最後提醒只選一兩位主力，禁止照名單輪流；篇幅同樣有下限", () => {
  const lines = reminder({ group: true }).split("\n");
  assert.match(lines.at(-2)!, /只選 1～2 位主力角色.*禁止照成員名單的順序輪流發言/);
  assert.match(lines.at(-1)!, /禁止少於 800 字/);
  assert.ok(!reminder().includes("主力角色"));
});
