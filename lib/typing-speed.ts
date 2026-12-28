// lib/typing-speed.ts — 打字速度：回覆一則一則出現時，每則等多久。只有設定和算法，不碰畫面。
// 預設關：跟以前一樣一則一則、固定間隔。打開「模擬真實打字速度」才照字數等，也才請他標節奏。
// 全部角色的存在聊天設定，單獨改的存在那個聊天室。

import { findChatSessionById, isSessionStreamingEnabled, loadChatAppSettings, type ChatSession } from "./chat-storage";

export type TypingSpeedName = "fast" | "natural" | "slow" | "custom";
/** 每個字幾秒、兩則之間停幾秒、一則最多等幾秒 */
export type TypingPace = { perChar: number; gap: number; max: number };
export type TypingSpeedSettings = { /** 模擬真實打字速度 */ simulate?: boolean; allAtOnce?: boolean; speed?: TypingSpeedName } & Partial<TypingPace>;
/** 他自己標的（或本機看字面補的）節奏 */
export type MessagePace = "blurt" | "normal" | "hesitate";

export const TYPING_PRESETS: Record<Exclude<TypingSpeedName, "custom">, TypingPace> = {
    fast: { perChar: 0.08, gap: 0.4, max: 4 },
    natural: { perChar: 0.22, gap: 0.8, max: 8 },
    slow: { perChar: 0.35, gap: 1.5, max: 15 },
};
export const TYPING_RANGES: Record<keyof TypingPace, { min: number; max: number; step: number }> = {
    perChar: { min: 0, max: 1, step: 0.02 },
    gap: { min: 0, max: 5, step: 0.1 },
    max: { min: 1, max: 30, step: 1 },
};

const within = (value: unknown, key: keyof TypingPace): number => {
    const { min, max } = TYPING_RANGES[key];
    return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : TYPING_PRESETS.natural[key];
};

/** 存著的不管缺什麼、寫壞什麼，都變成能用的一份 */
export function normalizeTypingSpeed(raw: unknown): { simulate: boolean; allAtOnce: boolean; speed: TypingSpeedName } & TypingPace {
    const value = (raw && typeof raw === "object" ? raw : {}) as TypingSpeedSettings;
    const speed: TypingSpeedName = (["fast", "slow", "custom"] as const).find(name => name === value.speed) ?? "natural";
    const pace = speed === "custom"
        ? { perChar: within(value.perChar, "perChar"), gap: within(value.gap, "gap"), max: within(value.max, "max") }
        : TYPING_PRESETS[speed];
    // 兩個不會同時開
    const simulate = value.simulate === true;
    return { simulate, allAtOnce: !simulate && value.allAtOnce === true, speed, ...pace };
}

/** 這個聊天室現在用哪一份：單獨改過的優先 */
export function typingSpeedOf(session: Pick<ChatSession, "typingSpeed"> | null | undefined): ReturnType<typeof normalizeTypingSpeed> {
    return normalizeTypingSpeed(session?.typingSpeed ?? loadChatAppSettings().typingSpeed);
}

/** 沒打開模擬時，兩則之間固定隔這麼久 */
export const PLAIN_GAP_MS = 800;

/** 打開了模擬、也沒開串流：照字數等，並請他標節奏 */
export function simulatesTyping(sessionId: string): boolean {
    const session = findChatSessionById(sessionId);
    return typingSpeedOf(session).simulate && !isSessionStreamingEnabled(session, true);
}

/** 一次全部出來，或開了串流：不等 */
export function showsAllAtOnce(sessionId: string): boolean {
    const session = findChatSessionById(sessionId);
    return isSessionStreamingEnabled(session, true) || typingSpeedOf(session).allAtOnce;
}

type Typed = { content?: string; mediaType?: string; mediaData?: { label?: string } | undefined };

/** 打這則大約等於打幾個字。英文字母、網址打得快，標點和空白不算滿 */
export function typedLength(part: Typed): number {
    const count = (text: string) => {
        let total = 0;
        // 雙語「原文|譯文」只算他打的原文
        const typed = text.split("\n").map(line => line.split(/[|｜]/)[0]).join("");
        for (const char of typed.replace(/https?:\/\/\S+/g, "網址網址網址")) total += /\s/.test(char) ? 0 : /[\x21-\x7e]/.test(char) ? 0.4 : 1;
        return total;
    };
    const text = part.content?.trim() ?? "";
    switch (part.mediaType) {
        case undefined: case "quote": return count(text);
        case "audio": return Math.max(4, count(part.mediaData?.label ?? text)); // 錄音跟說話一樣久
        case "sticker": case "poke": case "group_admin_notice": case "dice": return 3;
        case "image": case "video": case "media_file": return 8 + count(text);
        default: return 6;
    }
}

/** 沒標的時候看字面：吞吞吐吐的久一點，短短一聲的快一點 */
export function guessPace(part: Typed): MessagePace {
    if (part.mediaType && part.mediaType !== "audio" && part.mediaType !== "quote") return "normal";
    const text = (part.mediaType === "audio" ? part.mediaData?.label ?? part.content : part.content)?.trim() ?? "";
    if (/^(?:…|\.{2,}|。{2,}|⋯)/.test(text) || (text.match(/…+|⋯+|\.{3,}/g)?.length ?? 0) >= 2
        || /([\u4e00-\u9fff])(?:…+|⋯+|\.{2,}|、)\1/.test(text)) return "hesitate";
    return Array.from(text.replace(/[\s!！?？。~～]/g, "")).length <= 4 && /[!！]|[?？]{2,}/.test(text) ? "blurt" : "normal";
}

export type TypingStep = { ms: number; typing: boolean };
const PACE_FACTOR: Record<MessagePace, number> = { blurt: 0.5, normal: 1, hesitate: 1.6 };
/** 短到這樣就不必停：看起來只會像閃了一下 */
const MIN_PAUSED_MS = 1200;

/**
 * 這則出現前要等的時間，拆成「正在輸入」和「停一下」。
 * elapsedMs：這輪第一則帶，模型寫的時候已經等過的時間要扣掉。random 給 0～1。
 */
export function planTyping(part: Typed, speed: TypingPace, options: { pace?: MessagePace; elapsedMs?: number; random?: number } = {}): TypingStep[] {
    if (!part.content?.trim() && !part.mediaType) return []; // 只馱面板的空訊息，看不到
    const pace = options.pace ?? guessPace(part);
    const first = options.elapsedMs !== undefined;
    const seconds = typedLength(part) * speed.perChar + (first ? 0 : speed.gap);
    const jitter = 0.85 + Math.min(1, Math.max(0, options.random ?? Math.random())) * 0.3;
    const total = Math.min(speed.max * 1000, seconds * 1000 * PACE_FACTOR[pace] * jitter);
    const left = Math.round(total - (options.elapsedMs ?? 0));
    if (left <= 0) return [];
    if (pace !== "hesitate" || left < MIN_PAUSED_MS) return [{ ms: left, typing: true }];
    const before = Math.round(left * 0.4), pause = Math.round(left * 0.3);
    return [{ ms: before, typing: true }, { ms: pause, typing: false }, { ms: left - before - pause, typing: true }];
}

/** 設定裡那行字：幾個字的訊息大約等幾秒 */
export function estimateSeconds(chars: number, speed: TypingPace): number {
    return Math.round(Math.min(speed.max, speed.gap + chars * speed.perChar) * 10) / 10;
}
