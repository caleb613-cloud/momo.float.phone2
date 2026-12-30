// lib/group-extras.ts — 群聊的路人：只在這個群裡偶爾插一句的人。名字、簡介、頭像存在這一群的設定裡。
// 他們不是角色：不進聯絡人、沒有自己的記憶、不能動錢或用動作、不會主動傳。話跟角色寫在同一次回覆，不多打 API。
// 沒加路人的群，提示詞和行為跟以前一樣。
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { loadChatSessions, saveChatSessions, type ChatMessage, type ChatSession } from "./chat-storage";
import { isHiddenBlockName } from "./hidden-blocks";
import { PLAIN_TALK_RULE } from "./plain-talk";
import { parseAIResponse } from "./rich-message-parser";
import { NO_API_MESSAGE } from "./provider-error-text";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { toneRule } from "./tone-rule";

export type GroupExtra = { id: string; name: string; /** 一句話說他是誰 */ intro: string; avatar?: string };
export const GROUP_EXTRAS_MAX = 8;
export const EXTRA_NAME_MAX = 16;
export const EXTRA_INTRO_MAX = 80;
const PREFIX = "extra_";

export const isGroupExtraId = (id: string | undefined): boolean => Boolean(id?.startsWith(PREFIX));
export const groupExtrasOf = (session: Pick<ChatSession, "isGroup" | "groupExtras"> | undefined): GroupExtra[] =>
  session?.isGroup && Array.isArray(session.groupExtras) ? session.groupExtras.filter(item => item?.id && item.name?.trim()) : [];

/** 這個群裡誰說的話要認得：角色在前，路人在後（沒寫名字的話算第一位角色的） */
export const withExtras = (names: ReadonlyMap<string, string>, session: Pick<ChatSession, "isGroup" | "groupExtras">): Map<string, string> =>
  new Map([...names, ...groupExtrasOf(session).filter(item => !names.has(item.name)).map(item => [item.name, item.id] as const)]);

/** 紀錄裡寫得出這句是路人說的；刪掉以後也認得 */
export const extraSpeaker = (msg: Pick<ChatMessage, "senderCharacterId" | "senderName">): string | null =>
  isGroupExtraId(msg.senderCharacterId) ? `${msg.senderName || "路人"}（群裡的路人）` : null;

/** 名字能不能用；不能就回一句原因 */
export function extraNameProblem(name: string, session: Pick<ChatSession, "participantIds" | "isGroup" | "groupExtras">, ownId?: string): string | null {
  const text = name.trim();
  if (!text) return "先填名字";
  if (/[\[\]［］【】:：\n]/.test(text)) return "名字不能有括號或冒號";
  if (isHiddenBlockName(text) || ["使用者", "系統", "系統指令", "工具", "未知"].includes(text)) return "這個字系統自己要用，換一個";
  // 角色之後也可能被拉進來：全部的角色名都不能重複
  if (loadCharacters().some(item => item.name.trim() === text)) return `已經有角色叫「${text}」，換一個`;
  if (resolveUserIdentity(undefined, "group_chat")?.name?.trim() === text) return "這是你自己的名字，換一個";
  return groupExtrasOf(session).some(item => item.id !== ownId && item.name.trim() === text) ? `這個群已經有「${text}」，換一個` : null;
}

