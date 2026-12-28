// lib/retracted-messages.ts — 收回的訊息怎麼進提示詞。
// - 他還沒回過話就收回：等於沒看到，內容不送，只留一句「收回了一則訊息」。收回當下記在訊息上（retractedUnseen），以前收回的沒有這個記號，照後面有沒有回過話看
// - 他看過、後來也回過話：原文留著（不然後面接不起來），並寫明禁止主動再提
// 純函式。
import type { ChatMessage } from "./chat-storage";

type Retractable = Pick<ChatMessage, "role" | "isRetracted" | "retractedUnseen">;

/** 每一則收回的訊息，收回之後（往後）還有沒有角色說過話 */
export function retractedSeen(history: readonly Retractable[]): boolean[] {
    const seen = new Array<boolean>(history.length).fill(false);
    let replied = false;
    for (let i = history.length - 1; i >= 0; i--) {
        // 他自己說的話，他當然知道
        // 收回當下就記了「他沒看過」的，之後回幾次話都一樣沒看過
        seen[i] = !history[i].retractedUnseen && (replied || history[i].role === "assistant");
        if (history[i].role === "assistant") replied = true;
    }
    return seen;
}

/** 判斷氣氛、節奏時用：拿掉他沒看到就收回的那幾則（他看過才收回的照算） */
export function withoutUnseenRetractions<T extends Retractable>(history: readonly T[]): T[] {
    if (!history.some(message => message.isRetracted)) return history as T[];
    const seen = retractedSeen(history);
    return history.filter((message, i) => !message.isRetracted || seen[i]);
}

/** 給裝進來的 App 看的內容：收回的只剩「收回了」這件事，原文、圖片、附帶資料都不給 */
export function contentForApps<T extends Pick<ChatMessage, "content" | "isRetracted" | "mediaData">>(message: T): Pick<ChatMessage, "content" | "mediaData"> {
    return message.isRetracted ? { content: "", mediaData: undefined } : { content: String(message.content ?? ""), mediaData: message.mediaData };
}

export function unseenRetractionText(who: string): string {
    return `${who || "對方"}剛才傳了一則訊息又收回了，內容沒有看到。禁止猜內容或假裝看到，也不必特別追問。`;
}

export function seenRetractionText(who: string, own: boolean): string {
    return own
        ? `上面這條訊息後來收回了：禁止主動再提裡面的內容，對方自己說起才接。`
        : `${who || "對方"}後來收回了上面這條訊息：當時看過、也聊過了，禁止主動再提或引用裡面的內容；${who || "對方"}自己又說起，才照當時聊過的自然接。`;
}

/** 群聊：直接改在送進組裝的那份歷史上（則數不變）。content 已經是「[名字]: 內容」。 */
export function applyGroupRetractions(history: ChatMessage[], nameOf: (message: ChatMessage) => string): ChatMessage[] {
    if (!history.some(message => message.isRetracted)) return history;
    const seen = retractedSeen(history);
    return history.map((message, i) => {
        if (!message.isRetracted) return message;
        const who = nameOf(message);
        if (seen[i]) return { ...message, content: `${message.content}\n（${seenRetractionText(who, message.role === "assistant")}）` };
        const { mediaType: _type, mediaUrl: _url, mediaData: _data, ...rest } = message;
        return { ...rest, content: `（${unseenRetractionText(who)}）` };
    });
}
