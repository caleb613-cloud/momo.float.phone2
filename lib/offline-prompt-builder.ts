// lib/offline-prompt-builder.ts
// 線下聊天曆史構造：把「線下輪次」（ChatOfflineTurn）轉成與線上同構的 ChatMessage[]。
// assistant 訊息內容用 <content> + 摘要 XML 包裹，與真實線下生成（generateOfflineChatCompletion
// / generateGroupOfflineChatCompletion）完全一致。
// chat-room（真實發送）與提示詞檢視器（預覽）共用本模組，保證「預覽 = 即將發出的提示詞」。

import type { ChatSession, ChatMessage } from "./chat-storage";
import type { ChatOfflineTurn } from "./chat-offline-storage";
import { dropStoryDraft } from "./story-tail";

export function formatOfflineTurnXml(turn: ChatOfflineTurn): string {
    const summaryTag = turn.summaryTag?.trim() || "summary";
    const raw = turn.rawText?.trim();
    // 摘要是後來補提的：原文裡沒有，接在後面，之後才讀得到（跟畫面上那份一樣）
    if (raw) {
        const summary = turn.summary?.trim();
        if (!summary) return raw;
        // 只留了空標籤的，也算沒有
        const kept = [summaryTag, "summary"].reduce((text, tag) => {
            const from = text.indexOf(`<${tag}>`), to = text.indexOf(`</${tag}>`, from);
            return from >= 0 && to > from && !text.slice(from + tag.length + 2, to).trim() ? (text.slice(0, from).trimEnd() + text.slice(to + tag.length + 3)).trim() : text;
        }, raw);
        return !kept.includes(`<${summaryTag}>`) && !kept.includes("<summary>") ? `${kept}\n<${summaryTag}>\n${summary}\n</${summaryTag}>` : raw;
    }
    // rawText 缺失（舊資料）時重建完整 XML：思維鏈（thinkingText）存在則按原標籤拼回，
    // 保證歷史上下文裡保留這一輪的思考內容
    const thinkingTag = turn.thinkingTag?.trim() || "thinking";
    const thinkingBlock = turn.thinkingText?.trim()
        ? `<${thinkingTag}>\n${turn.thinkingText.trim()}\n</${thinkingTag}>`
        : "";
    return [
        thinkingBlock,
        "<content>",
        turn.assistantContent,
        "</content>",
        `<${summaryTag}>`,
        turn.summary,
        `</${summaryTag}>`,
    ].filter(Boolean).join("\n");
}

export function buildOfflinePromptHistory(
    session: ChatSession,
    turns: ChatOfflineTurn[],
    pendingUserContent: string,
): ChatMessage[] {
    const history: ChatMessage[] = [];
    for (const turn of turns) {
        const assistantAt = turn.createdAt;
        const userAtMs = new Date(turn.createdAt).getTime() - 1;
        const userAt = Number.isFinite(userAtMs) ? new Date(userAtMs).toISOString() : turn.createdAt;
        if (turn.userContent.trim()) {
            history.push({
                id: `${turn.id}_user`,
                sessionId: session.id,
                role: "user",
                content: turn.userContent,
                status: "sent",
                createdAt: userAt,
            });
        }
        history.push({
            id: `${turn.id}_assistant`,
            sessionId: session.id,
            role: "assistant",
            // <content> 前面的草稿不送進下一輪；編輯那格用的原文不動
            content: dropStoryDraft(formatOfflineTurnXml(turn)),
            status: "sent",
            createdAt: assistantAt,
            ...(session.isGroup ? { senderName: session.groupName || "群聊線下" } : {}),
        });
    }
    if (pendingUserContent.trim()) {
        history.push({
            id: `offline_pending_${Date.now()}`,
            sessionId: session.id,
            role: "user",
            content: pendingUserContent.trim(),
            status: "sent",
            createdAt: new Date().toISOString(),
        });
    }
    return history;
}
