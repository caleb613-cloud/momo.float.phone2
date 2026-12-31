// lib/rescued-voice.ts — 語音條合成好的音訊記在哪：語音記在自己身上；從原文補救出來的泡泡（編號帶 __display_）記在原本那一則。
import type { ChatMessage } from "./chat-storage";

/** 畫面上的泡泡存在哪一則 */
export const storedIdOf = (displayId: string): string => displayId.replace(/__display_\w+$/, "");

/** 本來不是語音的（補救出來的）另外記，照要唸的字找，原本的內容一個字都不動 */
export function withVoiceAudio(message: ChatMessage, mediaUrl: string, spoken: string): ChatMessage {
    return message.mediaType === "audio"
        ? { ...message, mediaUrl, mediaData: { ...message.mediaData, synthesizedFromText: spoken } }
        : { ...message, mediaData: { ...message.mediaData, rescuedVoices: { ...message.mediaData?.rescuedVoices, [spoken]: mediaUrl } } };
}
