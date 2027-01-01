// 她自己寫了怎樣算見面（特殊方式的描述、世界觀補充）：線下、劇情、回到聊天、此刻都照她寫的，同一份請求前後一致；沒寫的一字不差
import "./helpers/env";
import Dexie from "dexie";
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { CHAR, CHAR_NAME, OTHER, USER_NAME, restedPlaces, sentFrom, setupRested, type Place } from "./helpers/rested-places";
import type { Captured } from "./helpers/her-setup";
import * as bridge from "../../lib/chat-offline-bridge";
import { afterOfflineModeLine } from "../../lib/now-moment";
import { defaultRealWorldCharacter, loadRealWorldSettings, saveRealWorldSettings, type RealWorldCharacter } from "../../lib/real-world/types";
import { GROUP_OFFLINE_MET_LINE, OFFLINE_MET_LINE, GROUP_OFFLINE_OWN_MEET_LINE, GROUP_OFFLINE_WORLD_SETTING_LINE, OFFLINE_OWN_MEET_LINE, OFFLINE_WORLD_SETTING_LINE } from "../../lib/world-setting-priority";

const NOTE = "用手機聊天時見不到面，也不能約見面。對方打開遊戲時，就是真的到你的世界來見你：主線、你們一起經歷的卡、世界書寫的事、每週夾娃娃都算。劇情、線下的場景也是真的見到";
const SPECIAL = { worldView: "parallel", meetMode: "special", meetNote: NOTE } as const, NOTED = { worldView: "parallel", worldNote: "抽到卡才算見面" } as const;
// 測試環境沒有資料庫：讀到空表，寫入一律成功
const table = Object.getPrototypeOf((new Dexie("stub") as unknown as { Table: { prototype: object } }).Table.prototype) as Record<string, unknown>;
table.toArray = async () => [];
for (const name of ["put", "bulkPut", "delete", "bulkDelete", "clear"]) table[name] = async () => undefined;
(Dexie.prototype as unknown as Record<string, unknown>).transaction = async (...args: unknown[]) => (args.at(-1) as () => unknown)();
const sink: Captured[] = [];
let places: Place[] = [];
before(async () => {
  await setupRested(sink);
  const group = await import("../../lib/group-chat-engine"), chat = await import("../../lib/chat-storage");
  places = [...await restedPlaces(), { name: "群聊線下", run: () => group.generateGroupOfflineChatCompletion(chat.loadChatSessions().find(s => s.id === "g_rest")!, chat.loadChatMessages("g_rest")) }];
});
const set = (over: Partial<RealWorldCharacter>, id = CHAR) => { const s = loadRealWorldSettings(); saveRealWorldSettings({ ...s, characters: { ...s.characters, [id]: { ...defaultRealWorldCharacter(), ...over } } }); };
beforeEach(() => { set({}); set({}, OTHER); });
const named = (text: string) => text.replaceAll("{{user}}", USER_NAME).replaceAll("{{char}}", CHAR_NAME);
const sent = async (name: string) => { const got = await sentFrom(sink, places.find(place => place.name === name)!); assert.equal(got.length, 1, name); return got[0]; };
const once = (text: string, line: string) => assert.equal(text.split(line).length - 1, 1, line);
/** 沒寫自己見面規則的幾種設定 */
const PLAIN: Partial<RealWorldCharacter>[] = [{}, { worldView: "parallel" }, { worldView: "parallel", meetMode: "yes" }, { worldView: "same", meetMode: "no" }, { worldView: "parallel", meetMode: "special" }, { worldView: "same", meetMode: "yes", meetNote: "以前寫的" }];

test("私聊線下：寫了的照她寫的，沒寫的是原句", async () => {
  set(NOTED); const noted = await sent("私聊線下"); once(noted, named(OFFLINE_OWN_MEET_LINE)); assert.ok(!noted.includes(named(OFFLINE_WORLD_SETTING_LINE)));
  for (const plain of PLAIN.filter(item => item.meetMode !== "yes")) { set(plain); const text = await sent("私聊線下"); once(text, named(OFFLINE_WORLD_SETTING_LINE)); assert.doesNotMatch(text, /算真的見到|現在是線下，就是/); }
});

test("私聊線下、選了見得到面：只有「見得到」一種說法，照見面方式開場；線上照舊", async () => {
  for (const own of [{ ...SPECIAL, worldNote: "平常和她靠手機聯絡。" }, { worldView: "parallel", meetMode: "yes" }, { worldView: "same_far", meetMode: "sometimes" }] as Partial<RealWorldCharacter>[]) {
    set(own); const text = await sent("私聊線下");
    once(text, named(OFFLINE_MET_LINE)); once(text, "現在是線下，就是設定的見面方式裡見到面的時候：照那個方式開場、帶場景");
    assert.doesNotMatch(text, /寫成想像|無法真的見面|不寫成真的見了面|平常和對方靠手機|包含能不能見面、怎樣算見面，都照這段|照補充/);
    if (own.worldNote) { assert.ok(text.includes(own.worldNote)); assert.match(text, /裡面說的平常怎麼聯絡，是線上聊天的時候/); assert.ok(text.includes(NOTE)); }
  }
  set({ ...SPECIAL, worldNote: "平常和她靠手機聯絡。" }); const online = await sent("私聊");
  assert.match(online, /平常和對方靠手機相通/); assert.match(online, /包含能不能見面、怎樣算見面，都照這段/); assert.doesNotMatch(online, /現在是線下，就是/);
});

