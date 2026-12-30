// lib/add-friend.ts — 加好友：進通訊錄、清掉待處理的申請、開私聊並留一則系統提示。
// 聊天清單的「新增好友」和建立群聊選人時共用。只動本機資料，不打 API。
import { addChatContact, createOrGetSession, loadChatContacts, loadChatMessages, pushChatMessage, type ChatSession } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { clearRequestsForCharacter, dispatchFriendRequestUpdated } from "./friend-request-storage";
import { resolveUserIdentity } from "./settings-storage";

/** readded：以前聊過、這次是重新加回來；alreadyFriend：本來就是好友（例如連按兩次），什麼都沒寫 */
export function addFriend(characterId: string, options: { greeting?: string; fallbackUserName?: string } = {}): { session: ChatSession; readded: boolean; alreadyFriend: boolean } {
  // 要在加進去之前看：加的時候會解除刪除記號，之後就分不出來
  const alreadyFriend = loadChatContacts().some(c => c.characterId === characterId);
  addChatContact(characterId);
  clearRequestsForCharacter(characterId);
  dispatchFriendRequestUpdated();
  const session = createOrGetSession(characterId);
  const readded = loadChatMessages(session.id).length > 0;
  if (alreadyFriend) return { session, readded, alreadyFriend };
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
  return { session, readded, alreadyFriend };
}
