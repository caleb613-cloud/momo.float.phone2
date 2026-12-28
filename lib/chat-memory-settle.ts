// lib/chat-memory-settle.ts — 私聊一輪回覆存好之後的收尾：照實際多出來的則數加，再看要不要整理記憶。
// 聊天室、背景回覆、通話、線下、主動訊息、接回中斷的回覆都走這裡；整理什麼、怎麼整理不在這裡管。
import { loadCharacters } from "./character-storage";
import { findChatSessionById, takeSavedMessageCount } from "./chat-storage";
import { incrementEventCounter } from "./memory-storage";
import { maybeRunSummarization } from "./memory-summarizer";

/**
 * 一輪結束、訊息都存好後叫一次。沒有他的新訊息（失敗、取消、空白、已經收過尾）就什麼都不做，
 * 她先傳的那幾則留著，等下一次他真的回了再一起算。
 * extra：不是存成聊天訊息的那幾則（線下一輪算兩則、第三方 App 的一次生成）。
 */
export function settleChatMemory(characterId: string, extra = 0): void {
    const added = takeSavedMessageCount(characterId, extra > 0) + extra;
    if (added <= 0) return;
    const name = loadCharacters().find(item => item.id === characterId)?.name;
    if (!name) return;
    for (let i = 0; i < added; i += 1) incrementEventCounter(characterId);
    maybeRunSummarization(characterId, name).catch(err => console.warn("[ChatMemory] summarization failed:", err));
}

/** 只知道是哪個聊天室時用；群聊有自己的收尾，不在這裡 */
export function settleSessionMemory(sessionId: string, extra = 0): void {
    const session = findChatSessionById(sessionId);
    if (session && !session.isGroup) settleChatMemory(session.contactId, extra);
}
