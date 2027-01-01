// 各模式真正會送出的整包提示詞（假角色、假資料、假模型，不連網）：scripts/qa/prompt-dump.test.ts 存檔來比、merge-check.test.ts 逐句對。
import { newChar, put } from "./memory-kit";
import * as chat from "../../../lib/chat-storage";
import * as settings from "../../../lib/settings-storage";
import * as storage from "../../../lib/story-storage";
import { buildChatPromptMessages } from "../../../lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "../../../lib/group-chat-engine";
import { previewStoryPromptPayload } from "../../../lib/story-engine";
import { loadCharacters, saveCharacters } from "../../../lib/character-storage";
import { buildDreamStoryMessages, newDreamStory } from "../../../lib/dream-story";
import { previewDreamPrompt } from "../../../lib/dream-theatre";
import { previewStrategyPrompt } from "../../../lib/strategy-book";
import { assemblePromptPayload } from "../../../lib/llm-prompt-assembler";
import { createBuiltinPreset } from "../../../lib/builtin-preset";

type Any = any;
const NOW = Date.parse("2026-12-22T13:30:00Z"), MIN = 60_000;
const RealDate = Date;
class Pinned extends RealDate {
  constructor(...args: unknown[]) { super(...(args.length ? args : [NOW]) as []); }
  static now() { return NOW; }
}
const HERS = ["我回來了", "剛剛在路上買了豆漿", "今天的會開好久", "你在做什麼", "我想先洗個澡", "晚點看電影嗎", "突然好想念外婆"];
const HIS = ["嗯，回來就好。先把外套掛起來，外面風大，別又忘在椅子上。", "豆漿給我留一口。先把外套掛起來，外面風大，喝完再說別的。", "會開這麼久，先把外套掛起來坐著，椅子我幫妳拉好了。", "在修船，手上都是油。先把外套掛起來，等等跟妳說今天的事。", "去吧，水先放熱。先把外套掛起來，洗完再來找我聊聊天。", "看，妳挑。先把外套掛起來，今天換妳選片子不准反悔。"];

