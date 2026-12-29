// 她說過不要再提的事，每個會寫角色說話、內心、敘述的入口：跑真正的入口，記下送出去的整份內容（假 API）
import { CHAR, CHAR_NAME, USER_NAME, setupStoryMeet, storyEntries } from "./story-meet-setup";
import { textOf, type Captured } from "./her-setup";

export { CHAR, CHAR_NAME, USER_NAME };
export const OTHER = "c_other", OTHER_NAME = "許和";
export const WORD = "放煙火";
/** 記憶裡只在講「她叫我別提」的那句，前後各有別的事 */
export const STOP_LINE = `昨天她又警告我一次，叫我不要一直提${WORD}的事`;
export const MEMORY = `週末一起去河堤吃了豆花。${STOP_LINE}。她下週三要考潛水執照。`;
const HOUR = 3_600_000;

export async function setupRested(sink: Captured[], now = Date.now()) {
  await setupStoryMeet(sink);
  const at = (hours: number) => new Date(now - hours * HOUR).toISOString();
  const { loadCharacters, saveCharacters } = await import("../../../lib/character-storage");
  const first = loadCharacters().find(item => item.id === CHAR)!;
  saveCharacters([first, { ...first, id: OTHER, name: OTHER_NAME }]);
  const { saveMemoryEntry } = await import("../../../lib/memory-storage");
  const own = { characterId: CHAR, sourceApp: "chat", importance: 0.9, createdAt: at(30), updatedAt: at(30), metadata: { timeSpan: at(30) } };
  await saveMemoryEntry({ ...own, id: "rest_core", type: "core", content: MEMORY } as never);
  await saveMemoryEntry({ ...own, id: "rest_long", type: "long_term", category: "daily", content: `豆花店老闆送了一把舊傘。${STOP_LINE}。` } as never);
  await saveMemoryEntry({ ...own, id: "rest_only", type: "core", content: `${STOP_LINE}。` } as never);
  const { createOrGetSession, pushChatMessage, loadChatSessions, saveChatSessions } = await import("../../../lib/chat-storage");
  const sid = createOrGetSession(CHAR).id;
  const say = (role: "user" | "assistant", content: string, hours: number) => pushChatMessage({ sessionId: sid, role, content, createdAt: at(hours) } as never);
  say("user", "晚餐吃了咖哩", 5);
  say("user", `你可以不要每天都提${WORD}嗎`, 4);
  say("assistant", `好，我不提${WORD}了`, 3.9);
  say("user", "我在曬棉被", 3);
  const gid = "g_rest";
  saveChatSessions([...loadChatSessions().map(s => ({ ...s, updatedAt: at(3) })), { id: gid, contactId: `group:${gid}`, isGroup: true, groupName: "河堤", participantIds: [CHAR, OTHER], unreadCount: 0, isPinned: false, updatedAt: at(3) } as never]);
  pushChatMessage({ sessionId: gid, role: "user", content: "大家早", createdAt: at(2) } as never);
  const d = await import("../../../lib/diary-entry-storage");
  const body = `把傘掛在門後。${STOP_LINE}。燈換好了。`;
  d.saveDiaryEntries([{ id: "d1", characterId: CHAR, characterName: CHAR_NAME, title: "門後的傘", dateLabel: "", mood: "", weather: "", tags: [], body, blocks: [{ type: "paragraph", text: body }], trigger: "manual", createdAt: at(26), updatedAt: at(26) }] as never);
  (globalThis as { window?: unknown }).window ??= globalThis;
}

/** 清單照聊天那邊的存法直接放好 */
export async function setList(words: string[], ids = [CHAR]) {
  const { kvSet } = await import("../../../lib/kv-db");
  const { RESTED_TOPICS_KEY } = await import("../../../lib/rested-topics");
  kvSet(RESTED_TOPICS_KEY, JSON.stringify(words.length ? Object.fromEntries(ids.map(id => [id, words.map(word => ({ word, said: "", at: "2026-01-01T00:00:00Z" }))])) : {}));
}

export type Place = { name: string; run: () => Promise<unknown>; /** 看預覽組出來的，不是送出的 */ preview?: true; /** 這個入口本來就不帶記憶 */ noMemory?: true };

