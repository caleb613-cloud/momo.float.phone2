// lib/group-sender-name.ts — 群裡這句是誰說的：訊息裡存的是當時的名字，畫面照編號顯示他現在的名字，存著的不改。
// 角色刪掉了、路人、以前沒記編號的，照舊用存著的名字。
import { loadCharacters } from "./character-storage";
import type { ChatMessage } from "./chat-storage";
import { isGroupExtraId } from "./group-extras";

export function senderNameNow(msg: Pick<ChatMessage, "senderCharacterId" | "senderName">): string | undefined {
    const id = msg.senderCharacterId;
    return (id && !isGroupExtraId(id) && loadCharacters().find(item => item.id === id)?.name?.trim()) || msg.senderName;
}
