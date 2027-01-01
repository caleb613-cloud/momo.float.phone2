// lib/online-before.ts — 線下剛開始、還沒有往來的第一輪：世界書關鍵字先看線上最近幾則，免得接不上剛才在聊的事。
import { isSystemInstructionMessage, loadChatMessages, loadChatSessions, type ChatMessage } from "./chat-storage";
import { directMessageBody, isPromptHiddenChatMessage } from "./short-term-assembler";

const FIRST_ROUND_LINES = 6;
type Line = { role: string; content: string };

function lastLines(sessionId: string, lineOf: (msg: ChatMessage) => string): Line[] {
    const messages = loadChatMessages(sessionId);
    const lines: Line[] = [];
    for (let i = messages.length - 1; i >= 0 && lines.length < FIRST_ROUND_LINES; i--) {
        const msg = messages[i];
        if ((msg.role !== "user" && msg.role !== "assistant") || msg.isRetracted || isPromptHiddenChatMessage(msg) || isSystemInstructionMessage(msg)) continue;
        const content = lineOf(msg);
        if (content.trim()) lines.push({ role: msg.role, content });
    }
    return lines.reverse();
}

/** 他已經回過就不是第一輪 */
const started = (history: readonly ChatMessage[]) => history.some(msg => msg.role === "assistant" && !msg.isRetracted);

export function onlineBefore(characterId: string, history: readonly ChatMessage[]): Line[] | undefined {
    if (started(history)) return undefined;
    const session = loadChatSessions().find(item => !item.isGroup && item.contactId === characterId);
    return session && lastLines(session.id, directMessageBody);
}

export function onlineBeforeGroup(sessionId: string, history: readonly ChatMessage[], nameOf: (characterId: string) => string | undefined, userName: string): Line[] | undefined {
    if (started(history)) return undefined;
    // 名字寫進內容裡，跟群聊紀錄一樣；角色名當關鍵字的條目才對得到
    return lastLines(sessionId, msg => {
        const body = directMessageBody(msg);
        return body.trim() ? `${msg.role === "user" ? userName : nameOf(msg.senderCharacterId ?? "") ?? msg.senderName ?? ""}: ${body}` : "";
    });
}