export async function restedPlaces(): Promise<Place[]> {
  const chat = await import("../../../lib/chat-storage");
  const engine = await import("../../../lib/chat-engine");
  const group = await import("../../../lib/group-chat-engine");
  const { getWeekStartIso } = await import("../../../lib/calendar-utils");
  const session = () => chat.createOrGetSession(CHAR), groupSession = () => chat.loadChatSessions().find(s => s.id === "g_rest")!;
  const priv = (over: object) => async () => ({ messages: (await engine.buildChatPromptMessages(session(), chat.loadChatMessages(session().id), { noLiveLocation: true, ...over } as never)).llmMessages });
  const phone = await import("../../../lib/checkphone-engine");
  const xhs = await import("../../../lib/xiaohongshu-engine");
  const wall = await import("../../../lib/notewall-engine");
  const mom = await import("../../../lib/moments-engine");
  const story = await import("../../../lib/story-engine");
  const reading = await import("../../../lib/reading-engine");
  const letters = await import("../../../lib/future-letters");
  const dream = await import("../../../lib/dream-story");
  const strategy = await import("../../../lib/strategy-book");
  const peek = await import("../../../lib/peek-phone");
  const market = await import("../../../lib/black-market-storage");
  const pick = (names: string[]) => storyEntries().then(list => list.filter(item => names.includes(`${item.app}${item.name}`)));
  const told = [{ id: "s1", sessionId: "st", role: "assistant", rawContent: "<content>他把傘收起來。</content>", createdAt: new Date(Date.now() - 60_000).toISOString() }, { id: "s2", sessionId: "st", role: "user", rawContent: "我走過去坐下", createdAt: new Date(Date.now() - 30_000).toISOString() }];
  const slow = () => { const letter = { id: "fl_slow", characterId: CHAR, writtenAt: new Date(Date.now() - 80 * HOUR).toISOString(), deliverOn: letters.localDateString(new Date(Date.now() - 24 * HOUR)), title: "慢信", body: "最近常下雨。", delivered: true, deliveredAt: new Date(Date.now() - 24 * HOUR).toISOString(), from: "user", replyPending: true }; letters.saveFutureLetters([letter] as never); return letters.writeSlowLetterReply("fl_slow"); };
  return [
    { name: "私聊", preview: true, run: priv({ appTags: ["chat", "text"] }) },
    { name: "私聊通話", preview: true, run: priv({ appTags: ["chat", "voice"] }) },
    { name: "私聊他先開口", preview: true, run: priv({ appTags: ["chat", "text", "idle_wake"], timedWakeElapsedMinutes: 300 }) },
    { name: "私聊線下", preview: true, run: priv({ appTags: ["chat", "offline"] }) },
    { name: "群聊", preview: true, run: () => group.previewGroupPromptPayload(groupSession(), chat.loadChatMessages("g_rest")) },
    { name: "日記", run: async () => (await import("../../../lib/diary-entry-engine")).generateDiaryEntryForCharacter(CHAR, []) },
    { name: "便籤", run: () => wall.generateNoteWallCharacterNote(CHAR, []) },
    { name: "備忘錄", run: () => phone.generateCheckPhoneNotes(CHAR) },
    { name: "查手機聊天", run: () => phone.generateCheckPhoneChat(CHAR) },
    { name: "查手機目錄", preview: true, run: () => phone.previewCheckPhonePromptPayload(CHAR, "manifest") },
    { name: "小紅書貼文", preview: true, run: () => xhs.previewXiaohongshuPromptPayload(CHAR, "activity", []) },
    { name: "朋友圈貼文", preview: true, run: () => mom.previewMomentsPostPrompt(CHAR) },
    { name: "劇情", run: () => story.generateStoryCompletion(CHAR, told as never) },
    { name: "多人劇情", run: () => story.generateStoryCompletion(CHAR, told as never, { participantIds: [CHAR, OTHER] } as never) },
    ...(await pick(["漫卷續寫與選項", "共創寫作", "共創討論", "冒險角色回應（事件裡、自由交流）"])).map(item => ({ name: `${item.app}${item.name}`, run: item.run })),
    { name: "冒險事件裡的反應", noMemory: true, run: async () => (await import("../../../lib/map-rpg-engine")).characterReact(CHAR, "燈滅了", "", (await import("../../../lib/settings-storage")).loadApiConfigs()[0]) },
    { name: "黑市小劇場", run: async () => {
      market.copyBlackMarketTheaterToVault(market.getBlackMarketCatalog()[0]);
      const theater = market.getOwnedBlackMarketTheaters()[0];
      const scene = market.startBlackMarketSceneSession({ localTheaterId: theater.localId, characterId: CHAR, characterName: CHAR_NAME, userName: USER_NAME }).session!;
      await (await import("../../../lib/black-market-scene-engine")).generateBlackMarketSceneReply(scene.id, "我推開門");
    } },
    { name: "專訪", preview: true, run: async () => (await import("../../../lib/interview-magazine-engine")).previewInterviewMagazinePromptPayload({ characterIds: CHAR, theme: "近況", question: "最近好嗎", mode: "answer" }) },
    { name: "閱讀批註", run: () => reading.generateAnnotationBatch({ id: "b1", title: "潮聲" } as never, "一", [{ chapterIndex: 0, paragraphIndex: 0, text: "霧退了。" }], [], CHAR) },
    { name: "閱讀討論", run: () => reading.generateReadingChat(session(), { id: "b1", title: "潮聲" } as never, { chapterTitle: "一", chapterContent: "[1] 霧退了。", annotations: [], marks: [], focusChapterIndex: 0, paragraphIndexes: [0] } as never, CHAR) },
    { name: "棲所", run: async () => (await import("../../../lib/dwelling-engine")).generateItemHtml(CHAR, "書房", "書桌", "紙條", "折過的紙") },
    { name: "行事曆", preview: true, run: async () => (await import("../../../lib/calendar-engine")).previewCalendarPromptPayload("character", CHAR, getWeekStartIso(new Date())) },
    { name: "一起排日程", noMemory: true, preview: true, run: async () => { const b = await import("../../../lib/calendar-batch"), week = getWeekStartIso(new Date(Date.now() + 7 * 24 * HOUR)); return { messages: b.buildBatchMessages(b.planScheduleBatches([CHAR], week)[0], week) }; } },
    { name: "遊戲角色包", preview: true, run: async () => (await import("../../../lib/game-engine")).buildGameRolePackage({ characterId: CHAR, mode: "full" }) },
    { name: "遊戲輕量包", preview: true, run: async () => (await import("../../../lib/game-engine")).buildGameRolePackage({ characterId: CHAR, mode: "light" as never, recent: true }) },
    { name: "時光信", run: () => letters.writeFutureLetter(CHAR) },
    { name: "慢信回信", run: slow },
    { name: "夢境", run: async () => (await import("../../../lib/dream-theatre")).generateDream(CHAR) },
    { name: "入夢", run: () => { const page = { ...dream.newDreamStory(CHAR, "列車"), direction: "memory" }; return dream.generateDreamStoryTurn(page as never, { kind: "start" }); } },
    { name: "攻略本", noMemory: true, run: () => strategy.startStrategyGame({ characterId: CHAR, mode: "novel", totalRounds: 3 } as never) },
    { name: "攻略本出題", run: () => strategy.draftStrategyQuiz(CHAR) },
    { name: "脆", run: async () => (await import("../../../lib/threads-reply-engine")).generateThreadsReply({ id: "p", text: "今天好累", author: { name: USER_NAME } } as never, CHAR, []) },
    { name: "陪專注", noMemory: true, run: async () => (await import("../../../lib/focus")).sayFocusEnd({ characterId: CHAR, minutes: 25, calls: 0 } as never) },
    { name: "背單字", noMemory: true, run: async () => (await import("../../../lib/vocab")).sayVocabCheer(CHAR, 10, 2) },
    { name: "記帳回顧", noMemory: true, run: async () => { const l = await import("../../../lib/ledger"); return l.getLedgerRecap("2026-01", CHAR, l.summarizeMonth([], "2026-01"), 1000, true); } },
    { name: "看他此刻", noMemory: true, run: async () => (await import("../../../lib/now-moment")).getNowMoment(CHAR, true) },
    { name: "他的目標", noMemory: true, run: async () => (await import("../../../lib/char-goals")).suggestCharGoals(CHAR) },
    { name: "生成配角", run: async () => (await import("../../../lib/npc-generator")).generateSupportingCharacters(CHAR, "", 1) },
    { name: "他看妳手機", noMemory: true, run: async () => { const { kvSet } = await import("../../../lib/kv-db"); kvSet("float_threads_auth_v1", JSON.stringify({ token: "stub", username: "t", savedAt: Date.now() })); kvSet("float_threads_posts_v1", JSON.stringify([{ id: "p1", text: "下班要搭船" }])); peek.setPeekPrefs(CHAR, { enabled: true, sources: ["threads"] } as never); return peek.generatePeek(CHAR); } },
    { name: "主動邀約", noMemory: true, run: async () => {
      const f = await import("../../../lib/float-invites"), { kvRemove } = await import("../../../lib/kv-db"), real = Math.random;
      kvRemove("float_invite_state_v1"); f.setInviteInterval(CHAR, 1); f.setInviteInterval(OTHER, 0);
      const noon = new Date(); noon.setHours(12, 0, 0, 0); Math.random = () => 0;
      try { await f.maybeSendFloatInvite(noon); } finally { Math.random = real; }
    } },
  ];
}

/** 送出去的整份內容；沒有真的送出的回傳空陣列 */
export async function sentFrom(sink: Captured[], place: Place): Promise<string[]> {
  sink.length = 0;
  const result = await place.run().catch(error => { if (place.preview) throw error; return undefined; });
  if (!place.preview) return sink.map(item => item.messages.map(textOf).join("\n\n"));
  return [(result as { messages: Captured["messages"] }).messages.map(textOf).join("\n\n")];
}
