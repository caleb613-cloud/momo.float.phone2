// lib/declined-call-reply.ts — 在桌面拒接來電之後，請他回一句
import { flattenCompletionResult, generateChatCompletion } from "./chat-engine";
import { settleSessionMemory } from "./chat-memory-settle";
import { findChatSessionById, loadChatMessages, pushChatMessage } from "./chat-storage";
import { scheduleFollowUp } from "./follow-up-service";
import { kvRemove, kvSet } from "./kv-db";
import { pushReplyFailure } from "./reply-failure";
import { parseAIResponse } from "./rich-message-parser";
import { formatFailureLine } from "./usage-log";

export async function replyToDeclinedCall(sessionId: string): Promise<void> {
    const session = findChatSessionById(sessionId);
    if (!session) return;
    kvSet("chat-generating:" + sessionId, JSON.stringify({ startedAt: Date.now() }));
    try {
        const text = flattenCompletionResult(await generateChatCompletion(session, loadChatMessages(sessionId), { appTags: ["chat", "text"] }));
        if (!findChatSessionById(sessionId)) return; // 等的時候聊天刪掉了，回覆不寫進去
        const { parts, stateValues } = parseAIResponse(text, [], { splitLines: true });
        for (const p of parts) {
            if (p.mediaType === "voice_call" || p.mediaType === "video_call") continue;
            pushChatMessage({ sessionId, role: "assistant", content: p.content, mediaType: p.mediaType, mediaData: p.mediaData });
        }
        settleSessionMemory(sessionId);
        scheduleFollowUp(sessionId, 0, stateValues);
    } catch (error) {
        console.warn("[declined-call] reply failed:", error);
        // 跟在聊天室裡沒回成一樣留一行；等的時候聊天已經刪掉就不留
        if (findChatSessionById(sessionId)) pushReplyFailure(sessionId, `⚠️ ${formatFailureLine(error)}`);
    } finally {
        kvRemove("chat-generating:" + sessionId);
        window.dispatchEvent(new CustomEvent("chat-bg-complete", { detail: { sessionId } }));
    }
}
