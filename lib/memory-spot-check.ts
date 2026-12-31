// lib/memory-spot-check.ts — 不走聊天整理的兩條路，存之前也照原話核對：角色當場記住的、群聊話題的摘要。
// 誰說的看訊息本身，不看模型寫的；只看字，不打 API。看不出對不對的照舊存，只擋確定反了的。
import { loadChatMessages, loadChatSessions, type ChatMessage } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { callsFor } from "./memory-calls";
import { dropWrong, judge, sourceOf, type GateSource, type SaidLine } from "./memory-gate";
import { memoryUserName } from "./memory-people";
import { addUnproven, checkProof } from "./memory-proof";
import { sourceMessagesOf } from "./memory-revise";
import { jokedIn, saidAround } from "./memory-said";
import { loadMemoryEntriesByType } from "./memory-storage";
import { zonedDateKey } from "./memory-time-anchor";
import type { NativeTimelineEntry } from "./short-term-assembler";
import { resolveUserIdentity } from "./settings-storage";
import { userPronouns } from "./user-pronouns";

/** 當場記住的，只看最近這幾則：再早的在平常整理時已經核對過 */
const RECENT = 60;
const spokenIn = (messages: readonly ChatMessage[]) => messages.filter(message => (message.role === "user" || message.role === "assistant") && !message.isRetracted && !message.mediaType && message.content?.trim());

/** 角色當場要記的這條：refused 是擋下的原因（已經放進「沒存進去的」）；metadata 是對到的出處 */
export async function checkToldMemory(request: { sessionId: string; characterId: string; content: string; importance: number }): Promise<{ refused?: string; metadata?: Record<string, unknown> }> {
  const { characterId, sessionId } = request, session = loadChatSessions().find(item => item.id === sessionId);
  const user = memoryUserName(characterId), she = userPronouns(resolveUserIdentity(characterId, "chat")?.gender).third;
  const character = loadCharacters().find(item => item.id === characterId), me = { id: characterId, name: character?.name ?? "" };
  const events = spokenIn(loadChatMessages(sessionId, RECENT)).map((message): NativeTimelineEntry => ({
    id: message.id, sourceApp: "chat", sourceDetail: session?.isGroup ? "group" : "direct", ...(session?.isGroup ? { groupSessionId: sessionId } : {}), sessionId, timestamp: message.createdAt, content: message.content,
    authorType: message.role === "user" ? "user" : "character", ...(message.role === "user" ? { byUser: true as const } : { authorId: message.senderCharacterId ?? characterId }),
  }));
  const content = request.content.split("使用者").join(user), calls = callsFor(characterId), names = { user, she, calls };
  const proven = checkProof([{ content, importance: request.importance, tags: [] }], events, { user, she, character: me.name, calls })[0];
  const ids = proven?.ok && proven.proof?.length ? proven.proof.map(ref => ref.id) : sourceMessagesOf(content, events);
  // 這幾則裡沒講到這件事：可能是更早說的，看不出對不對
  if (!ids.length) return {};
  const zone = normalizeTimeZone(character?.timeZone) ?? getSystemTimeZone(), said = saidAround(ids, events, me, jokedIn(events, me));
  const past = (await loadMemoryEntriesByType(characterId, "long_term")).map(entry => sourceOf(entry, zone));
  const verdict = judge(content, [{ id: "said", text: "", said, day: zonedDateKey(events.at(-1)!.timestamp, zone) }], names, { history: () => past });
  // 以前就講過的喜好、約定：最近這幾則沒寫到，不算反了
  if (verdict.kind === "wrong" && past.some(source => judge(content, [source], names, { history: () => past }).kind === "ok")) return {};
  if (verdict.kind !== "wrong") return proven?.ok && proven.proof?.length ? { metadata: { sourceMessageIds: ids, proof: proven.proof, said } } : {};
  const now = new Date().toISOString();
  addUnproven(characterId, [{ id: `unproven_${Date.now()}_told`, at: now, reason: verdict.reason, entry: {
    id: `mem_lt_told_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, characterId, sourceApp: "chat", type: "long_term", content: request.content, importance: request.importance, createdAt: now, updatedAt: now,
    metadata: { origin: "ai_tool", sessionId, sourceMessageIds: ids },
  } }]);
  return { refused: verdict.reason };
}

/** 群聊話題的摘要：寫到使用者的那幾句，照這批原話一句一句比，確定反了的拿掉 */
export function checkTopicSummary(summary: string, groupId: string, ids: readonly string[], user: string): string {
  const session = loadChatSessions().find(item => item.id === groupId), wanted = new Set(ids);
  const messages = spokenIn(loadChatMessages(groupId)).filter(message => wanted.has(message.id));
  // 沒寫到使用者的句子不比：那是成員之間的事
  const keep = summary.split(/[，；。！？!?\n]/).filter(part => !part.includes(user)).join("\n");
  const members = loadCharacters().filter(item => session?.participantIds?.includes(item.id) && item.name.trim());
  const she = userPronouns(resolveUserIdentity(undefined, "group_chat")?.gender).third;
  return members.reduce((text, member) => {
    const said = messages.map((message): SaidLine => ({ by: message.role === "user" ? "user" : message.senderCharacterId === member.id ? "me" : "other", text: message.content.trim().slice(0, 160), id: message.id }));
    const source: GateSource = { id: "topic", text: "", said, day: "" };
    return text ? dropWrong(text, () => [source], { user, she, char: member.name.trim(), calls: callsFor(member.id) }, keep).text : text;
  }, summary);
}
