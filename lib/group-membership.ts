// lib/group-membership.ts — 群聊成員什麼時候在場。進群前、離群後的內容不算他看過；重新拉回來只多回他在的那幾段。
// 進出時間從現在起記在群上；以前的從「邀請／移出」通知推回來。沒有任何進出紀錄的，當作一直都在。
import { loadChatMessages, type ChatMessage, type ChatSession } from "./chat-storage";
import { compareTime } from "./time-order";

export type MemberChange = { id: string; type: "join" | "leave"; at: string };
type Change = Pick<MemberChange, "type" | "at">;

/** 這位成員的進出，舊到新。name 用來對以前只寫了名字的通知 */
function changesOf(session: Pick<ChatSession, "memberChanges">, messages: readonly ChatMessage[], characterId: string, name: string): Change[] {
  const own = (session.memberChanges ?? []).filter(change => change.id === characterId);
  const since = own.length ? own.reduce((min, change) => (compareTime(change.at, min) < 0 ? change.at : min), own[0].at) : "";
  const before = messages.filter(msg => msg.mediaType === "group_admin_notice" && (msg.mediaData?.adminAction === "invite" || msg.mediaData?.adminAction === "kick")
    && name && msg.mediaData.adminTargetName === name && (!since || compareTime(msg.createdAt, since) < 0))
    .map((msg): Change => ({ type: msg.mediaData?.adminAction === "invite" ? "join" : "leave", at: msg.createdAt }));
  return [...before, ...own].sort((a, b) => compareTime(a.at, b.at));
}

/** 回一個函式：那個時間他在不在群裡 */
export function presenceIn(session: Pick<ChatSession, "memberChanges" | "participantIds">, messages: readonly ChatMessage[], characterId: string, name: string): (at: string) => boolean {
  const changes = changesOf(session, messages, characterId, name);
  const inside = Boolean(session.participantIds?.includes(characterId));
  // 進出紀錄滿了，更早的可能被丟掉：那之前在不在說不準，他在群裡說過話才算在
  const kept = session.memberChanges ?? [], full = kept.length >= KEEP;
  const spoke = full ? messages.find(msg => msg.senderCharacterId === characterId)?.createdAt : undefined;
  const before = (at: string) => !full || Boolean(spoke && compareTime(at, spoke) >= 0);
  if (!changes.length) {
    if (!inside || !full) return () => inside;
    const since = kept.reduce((min, change) => (compareTime(change.at, min) < 0 ? change.at : min), kept[0].at);
    return at => compareTime(at, since) >= 0 || before(at);
  }
  return at => {
    let last: Change | undefined;
    for (const change of changes) if (compareTime(change.at, at) <= 0) last = change;
    return last ? last.type === "join" : changes[0].type === "leave" && before(at);
  };
}

/** 這一盒話題從頭到尾他都在場 */
export function sawTopic(session: Pick<ChatSession, "id" | "memberChanges" | "participantIds">, characterId: string, name: string, box: { from: string; to: string }): boolean {
  const messages = loadChatMessages(session.id), present = presenceIn(session, messages, characterId, name);
  // 頭尾都在還不夠：中間離開過，那一段他沒看到
  return present(box.from) && present(box.to)
    && !changesOf(session, messages, characterId, name).some(change => change.type === "leave" && compareTime(change.at, box.from) > 0 && compareTime(change.at, box.to) <= 0);
}

/** 現在在群裡、或以前待過的群 */
export function wasEverIn(session: Pick<ChatSession, "isGroup" | "memberChanges" | "participantIds">, characterId: string): boolean {
  return Boolean(session.isGroup) && (Boolean(session.participantIds?.includes(characterId)) || Boolean(session.memberChanges?.some(change => change.id === characterId)));
}

const KEEP = 200;
/** 太多就丟進出最頻繁那位最早的一筆；每個人至少留一筆，不然會被當成一直都在 */
function trim(changes: MemberChange[]): MemberChange[] {
  const list = [...changes];
  while (list.length > KEEP) {
    const counts = new Map<string, number>();
    for (const change of list) counts.set(change.id, (counts.get(change.id) ?? 0) + 1);
    const [busiest, most] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a));
    if (most < 2) break;
    list.splice(list.findIndex(change => change.id === busiest), 1);
  }
  return list;
}
/** 加一筆進出；原本就在（或原本就不在）的不記 */
export function noteMemberChange(session: Pick<ChatSession, "memberChanges" | "participantIds">, id: string, type: MemberChange["type"], at: string): MemberChange[] | undefined {
  if (Boolean(session.participantIds?.includes(id)) === (type === "join")) return session.memberChanges;
  return trim([...(session.memberChanges ?? []), { id, type, at }]);
}
