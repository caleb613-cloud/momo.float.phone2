// 他會不會主動約當面見、說好的見面算不算：平行、架空的特殊方式兩樣都不行；遠距離不主動約、說好了算；其他照舊。她寫的方式每一處原樣送到
import "./helpers/env";
import "./helpers/fake-idb";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { CHAR, USER_NAME, restedPlaces, sentFrom, setupRested, type Place } from "./helpers/rested-places";
import type { Captured } from "./helpers/her-setup";
import { buildUserPlanRules } from "../../lib/calendar-engine";
import { inviteWayText } from "../../lib/float-invites";
import { resolveAfterOffline } from "../../lib/now-moment";
import { isRemotePeek } from "../../lib/peek-phone";
import { defaultRealWorldCharacter, loadRealWorldSettings, MEET_NOTE_MAX, saveRealWorldSettings, WORLD_VIEWS, type MeetMode, type RealWorldCharacter, type WorldView } from "../../lib/real-world/types";
import { isUserPromise, loadUserPlanContext } from "../../lib/schedule-user-plan";

/** 測試用的見面方式，沒有角色名 */
const NOTE = "用手機聊天時見不到面，也不能約見面。對方打開遊戲時，就是真的到你的世界來見你：主線、你們一起經歷的卡、世界書寫的事、每週夾娃娃都算。劇情、線下的場景也是真的見到";
const sink: Captured[] = [];
let places: Place[] = [];
before(async () => {
  await setupRested(sink);
  const group = await import("../../lib/group-chat-engine"), chat = await import("../../lib/chat-storage");
  places = [...await restedPlaces(), { name: "群聊線下", run: () => group.generateGroupOfflineChatCompletion(chat.loadChatSessions().find(s => s.id === "g_rest")!, chat.loadChatMessages("g_rest")) }];
});
const set = (over: Partial<RealWorldCharacter>, id = CHAR) => { const s = loadRealWorldSettings(); saveRealWorldSettings({ ...s, characters: { ...s.characters, [id]: { ...defaultRealWorldCharacter(), ...over } } }); };
const sent = async (name: string) => { const got = await sentFrom(sink, places.find(place => place.name === name)!); assert.equal(got.length, 1, name); return got[0]; };

/** 每格依序：私聊附不附邀請卡、主動邀約約什麼、說好的見面算不算數（日程）、陪專注時人在哪、看手機是不是隔著螢幕 */
const YES = "附 出門 算 在旁邊 當面", SOME = "附 有時出門 算 隔著手機 當面", NEVER = "不附 線上 不算 隔著手機 分享畫面", OWN = "附 照她寫的 算 照見面方式 當面";
const FAR = "不附 線上 算 隔著手機 當面", FAR_SPECIAL = "不附 線上 算 照見面方式 當面";
const TABLE: Record<WorldView, Record<"沒選" | "yes" | "sometimes" | "no" | "special", string>> = {
  default: { 沒選: YES, yes: YES, sometimes: SOME, no: NEVER, special: OWN },
  same: { 沒選: YES, yes: YES, sometimes: SOME, no: NEVER, special: OWN },
  same_far: { 沒選: FAR, yes: YES, sometimes: FAR, no: NEVER, special: FAR_SPECIAL },
  parallel: { 沒選: NEVER, yes: YES, sometimes: SOME, no: NEVER, special: NEVER },
  aware_fiction: { 沒選: NEVER, yes: YES, sometimes: SOME, no: NEVER, special: NEVER },
  ai_self: { 沒選: NEVER, yes: NEVER, sometimes: NEVER, no: NEVER, special: NEVER },
};

test("每種世界觀 × 每種見面方式：邀請卡、主動邀約、日程、陪專注、看手機", async () => {
  for (const { id } of WORLD_VIEWS) for (const [mode, want] of Object.entries(TABLE[id])) {
    set({ worldView: id, meetMode: mode === "沒選" ? "" : mode as MeetMode, meetNote: mode === "special" ? NOTE : "" });
    const way = inviteWayText(CHAR), focus = await sent("陪專注");
    assert.equal([
      (await sent("私聊")).includes("[邀請見面]") ? "附" : "不附",
      /^約你出門/.test(way) ? "出門" : /^有時約見面/.test(way) ? "有時出門" : /^照你們/.test(way) ? "照她寫的" : "線上",
      loadUserPlanContext(CHAR).canMeet ? "算" : "不算",
      focus.includes("你在旁邊陪伴") ? "在旁邊" : focus.includes("人在不在旁邊照你們見面的方式") ? "照見面方式" : "隔著手機",
      isRemotePeek(CHAR) ? "分享畫面" : "當面",
    ].join(" "), want, `${id} ${mode}`);
  }
});

