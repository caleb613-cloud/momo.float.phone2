// lib/group-membership.ts — 群聊成員什麼時候在場。進群前、離群後的內容不算他看過；重新拉回來只多回他在的那幾段。
// 進出時間從現在起記在群上；以前的從「邀請／移出」通知推回來。沒有任何進出紀錄的，當作一直都在。
import { loadChatMessages, type ChatMessage, type ChatSession } from "./chat-storage";

export type MemberChange = { id: string; type: "join" | "leave"; at: string };
type Change = Pick<MemberChange, "type" | "at">;

/** 這位成員的進出，舊到新。name 用來對以前只寫了名字的通知 */
function changesOf(session: Pick<ChatSession, "memberChanges">, messages: readonly ChatMessage[], characterId: string, name: string): Change[] {
  const own = (session.memberChanges ?? []).filter(change => change.id === characterId);
  const since = own.length ? own.reduce((min, change) => (change.at < min ? change.at : min), own[0].at) : "";
  const before = messages.filter(msg => msg.mediaType === "group_admin_notice" && (msg.mediaData?.adminAction === "invite" || msg.mediaData?.adminAction === "kick")
    && name && msg.mediaData.adminTargetName === name && (!since || msg.createdAt < since))
    .map((msg): Change => ({ type: msg.mediaData?.adminAction === "invite" ? "join" : "leave", at: msg.createdAt }));
  return [...before, ...own].sort((a, b) => a.at.localeCompare(b.at));
}

/** 回一個函式：那個時間他在不在群裡 */
export function presenceIn(session: Pick<ChatSession, "memberChanges" | "participantIds">, messages: readonly ChatMessage[], characterId: string, name: string): (at: string) => boolean {
  const changes = changesOf(session, messages, characterId, name);
  if (!changes.length) { const inside = Boolean(session.participantIds?.includes(characterId)); return () => inside; }
  return at => {
    let last: Change | undefined;
    for (const change of changes) if (change.at <= at) last = change;
    return last ? last.type === "join" : changes[0].type === "leave";
  };
}

/** 這一盒話題從頭到尾他都在場 */
export function sawTopic(session: Pick<ChatSession, "id" | "memberChanges" | "participantIds">, characterId: string, name: string, box: { from: string; to: string }): boolean {
  const messages = loadChatMessages(session.id), present = presenceIn(session, messages, characterId, name);
  // 頭尾都在還不夠：中間離開過，那一段他沒看到
  return present(box.from) && present(box.to)
    && !changesOf(session, messages, characterId, name).some(change => change.type === "leave" && change.at > box.from && change.at <= box.to);
}

/** 現在在群裡、或以前待過的群 */
export function wasEverIn(session: Pick<ChatSession, "isGroup" | "memberChanges" | "participantIds">, characterId: string): boolean {
  return Boolean(session.isGroup) && (Boolean(session.participantIds?.includes(characterId)) || Boolean(session.memberChanges?.some(change => change.id === characterId)));
}

const KEEP = 200;
/** 加一筆進出；原本就在（或原本就不在）的不記 */
export function noteMemberChange(session: Pick<ChatSession, "memberChanges" | "participantIds">, id: string, type: MemberChange["type"], at: string): MemberChange[] | undefined {
  if (Boolean(session.participantIds?.includes(id)) === (type === "join")) return session.memberChanges;
  return [...(session.memberChanges ?? []), { id, type, at }].slice(-KEEP);
}
