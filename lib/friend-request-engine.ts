// lib/friend-request-engine.ts
// Handles AI reaction when a user deletes a friend.
// The AI can choose to send a friend request (up to 3 rounds) or give up.

import { loadCharacters } from "./character-storage";
import {
    ChatSession,
    loadChatSessions,
    loadChatMessages,
    pushChatMessage,
    addChatContact,
    loadChatContacts,
    createOrGetSession,
    saveChatSessions,
} from "./chat-storage";
import { generateChatCompletion, flattenCompletionResult } from "./chat-engine";
import { extractHiddenBlocks } from "./hidden-blocks";
import { resolveUserIdentity } from "./settings-storage";

export const PENDING_REPLY_PREFIX = "pending_friend_reply_";
registerDynamicPrefix(PENDING_REPLY_PREFIX);
import {
    addFriendRequest,
    loadFriendRequests,
    getLatestRequestForCharacter,
    clearRequestsForCharacter,
    dispatchFriendRequestUpdated,
} from "./friend-request-storage";
import { kvSet, registerDynamicPrefix } from "./kv-db";

const MAX_ROUNDS = 3;

/**
 * Trigger AI reaction after user deletes a friend.
 * Fire-and-forget — call from settings panel, results appear in "新的朋友" UI.
 */
export async function triggerDeleteFriendReaction(characterId: string): Promise<void> {
    const chars = loadCharacters();
    const char = chars.find(c => c.id === characterId);
    if (!char) return;

    const userName = resolveUserIdentity(characterId, "chat")?.name ?? "使用者";

    // Find the session (still exists after contact removal)
    const sessions = loadChatSessions();
    const session = sessions.find(s => !s.isGroup && s.contactId === characterId);
    if (!session) return;

    // Push system message recording the deletion
    pushChatMessage({
        sessionId: session.id,
        role: "system",
        content: `${char.name}已被${userName}刪除好友`,
    });

    // Call LLM for AI reaction
    await generateAndStoreFriendRequest(session, characterId, 1);
}

/**
 * Trigger AI reaction after user rejects a friend request.
 * If round < MAX_ROUNDS, the AI gets another chance.
 */
export async function triggerRejectReaction(characterId: string): Promise<void> {
    const chars = loadCharacters();
    const char = chars.find(c => c.id === characterId);
    if (!char) return;

    const userName = resolveUserIdentity(characterId, "chat")?.name ?? "使用者";
    const latest = getLatestRequestForCharacter(characterId);
    const currentRound = latest?.round ?? 1;

    if (currentRound >= MAX_ROUNDS) return; // No more attempts

    const sessions = loadChatSessions();
    const session = sessions.find(s => !s.isGroup && s.contactId === characterId);
    if (!session) return;

    // Push system message recording the rejection
    pushChatMessage({
        sessionId: session.id,
        role: "system",
        content: `${userName}拒絕了${char.name}的好友申請`,
    });

    // Call LLM for next round
    await generateAndStoreFriendRequest(session, characterId, currentRound + 1);
}

/**
 * Handle user accepting a friend request.
 * Re-adds contact, records system messages, triggers AI chat reply.
 */
export async function handleAcceptFriendRequest(
    characterId: string,
    requestMessage: string,
): Promise<ChatSession> {
    const chars = loadCharacters();
    const char = chars.find(c => c.id === characterId);
    if (!char) throw new Error("這位角色已經刪除，沒辦法加回好友");
    // 已經是好友（連按兩次、從別處加回來了）：不再記一次通過
    if (loadChatContacts().some(c => c.characterId === characterId)) {
        clearRequestsForCharacter(characterId);
        dispatchFriendRequestUpdated();
        return createOrGetSession(characterId);
    }
    if (!loadFriendRequests().some(r => r.characterId === characterId && r.status === "pending")) {
        throw new Error("這份好友申請已經失效");
    }
    const userName = resolveUserIdentity(characterId, "chat")?.name ?? "使用者";

    // Re-add to contacts
    addChatContact(characterId);

    // Get or create session
    const session = createOrGetSession(characterId);

    // Record acceptance
    pushChatMessage({
        sessionId: session.id,
        role: "system",
        content: `${userName}通過了${char.name}的好友申請`,
    });

    // Clean up friend requests for this character
    clearRequestsForCharacter(characterId);
    dispatchFriendRequestUpdated();

    // Reset autoReplied so the greeting flow doesn't interfere
    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === session.id);
    if (sessIdx !== -1) {
        sessions[sessIdx].autoReplied = true; // Mark as handled
        saveChatSessions(sessions);
    }

    // Set flag for ChatRoom to trigger AI reply on mount
    if (typeof window !== "undefined") {
        kvSet(PENDING_REPLY_PREFIX + session.id, "1");
    }

    return session;
}

// ── Internal ──

async function generateAndStoreFriendRequest(
    session: ChatSession,
    characterId: string,
    round: number,
): Promise<void> {
    try {
        const messages = loadChatMessages(session.id);

        // Inject virtual round-info message (not saved to storage)
        const augmented = [...messages, {
            id: "virtual_round_hint",
            sessionId: session.id,
            role: "system" as const,
            content: `這是你第${round}次做出反應，你最多有${MAX_ROUNDS}次機會。`,
            status: "sent" as const,
            createdAt: new Date().toISOString(),
        }];

        const aiResponse = flattenCompletionResult(await generateChatCompletion(
            session,
            augmented,
            // API 照聊天的設定；提示詞用「加好友反應」那一則（少了標籤會變成一般聊天，角色不知道要選申請還是放棄）
            { appId: "chat", appTags: ["add_friend"] },
        ));

        // Parse AI response: look for [新增好友]message or 放棄
        const parsed = parseAddFriendResponse(aiResponse);

        if (parsed.action === "abandon") {
            // AI chose to give up — no friend request created
            console.log(`[FriendRequest] AI chose to abandon for ${characterId} at round ${round}`);
            return;
        }

        if (parsed.action === "add" && parsed.message) {
            const chars = loadCharacters();
            const char = chars.find(c => c.id === characterId);
            // 等回覆的這段時間角色被刪了、或已經加回好友：這份申請不用了
            if (!char || loadChatContacts().some(c => c.characterId === characterId)) return;
            const userName = resolveUserIdentity(characterId, "chat")?.name ?? "使用者";

            // Record the friend request in chat history (enters short-term memory)
            pushChatMessage({
                sessionId: session.id,
                role: "system",
                content: `${char.name}向${userName}發起了好友申請，備註：${parsed.message}`,
            });

            // Store the friend request
            addFriendRequest(characterId, parsed.message, round);
            dispatchFriendRequestUpdated();
            console.log(`[FriendRequest] AI sent friend request for ${characterId}, round ${round}: "${parsed.message.slice(0, 50)}..."`);
        }
    } catch (err) {
        console.warn(`[FriendRequest] Failed to generate reaction for ${characterId}:`, err);
    }
}

export function parseAddFriendResponse(text: string): { action: "add" | "abandon"; message?: string } {
    // 內心想的、夾在信裡的都不算，只看真正說出口的
    // Match [新增好友]message content
    const addMatch = extractHiddenBlocks(text).cleaned.match(/\[新增好友\]([\s\S]*?)(?:\[\/新增好友\]|$)/);
    if (addMatch) {
        const message = addMatch[1].replace(/`{3,}/g, "").trim();
        return message ? { action: "add", message } : { action: "abandon" };
    }

    // 明確寫了 [新增好友] 才算申請；寫「放棄」或沒照格式回的都不建立，免得一句閒聊變成好友申請
    return { action: "abandon" };
}
