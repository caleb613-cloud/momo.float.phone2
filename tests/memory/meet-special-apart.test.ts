// 平行、架空選「特殊方式」：聊天裡見不到、不約見面，線上的約照舊；別的世界觀和「可以、偶爾」照舊。她寫的方式每一處原樣送到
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
import { meetingInviteAllowed } from "../../lib/world-setting-priority";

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

test("只有平行、架空的特殊方式改成不約見面，其他每一種都照舊", () => {
  const allowed = (worldView: WorldView, meetMode: MeetMode) => { set({ worldView, meetMode, meetNote: NOTE }); return meetingInviteAllowed(CHAR); };
  const modes: MeetMode[] = ["", "yes", "sometimes", "no", "special"];
  const want: Record<string, boolean[]> = { default: [true, true, true, false, true], same: [true, true, true, false, true], same_far: [true, true, true, false, true], parallel: [false, true, true, false, false], aware_fiction: [false, true, true, false, false], ai_self: [false, false, false, false, false] };
  for (const { id } of WORLD_VIEWS) assert.deepEqual(modes.map(mode => allowed(id, mode)), want[id], id);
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
