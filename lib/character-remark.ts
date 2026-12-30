// 他給她取的備註：回覆裡寫了就存進那個聊天室，並通知畫面。背景回覆用（聊天室自己另有一份，要同時改手上的資料）。
import { loadChatSessions, saveChatSessions } from "./chat-storage";

export function saveCharacterRemarkForUser(sessionId: string, text: string | undefined): void {
    const remark = text?.replace(/[\r\n]/g, " ").trim().slice(0, 20);
    if (!remark) return;
    const sessions = loadChatSessions(), index = sessions.findIndex(item => item.id === sessionId);
    if (index < 0 || sessions[index].isGroup) return;
    const updatedAt = new Date().toISOString();
    sessions[index] = { ...sessions[index], characterRemarkForUser: remark, characterRemarkForUserUpdatedAt: updatedAt };
    saveChatSessions(sessions);
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("chat-character-remark-updated", { detail: { sessionId, remark, updatedAt } }));
}
