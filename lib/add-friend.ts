// lib/add-friend.ts — 加好友：進通訊錄、清掉待處理的申請、開私聊並留一則系統提示。
// 聊天清單的「新增好友」和建立群聊選人時共用。只動本機資料，不打 API。
import { addChatContact, createOrGetSession, loadChatMessages, pushChatMessage, type ChatSession } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { clearRequestsForCharacter, dispatchFriendRequestUpdated } from "./friend-request-storage";
import { resolveUserIdentity } from "./settings-storage";

/** readded：以前聊過、這次是重新加回來 */
export function addFriend(characterId: string, options: { greeting?: string; fallbackUserName?: string } = {}): { session: ChatSession; readded: boolean } {
  addChatContact(characterId);
  clearRequestsForCharacter(characterId);
  dispatchFriendRequestUpdated();
  const session = createOrGetSession(characterId);
  const readded = loadChatMessages(session.id).length > 0;
  const userName = resolveUserIdentity(characterId, "chat")?.name || options.fallbackUserName || "你";
  const charName = loadCharacters().find(c => c.id === characterId)?.name || "使用者";
  pushChatMessage({
    sessionId: session.id,
    role: "system",
    content: readded
      ? `${userName}向${charName}發起了好友申請\n${charName}通過了好友申請`
      : `${userName}已添加了${charName}，現在可以開始聊天了。`,
    status: "sent",
  });
  const greeting = options.greeting?.trim();
  if (greeting) pushChatMessage({ sessionId: session.id, role: "user", content: greeting, status: "sent" });
  return { session, readded };
}
