// 平行、架空：兩邊所在地一起送時寫明不在同一個世界，不算距離；同世界、相隔兩地不變；她寫的補充原文照送。
import { newChar } from "./helpers/memory-kit";
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadChatMessages, loadChatSessions, pushChatMessage } from "../../lib/chat-storage";
import { saveUserIdentities } from "../../lib/settings-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { buildAppRealWorldBlock, buildHomesLine, buildRealWorldGroupBlock } from "../../lib/real-world/prompt";
import { defaultRealWorldCharacter, defaultRealWorldSettings, saveRealWorldSettings } from "../../lib/real-world/types";

const NOTE = "只有燈塔亮的晚上，周遠能走進小晴的房間。", APART = "不在同一個世界，禁止算兩地的距離、路程、車程";
const { id, sid } = newChar({ name: "周遠", timeZone: "Asia/Taipei" });
saveUserIdentities([{ id: "me", name: "小晴" } as never]);
function world(over: Record<string, unknown>) {
  const base = defaultRealWorldSettings();
  saveRealWorldSettings({ ...base, user: { ...base.user, city: "高雄市" }, characters: { [id]: { ...defaultRealWorldCharacter(), city: "臺北市", virtualName: "雲港", ...over } } } as never);
}
async function all(): Promise<Record<string, string>> {
  const session = loadChatSessions().find(item => item.id === sid)!, out: Record<string, string> = {};
  for (const [name, options] of Object.entries({ 線上: { appTags: ["chat", "text"] }, 線下: { appTags: ["chat", "offline"] }, 主動: { appTags: ["chat", "text", "timed_wake"], timedWakeElapsedMinutes: 90 } })) out[name] = (await buildChatPromptMessages(session, loadChatMessages(sid), options as never)).llmMessages.map(item => String(item.content)).join("\n");
  out.劇情等 = buildAppRealWorldBlock({ characterId: id, characterName: "周遠", userName: "小晴" });
  out.群聊 = buildRealWorldGroupBlock([{ id, name: "周遠" }], "小晴");
  out.夢境 = buildHomesLine(id, "周遠", "小晴");
  return out;
}

test("平行、架空：線上、線下、主動、劇情、群聊、夢境都寫明，只寫一次", async () => {
  pushChatMessage({ sessionId: sid, role: "user", content: "周遠" } as never);
  for (const worldView of ["parallel", "aware_fiction"]) {
    world({ worldView, worldNote: NOTE });
    for (const [name, text] of Object.entries(await all())) {
      assert.equal(text.split(APART).length, 2, `${worldView} ${name}`);
      assert.ok(text.includes("怎麼過去照世界觀補充"), name);
      if (name !== "夢境") assert.ok(text.includes(NOTE), name);
    }
  }
  world({ worldView: "parallel", virtualName: "" });
  const bare = buildAppRealWorldBlock({ characterId: id, characterName: "周遠", userName: "小晴" });
  assert.match(bare, /你所在地：你的世界（不要說出真實城市；和小晴不在同一個世界/); assert.doesNotMatch(bare, /臺北|照世界觀補充/);
});

test("同世界、相隔兩地、沒選的不變", async () => {
  for (const worldView of ["same", "same_far", "default"]) {
    world({ worldView, worldNote: NOTE });
    for (const [name, text] of Object.entries(await all())) assert.ok(!text.includes("禁止算兩地"), `${worldView} ${name}`);
  }
});