test("群聊線下：有一位寫了就加例外，沒寫的那位照舊受前半句管；都沒寫是原句", async () => {
  set(SPECIAL); set({ worldView: "same" }, OTHER);
  const text = await sent("群聊線下"); once(text, named(GROUP_OFFLINE_OWN_MEET_LINE)); assert.ok(named(GROUP_OFFLINE_OWN_MEET_LINE).startsWith(named(GROUP_OFFLINE_WORLD_SETTING_LINE).slice(0, -1)));
  assert.ok(text.includes(`現在是線下，就是${CHAR_NAME}和${USER_NAME}設定的見面方式裡見到面的時候`));
  set(SPECIAL, OTHER); const both = await sent("群聊線下"); once(both, named(GROUP_OFFLINE_MET_LINE)); assert.doesNotMatch(both, /可寫成想像|平常靠手機和/); set({ worldView: "same" }, OTHER);
  set({ worldView: "parallel" }); const plain = await sent("群聊線下"); once(plain, named(GROUP_OFFLINE_WORLD_SETTING_LINE)); assert.doesNotMatch(plain, /算真的見到/);
});

test("劇情：寫了的加例外，並帶上她寫的見面方式（只有特殊方式才有）；沒寫的是原句；漫卷沒有這句", async () => {
  set(SPECIAL); const text = await sent("劇情");
  once(text, `${bridge.STORY_NOT_REAL_LINE.slice(0, -1)}；設定寫明劇情算真的見到的，照設定。設定寫的見面方式（只用在${CHAR_NAME}身上）：${NOTE}`); once(text, NOTE);
  set(NOTED); const noted = await sent("劇情"); once(noted, "設定寫明劇情算真的見到的，照設定。"); assert.doesNotMatch(noted, /設定寫的見面方式/);
  for (const plain of PLAIN) { set(plain); const got = await sent("劇情"); once(got, bridge.STORY_NOT_REAL_LINE); assert.doesNotMatch(got, /照設定。設定寫的|算真的見到/); }
  set(SPECIAL); const vn = await sent("漫卷續寫與選項"); assert.doesNotMatch(vn, /故事外禁止當成|不是真的發生過的事/);
});

test("劇情後回到聊天：標題和提示一致，沒寫的兩句都是原句", async () => {
  const story = await import("../../lib/story-storage"); await story.hydrateStoryStorage();
  const session = story.createOrGetStorySession(CHAR);
  for (const [role, rawContent] of [["user", "我走過去坐下"], ["assistant", "<content>他把傘收起來，往旁邊挪了一格。</content>"]] as const) story.pushStoryMessage({ sessionId: session.id, role, rawContent } as never);
  set(SPECIAL); const text = await sent("私聊");
  once(text, bridge.BACK_TO_CHAT_HINT_STORY_OWN); once(text, "### 你們剛剛一起寫的劇情\n"); assert.ok(text.includes(NOTE)); assert.doesNotMatch(text, /剛剛一起寫的劇情（/);
  for (const plain of PLAIN) { set(plain); const got = await sent("私聊"); once(got, bridge.BACK_TO_CHAT_HINT_STORY); once(got, "### 你們剛剛一起寫的劇情（故事情節，不是真的發生）\n"); }
});

test("線下切入點、此刻：只有特殊方式改；世界觀補充和其他見不到面的照舊", async () => {
  const offline = await import("../../lib/chat-offline-storage"), chat = await import("../../lib/chat-storage");
  const hints = async () => { const all: string[] = [], id = chat.createOrGetSession(CHAR).id; for (let i = 0; i < 14; i++) { all.push(await sent("私聊線下")); offline.appendChatOfflineTurn({ sessionId: id, userContent: "嗯", assistantContent: `第${i}段`, summary: "", summaryTag: "summary" }); } offline.clearChatOfflineTurns(id); return all.join("\n"); };
  set(SPECIAL); assert.match(await hints(), /切入點[^\n]*兩人之間/);
  set({ worldView: "same", meetMode: "no", worldNote: "抽到卡才算見面" }); assert.doesNotMatch(await hints(), /切入點[^\n]*兩人之間/);
  offline.appendChatOfflineTurn({ sessionId: chat.createOrGetSession(CHAR).id, userContent: "嗯", assistantContent: "他笑了", summary: "", summaryTag: "summary" });
  set(SPECIAL); const now = await sent("看他此刻"); once(now, "剛結束和對方一起的那段，寫他之後"); assert.doesNotMatch(now, /不是真的見面/);
  const { NOW_CACHE_KEY } = await import("../../lib/now-moment"), { kvRemove } = await import("../../lib/kv-db"); kvRemove(NOW_CACHE_KEY);
  set(NOTED); assert.match(await sent("看他此刻"), /那段（不是真的見面），/);
  assert.equal(afterOfflineModeLine("together", 10), "他 10 分鐘前剛結束和對方一起的那段（不是真的見面），寫他之後此刻在做什麼、什麼狀態。");
});