const change = (sessionId: string, edit: (list: GroupExtra[]) => GroupExtra[]): GroupExtra[] => {
  let next: GroupExtra[] = [];
  saveChatSessions(loadChatSessions().map(item => item.id === sessionId ? { ...item, groupExtras: next = edit(groupExtrasOf(item)).slice(0, GROUP_EXTRAS_MAX) } : item));
  return next;
};
/** 新增或改一個；沒給 id 就是新增 */
export function saveGroupExtra(sessionId: string, value: Omit<GroupExtra, "id"> & { id?: string }): GroupExtra[] {
  const item: GroupExtra = {
    id: value.id ?? `${PREFIX}${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    name: value.name.trim().slice(0, EXTRA_NAME_MAX), intro: value.intro.trim().slice(0, EXTRA_INTRO_MAX), ...(value.avatar ? { avatar: value.avatar } : {}),
  };
  return change(sessionId, list => value.id ? list.map(old => old.id === value.id ? item : old) : [...list, item]);
}
/** 只從群裡拿掉；他說過的話和名字都還在 */
export const removeGroupExtra = (sessionId: string, id: string): GroupExtra[] => change(sessionId, list => list.filter(item => item.id !== id));

/** 路人只能打字：紅包、轉帳、語音、照片、動作、內心這些都拿掉，剩下的才存 */
export function extraWords(text: string): string {
  const { parts } = parseAIResponse(text.replace(/\[[^\]\n]*(?:執行動作|工具呼叫|獲取指令|獲取工具)[:：][\s\S]*?\]/g, ""), [], { splitLines: true });
  return parts.filter(part => !part.mediaType).map(part => part.content.replace(/\[[^\]\n]*\]/g, "").trim()).filter(Boolean).join("\n");
}
/** 解析好的一輪回覆：路人的只留他打的字，空的拿掉 */
export const onlyExtraWords = <T extends { characterId: string; responseText: string }>(results: readonly T[]): T[] =>
  results.flatMap(item => {
    if (!isGroupExtraId(item.characterId)) return [item];
    const responseText = extraWords(item.responseText);
    return responseText ? [{ ...item, responseText }] : [];
  });

export function buildGroupExtrasPrompt(extras: readonly GroupExtra[], names: { members: readonly string[]; user: string; spectator?: boolean }): string {
  if (!extras.length) return "";
  return [
    "### 群裡的路人",
    ...extras.map(item => `- ${item.name}：${item.intro || "群裡的人"}`),
    `他們也在這個群，但不是主要成員。要讓他們說話時，跟成員一樣寫成 [名字]: 內容，一次最多一位、最多一句短話。`,
    "- 大部分的回覆他們都不說話。只有聊到跟他們有關的事，或現場真的會有人插嘴時才出現。禁止每輪都出現，禁止搶走成員和主要的對話。",
    `- 他們只能打字。禁止發或收紅包、轉帳、語音、照片、表情包，禁止打電話、拍一拍、用任何動作，禁止寫狀態和內心。`,
    `- 他們只知道這個群裡講過的事。禁止知道${names.spectator ? "成員私底下的事" : `任何人跟${names.user}的私聊`}、記憶和行程。`,
    `- 禁止替${[...names.members, ...(names.spectator ? [] : [names.user])].join("、")}說話或決定。禁止把他們說的話當成${names.spectator ? "成員" : names.user}說的。`,
  ].join("\n");
}

/** 請模型想幾個（用一次 API）。加好幾個就回幾個 */
export async function suggestGroupExtras(session: ChatSession, count = 3): Promise<{ added: number; error?: string }> {
  const room = Math.min(count, GROUP_EXTRAS_MAX - groupExtrasOf(session).length);
  if (room <= 0) return { added: 0, error: `最多 ${GROUP_EXTRAS_MAX} 個，先刪掉一個` };
  const apiId = resolveBinding(loadBindingConfig(), undefined, "group_chat").apiConfigId;
  const api = loadApiConfigs().find(item => item.id === apiId);
  if (!api) return { added: 0, error: NO_API_MESSAGE };
  const members = loadCharacters().filter(item => session.participantIds?.includes(item.id));
  const have = groupExtrasOf(session);
  const { content, error } = await simpleLLMCall(api, [{ role: "user", content: [
    `群聊「${session.groupName || "群聊"}」裡除了主要成員，還有幾個偶爾插一句話的路人。替這個群想 ${room} 個。`,
    `【主要成員】\n${members.map(item => `${item.name}：${(item.persona || item.personality || "").replace(/\s+/g, " ").slice(0, 300)}`).join("\n")}`,
    have.length ? `【已經有的路人】${have.map(item => item.name).join("、")}` : "",
    "- 要跟這些成員的生活圈、世界觀合得來，例如鄰居、同事、常去的店裡的人這一類的身分。",
    "- 禁止用主要成員、使用者或已經有的路人的名字。禁止是主要成員的情人、家人或仇人。禁止寫成有秘密的重要角色。",
    `- 名字 ${EXTRA_NAME_MAX} 個字以內，簡介一句話、30 字以內，寫他是誰、講話什麼樣子。`,
    PLAIN_TALK_RULE,
    "只輸出這幾行，一行一個，繁體中文（台灣用語），格式：名字｜簡介",
    toneRule(),
  ].filter(Boolean).join("\n") }], { temperature: 0.9, label: `群聊路人·${session.groupName || "群聊"}` });
  if (!content) return { added: 0, error: error || "這次沒有寫出來，再試一次" };
  let added = 0;
  for (const line of content.split("\n")) {
    const [name = "", ...intro] = line.replace(/^[\s\-*•\d.、）)]+/, "").split(/[｜|]/).map(part => part.trim().replace(/^[「"']|[」"']$/g, ""));
    if (added >= room || !intro.join("")) continue;
    const latest = loadChatSessions().find(item => item.id === session.id);
    // 等模型的時候群被刪了：不寫
    if (!latest) return { added, error: "這個群已經不在了" };
    if (name.length > EXTRA_NAME_MAX || extraNameProblem(name, latest)) continue;
    // 等模型的時候可能已經補滿了：存不進去的不算
    if (!saveGroupExtra(session.id, { name, intro: intro.join("，") }).some(item => item.name === name)) {
      return added ? { added } : { added: 0, error: `最多 ${GROUP_EXTRAS_MAX} 個，先刪掉一個` };
    }
    added += 1;
  }
  return added ? { added } : { added: 0, error: "這次寫的都不能用，再試一次" };
}
