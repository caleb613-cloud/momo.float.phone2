import { loadCharacters } from "./character-storage";
import { loadChatContacts, loadChatSessions } from "./chat-storage";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
// lib/friend-request-storage.ts
// Friend request storage — manages pending/accepted/rejected friend requests
// from AI characters after user deletes them.

export type FriendRequest = {
    id: string;
    characterId: string;
    message: string;         // AI's friend request message（failed 時是沒收到的原因）
    status: "pending" | "accepted" | "rejected" | "abandoned" | "failed";
    round: number;           // attempt number (1, 2, 3)
    createdAt: string;       // ISO date
};

const STORAGE_KEY = "ai_phone_friend_requests_v1";
registerKvMigration(STORAGE_KEY);

export function loadFriendRequests(): FriendRequest[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(STORAGE_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

function saveFriendRequests(requests: FriendRequest[]): void {
    if (typeof window === "undefined") return;
    kvSet(STORAGE_KEY, JSON.stringify(requests));
}

export function addFriendRequest(characterId: string, message: string, round: number): FriendRequest {
    const all = loadFriendRequests();
    const req: FriendRequest = {
        id: `freq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId,
        message,
        status: "pending",
        round,
        createdAt: new Date().toISOString(),
    };
    all.push(req);
    saveFriendRequests(all);
    return req;
}

export function updateFriendRequestStatus(
    requestId: string,
    status: FriendRequest["status"],
): void {
    const all = loadFriendRequests();
    const idx = all.findIndex(r => r.id === requestId);
    if (idx !== -1) {
        all[idx].status = status;
        saveFriendRequests(all);
    }
}

/** Get all pending requests (for UI display). */
export function getPendingFriendRequests(): FriendRequest[] {
    const all = loadFriendRequests();
    if (all.length === 0) return [];

    const characterIds = new Set(loadCharacters().map(c => c.id));
    const contactCharacterIds = new Set(loadChatContacts().map(c => c.characterId));
    let changed = false;

    const activeRequests = all.filter(r => {
        if (r.status !== "pending") return true;
        const stale = !characterIds.has(r.characterId) || contactCharacterIds.has(r.characterId);
        if (stale) {
            changed = true;
            return false;
        }
        return true;
    });

    if (changed) saveFriendRequests(activeRequests);
    return activeRequests.filter(r => r.status === "pending");
}

/** 他的反應沒收到：記下原因和第幾次，同一個人只留最新的一筆 */
export function noteFailedReaction(characterId: string, reason: string, round: number): void {
    dropFailedReaction(characterId);
    const { id } = addFriendRequest(characterId, reason, round);
    updateFriendRequestStatus(id, "failed");
}
export function dropFailedReaction(characterId: string): void {
    const all = loadFriendRequests(), kept = all.filter(r => !(r.characterId === characterId && r.status === "failed"));
    if (kept.length !== all.length) saveFriendRequests(kept);
}
/** 還等著她決定要不要再問一次的；角色刪了、已經加回好友的不列 */
export function getFailedReactions(): FriendRequest[] {
    const failed = loadFriendRequests().filter(r => r.status === "failed");
    if (failed.length === 0) return [];
    const known = new Set(loadCharacters().map(c => c.id)), friends = new Set(loadChatContacts().map(c => c.characterId));
    const chats = new Set(loadChatSessions().filter(s => !s.isGroup).map(s => s.contactId));
    return failed.filter(r => known.has(r.characterId) && !friends.has(r.characterId) && chats.has(r.characterId));
}

/** Get the latest request for a character (any status). */
export function getLatestRequestForCharacter(characterId: string): FriendRequest | null {
    const all = loadFriendRequests().filter(r => r.characterId === characterId);
    if (all.length === 0) return null;
    return all[all.length - 1];
}

/** Clean up all requests for a character (e.g., after accepting). */
export function clearRequestsForCharacter(characterId: string): void {
    const all = loadFriendRequests();
    saveFriendRequests(all.filter(r => r.characterId !== characterId));
}

/** Dispatch event for UI refresh. */
export function dispatchFriendRequestUpdated(): void {
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("friend-requests-updated"));
    }
}
