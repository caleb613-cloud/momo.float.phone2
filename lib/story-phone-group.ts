// lib/story-phone-group.ts — 劇情裡的小手機要接哪個群聊。
// 她這段劇情自己選過的優先；沒選過只認成員都在裡面的群。都不符合就空著等她選，不拿不相關的群來讀或發言。
import type { ChatSession } from "./chat-storage";

/** 記在畫面上的選擇：跟著是哪一段劇情，換一段就不算 */
export type StoryPhonePick = { storyGroupId: string; sessionId: string };

export function storyPhoneGroup(group: { id: string; characterIds: readonly string[] }, candidates: readonly ChatSession[], pick: StoryPhonePick | null): ChatSession | null {
  const picked = pick?.storyGroupId === group.id ? candidates.find(item => item.id === pick.sessionId) : undefined;
  return picked ?? candidates.find(item => group.characterIds.length > 0 && group.characterIds.every(id => item.participantIds?.includes(id))) ?? null;
}