test("遠距離：主動邀約一律約線上的事，沒有「有時約出門」；選可以見面才約出門；說好的見面照樣排得進日程", async () => {
  for (const meetMode of ["", "sometimes", "special"] as MeetMode[]) {
    set({ worldView: "same_far", meetMode, meetNote: meetMode === "special" ? NOTE : "" }); // 邀約這個入口的隨機固定是 0：會抽到出門的一定抽到
    const text = await sent("主動邀約"); assert.match(text, new RegExp(`你和${USER_NAME}相隔兩地，這次只約線上的事。`), meetMode); assert.doesNotMatch(text, /出門走走|沒辦法實體見面/);
    assert.equal(isUserPromise({ title: `去找${USER_NAME}`, source: "generated", kind: "meetup" }, loadUserPlanContext(CHAR)), true, meetMode);
  }
  set({ worldView: "same_far", meetMode: "yes" }); assert.match(await sent("主動邀約"), /出門走走/);
  set({ worldView: "same", meetMode: "sometimes" }); assert.match(await sent("主動邀約"), /出門走走/);
  assert.equal(resolveAfterOffline({ characterId: CHAR, texting: false, offlineAt: 900, lastAt: 0, nowMs: 1000 }), "together");
});

test("主動約她：平行的特殊方式只約線上的事；同世界的特殊方式照她寫的約", async () => {
  set({ worldView: "parallel", meetMode: "special", meetNote: NOTE });
  const online = await sent("主動邀約"); assert.match(online, /一起做一件線上的事/); assert.doesNotMatch(online, /想主動約[^\n]*出門走走|邀約的內容與地點要符合這個設定/);
  assert.match(inviteWayText(CHAR), /線上的事/);
  set({ worldView: "same", meetMode: "special", meetNote: "只在燈會那天" });
  assert.match(await sent("主動邀約"), /只能用特殊的方式見面：只在燈會那天。你想主動約/); assert.match(inviteWayText(CHAR), /照你們能見面的方式/);
});

test("私聊、主動、通話沒有見面邀請卡；排日程不排當面見，線上約好的照算；陪專注、看手機隔著手機", async () => {
  set({ worldView: "same", meetMode: "special", meetNote: NOTE }); assert.match(await sent("私聊"), /\[邀請見面\]/);
  set({ worldView: "parallel", meetMode: "special", meetNote: NOTE });
  for (const name of ["私聊", "私聊他先開口", "私聊通話", "群聊"]) assert.doesNotMatch(await sent(name), /\[邀請見面\]/, name);
  const plan = loadUserPlanContext(CHAR); assert.equal(plan.canMeet, false);
  assert.match(buildUserPlanRules(USER_NAME, plan.canMeet).join(""), /禁止排跟使用者見面[^。]*。約好的只可能是線上的事（打遊戲、通話、一起看片）/);
  const item = { title: `跟${USER_NAME}打遊戲`, source: "generated" as const };
  assert.equal(isUserPromise({ ...item, agreed: true }, plan), true); assert.equal(isUserPromise({ ...item, kind: "meetup" }, plan), false); assert.equal(isUserPromise({ ...item, kind: "meetup", source: "manual" }, plan), true);
  assert.match(await sent("陪專注"), /你隔著手機陪著/); assert.equal(isRemotePeek(CHAR), true);
});

test("沒寫描述的特殊方式：剛結束線下，旁白照舊算見過面", () => {
  const after = () => resolveAfterOffline({ characterId: CHAR, texting: false, offlineAt: 900, lastAt: 0, nowMs: 1000 });
  set({ worldView: "parallel", meetMode: "special" }); assert.equal(after(), "meet");
  set({ worldView: "parallel" }); assert.equal(after(), "together");
});

test("她寫的見面方式一個字都沒少：私聊、主動、通話、線下、群聊、群聊線下都原樣送到；劇情、漫卷照故事自己的見面規則", async () => {
  assert.ok(NOTE.length <= MEET_NOTE_MAX, String(NOTE.length));
  set({ worldView: "parallel", meetMode: "special", meetNote: NOTE });
  assert.equal(loadRealWorldSettings().characters[CHAR].meetNote, NOTE);
  for (const name of ["私聊", "私聊他先開口", "私聊通話", "私聊線下", "群聊", "群聊線下", "日記", "朋友圈貼文", "時光信"]) assert.ok((await sent(name)).includes(`只能用特殊的方式見面：${NOTE}`), name);
  for (const name of ["劇情", "漫卷續寫與選項"]) assert.match(await sent(name), new RegExp(`${USER_NAME}就在同一個世界、同一個地方，見得到面`), name);
});