export type Packs = Record<string, Array<{ role: string; content: unknown }>>;
export async function buildAllPacks(): Promise<Packs> {
  (globalThis as Any).Date = Pinned;
  let seed = 7; Math.random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const { id, sid } = newChar({ name: "周遠", persona: "修船的人。話少。外婆的事問過一次就記著。", personality: "嘴硬心軟。" }), other = `${id}b`;
  const him = loadCharacters().find(item => item.id === id)!;
  saveCharacters([him, { ...him, id: other, name: "林澄", persona: "開麵攤。" }]);
  settings.saveUserIdentities([{ id: "me", name: "小滿", gender: "女", bio: "外婆前年過世。" } as Any]);
  settings.saveBindingConfig({ ...settings.loadBindingConfig(), globalDefaults: { apiConfigId: "api1", userIdentityId: "me" } });
  await put(id, "m1", "小滿把圍巾忘在碼頭", { importance: 0.6, keywords: ["碼頭", "圍巾"] } as Any);
  const out: Packs = {};
  const talk = (group: boolean, turns = HERS.length) => HERS.slice(-turns).flatMap((text, i) => [
    { id: `u${i}`, sessionId: sid, role: "user", content: text, status: "sent", createdAt: new RealDate(NOW - (turns - i) * 5 * MIN).toISOString() },
    ...(i < turns - 1 ? [{ id: `a${i}`, sessionId: sid, role: "assistant", content: HIS[i % HIS.length], responseBatchId: `b${i}`, status: "sent", createdAt: new RealDate(NOW - (turns - i) * 5 * MIN + MIN).toISOString(), ...(group ? { senderCharacterId: i % 2 ? other : id, senderName: i % 2 ? "林澄" : "周遠" } : {}) }] : []),
  ]);
  const base = { unreadCount: 0, isPinned: false, updatedAt: "" }, solo = { ...base, id: sid, contactId: id, isGroup: false };
  for (const [name, spectator] of [["群聊", false], ["圍觀群", true]] as const) {
    const group = { ...base, id: `g${name}`, contactId: `group:g${name}`, isGroup: true, groupName: "河堤小隊", participantIds: [id, other], isSpectator: spectator };
    chat.saveChatSessions([solo, group] as Any);
    for (const kind of ["text", "voice", "video", "offline"]) for (const turns of [1, 7]) {
      seed = 7;
      out[`${name}・${kind}・${turns}`] = (await previewGroupPromptRequestSnapshot(group as Any, talk(true, turns) as Any, { appTags: ["group_chat", kind, ...(spectator ? ["spectator"] : [])], paceMarks: true } as Any)).messages;
    }
  }
  for (const [name, tags] of [["私聊", ["chat", "text"]], ["私聊主動", ["chat", "text", "idle_wake"]], ["私聊語音通話", ["chat", "voice"]], ["私聊視訊", ["chat", "video"]], ["私聊線下", ["chat", "offline"]]] as const) for (const turns of [1, 7]) {
    seed = 7;
    out[`${name}・${turns}`] = (await buildChatPromptMessages(solo as Any, talk(false, turns) as Any, { appTags: tags, paceMarks: true, now: NOW, noLiveLocation: true } as Any)).llmMessages;
  }
  for (const cast of [[id], [id, other]]) for (const look of ["inner", "action"]) {
    const session = storage.createOrGetStorySession(id, { ownerType: cast.length > 1 ? "group" : "single", ownerId: cast.length > 1 ? "duo" : id, participantIds: cast } as Any);
    storage.updateStorySession(session.id, { participantIds: cast, settings: { activeProseStyleSchemeId: `style-novel-${look}` } } as Any);
    seed = 7;
    out[`劇情・${cast.length}人・${look}`] = (await previewStoryPromptPayload(id, talk(false, 3).map(m => ({ id: m.id, sessionId: session.id, role: m.role, rawContent: m.content, createdAt: m.createdAt })) as Any)).messages;
  }
  for (const style of ["inner", "action", "hazy"]) for (const action of [{ kind: "start" }, { kind: "continue" }, { kind: "user", text: "我走過去" }, { kind: "wake" }]) {
    const story = { ...newDreamStory("nobody", "", style as Any, false), direction: "absurd", oddness: "wild", turns: action.kind === "start" ? [] : [{ role: "char", text: "周遠推開門，海水停在門檻外面。", at: 1 }] };
    out[`夢境・${style}・${action.kind}`] = buildDreamStoryMessages({ name: "周遠", userName: "小滿", realWorld: "", character: { id: "nobody", name: "周遠", persona: "修船的人。話少。", personality: "" }, identityLines: [], wakeReality: "### 你醒來的此刻" } as Any, story as Any, action as Any);
  }
  // 其他用同一份組裝的 App：每一種標籤都組一次（自訂 App 也會借用聊天格式）
  const preset = createBuiltinPreset(), tagSets = [...new Map(preset.prompts.map(p => [(p.tags ?? []).join("/"), p.tags ?? []])).values()].filter(tags => tags.length && tags[0] !== "chat");
  for (const tags of [...tagSets, ["my_app", "chat", "text"]]) {
    seed = 7;
    out[`App・${tags.join("/")}`] = assemblePromptPayload({ character: him, history: talk(false, 3), preset, worldBooks: [], regexes: [], userIdentity: { name: "小滿" }, appId: tags[0], appTags: tags, now: NOW } as Any);
  }
  for (const look of ["plain", "brisk"]) {
    const own = { ...solo, offlineStyle: look }; chat.saveChatSessions([own] as Any); seed = 7;
    out[`私聊線下・${look}`] = (await buildChatPromptMessages(own as Any, talk(false, 7) as Any, { appTags: ["chat", "offline"], paceMarks: true, now: NOW, noLiveLocation: true } as Any)).llmMessages as Any;
    const session = storage.createOrGetStorySession(id, { ownerType: "single", ownerId: id, participantIds: [id] } as Any);
    storage.updateStorySession(session.id, { participantIds: [id], settings: { activeProseStyleSchemeId: `style-novel-${look}` } } as Any);
    seed = 7; out[`劇情・1人・${look}`] = (await previewStoryPromptPayload(id, talk(false, 3).map(m => ({ id: m.id, sessionId: session.id, role: m.role, rawContent: m.content, createdAt: m.createdAt })) as Any)).messages as Any;
  }
  for (const style of ["inner", "action"] as const) { seed = 7; out[`入夢・${style}`] = (await previewDreamPrompt(id, style)).messages as Any; }
  for (const kind of ["novel", "world"] as const) { seed = 7; out[`攻略本・${kind}`] = (await previewStrategyPrompt(id, kind)).messages as Any; }
  return out;
}
