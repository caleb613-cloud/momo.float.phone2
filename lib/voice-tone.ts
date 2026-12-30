// lib/voice-tone.ts — 語音條怎麼唸：請他在語音裡用大括號標心情、快慢、停頓、嘆氣這類聲音，本機收下來換成語音服務真的有的選項。
// 模型的字一進來就在這裡拿掉，存檔的字、記憶、通知、歷史都看不到；標過的那份只跟著那條語音存著（mediaData.voiceTone），合成時才用。
// 各種情緒怎麼唸、有哪些聲音可用，參考 N1001 的 MiniMax 語音文件，字句自己寫。
// 只給 MiniMax：情緒、停頓各模型都有；嘆氣咳嗽那些只有 2.8 有，悄悄話只有 2.6 有（官方文件 speech-t2a-http）。
import type { VoiceApiConfig } from "./settings-types";

const HEAD = "### 語音怎麼唸";
/** emotion 沒寫的不指定：讓服務照文字自己選。溫柔對不到官方的選項，happy 太開心、calm 太平，只放慢；煩躁也不當成生氣 */
const MOODS: Readonly<Record<string, { emotion?: string; speed?: number; pause?: number }>> = {
    開心: { emotion: "happy" }, 難過: { emotion: "sad", speed: 0.94, pause: 1.4 }, 生氣: { emotion: "angry" }, 煩躁: {}, 溫柔: { speed: 0.92, pause: 1.2 },
    害怕: { emotion: "fearful" }, 嫌棄: { emotion: "disgusted" }, 驚訝: { emotion: "surprised" }, 平靜: { emotion: "calm" },
};
const WHISPER = "悄悄話";
/** 在她設定的語速上小幅調 */
const SPEEDS: Readonly<Record<string, number>> = { 慢: 0.92, 沒力氣: 0.86, 快: 1.08 };
const PAUSES: Readonly<Record<string, number>> = { 停: 0.5, 停久一點: 1 };
const SOUNDS: Readonly<Record<string, string>> = {
    嘆氣: "sighs", 咳嗽: "coughs", 清喉嚨: "clear-throat", 吸氣: "inhale", 吐氣: "exhale", 吸鼻子: "sniffs", 輕笑: "chuckle", 大笑: "laughs", 喘: "pant", 倒抽一口氣: "gasps", 打噴嚏: "sneezes", 哼一聲: "snorts", 哼歌: "humming", 咂嘴: "lip-smacking",
};
/** 語音世界書會讓他直接寫英文標記：只認官方這 19 個和單複數寫法，換成官方拼法；別的括號不動 */
const OFFICIAL = ["laughs", "chuckle", "coughs", "clear-throat", "groans", "breath", "pant", "inhale", "exhale", "gasps", "sniffs", "sighs", "snorts", "burps", "lip-smacking", "humming", "hissing", "emm", "sneezes"];
const SPELL = new Map(OFFICIAL.flatMap(tag => [[tag, tag], [tag.endsWith("s") ? tag.slice(0, -1) : `${tag}s`, tag]] as const));
const TAG = `[(（]\\s*(?:${[...SPELL.keys()].sort((a, b) => b.length - a.length).join("|")})\\s*[)）]`;
const PAUSE = "<#\\s*\\d{1,2}(?:\\.\\d{1,2})?\\s*#>";
const ENGLISH = new RegExp(`${TAG}|${PAUSE}`, "gi");
const hasSounds = (model?: string) => /speech-2\.8/i.test(model ?? "");
const canWhisper = (model?: string) => /speech-2\.6/i.test(model ?? "");

/** 只放規則，不放例句（他會照抄）。不是 MiniMax、沒開語音就不帶 */
export function buildToneRule(voice: Pick<VoiceApiConfig, "provider" | "model" | "enableTTS"> | null | undefined, who = "你"): string {
    if (!voice?.enableTTS || voice.provider !== "Minimax") return "";
    const sounds = hasSounds(voice.model);
    const moods = [...Object.keys(MOODS), ...(canWhisper(voice.model) ? [WHISPER] : [])];
    const inline = [...Object.keys(PAUSES), ...(sounds ? Object.keys(SOUNDS) : [])];
    return [
        HEAD,
        `- 語音條的字會真的唸出來，可以在裡面用大括號標怎麼唸。最前面標整條的心情和快慢，心情選一個：${moods.join("、")}；快慢選一個：${Object.keys(SPEEDS).join("、")}。`,
        `- 要停頓${sounds ? "或發出聲音" : ""}的地方，在那個位置標：${inline.join("、")}。一條最多兩個。`,
        `- 開心是帶著笑意，不是越講越快；難過就慢、停久一點${sounds ? "，可以吸鼻子" : ""}；煩躁就短、講一半停住${sounds ? "，可以哼一聲" : ""}；溫柔、深情都標溫柔，慢慢說、多停一下。`,
        "- 剛吵完、剛難過，下一條禁止突然變得很開心：照剛發生的事和心裡還留著的情緒，一步一步緩下來。",
        `- 照${who}當下真的有的心情和身體狀況標，看設定和剛剛發生的事；禁止為了效果編出生病、受傷或哭。沒有明顯的情緒就都不標，禁止每條都標。`,
        "- 大括號裡只能放上面這些字，禁止自己造別的，禁止寫在語音條以外的地方，禁止因為標了就把話說長。",
    ].join("\n");
}

type AnyMessage = { content?: unknown };
const RULE_START = `${HEAD}\n- 語音條的字會真的唸出來`;
/** 這次送出去的提示詞有沒有請他標 */
export const asksForTone = (messages: readonly AnyMessage[]): boolean => messages.some(({ content }) => typeof content === "string"
    ? content.includes(RULE_START)
    : Array.isArray(content) && content.some(item => String((item as { text?: unknown })?.text ?? "").includes(RULE_START)));

const KNOWN = [...Object.keys(MOODS), WHISPER, ...Object.keys(SPEEDS), ...Object.keys(PAUSES), ...Object.keys(SOUNDS)];
const WORD = `(?:${[...KNOWN].sort((a, b) => b.length - a.length).join("|")})`;
/** 認得的字：放在哪裡都拿掉 */
const EXACT = new RegExp(`[{｛]\\s*${WORD}(?:[\\s、，,]*${WORD})*\\s*[}｝]`, "g");
/** 語音條裡面：自己造的、忘了收尾的也拿掉，不會被唸出來 */
const ANY = /[{｛][^{}｛｝\n]{0,12}[}｝]/g;
const HALF = new RegExp(`[{｛]\\s*${WORD}|[{}｛｝]`, "g");
const VOICE = /([\[［](?:語音條|语音条|語音条)\s*[:：])([^\]］]+)([\]］])/g;
const tidy = (text: string) => text.replace(/[^\S\n]{2,}/g, " ").trim();
const bare = (text: string) => text.replace(/\s/g, "");

/** 語音條的字，拿掉標記 */
export const stripVoiceTone = (label: string): string => {
    const clean = label.replace(ANY, "").replace(HALF, "").replace(ENGLISH, "");
    return clean === label ? label : tidy(clean);
};

/** 整段回覆拿掉標記。whole：這次請他標了，語音條外面認得的字也拿掉 */
export function readToneMarks(raw: string, whole = false): { text: string; marked: string[] } {
    if (!raw || !/[{｛(（]|<#/.test(raw)) return { text: raw, marked: [] };
    const marked: string[] = [];
    let text = raw.replace(VOICE, (all, open: string, label: string, close: string) => {
        const clean = stripVoiceTone(label);
        if (clean === label) return all;
        // 只有標記、沒有字：那條語音本來就沒東西好唸
        if (!clean) return "";
        marked.push(label.trim());
        return `${open}${clean}${close}`;
    });
    if (whole) {
        if (!/[\[［](?:語音條|语音条|語音条)\s*[:：]/.test(text) && text.search(EXACT) >= 0) marked.push(text.trim());
        text = text.replace(EXACT, "");
    }
    return { text, marked };
}

const KEEP = 20;
const waiting = new Map<string, string[]>();
/** 模型的字一進來就叫這個：回傳乾淨的字，標過的先記著 */
export function takeToneMarks(raw: string, sessionId: string | undefined, whole = true): string {
    const { text, marked } = readToneMarks(raw, whole);
    if (sessionId && marked.length) waiting.set(sessionId, [...(waiting.get(sessionId) ?? []), ...marked].slice(-KEEP));
    return text;
}
/** 整段就是一條語音：連語音世界書的英文標記也拿掉，一樣先記著 */
export function takeSpokenTone(spoken: string, sessionId: string): string {
    const clean = stripVoiceTone(spoken);
    if (clean && clean !== spoken) waiting.set(sessionId, [...(waiting.get(sessionId) ?? []), spoken].slice(-KEEP));
    return clean;
}
/** 這條語音他有沒有標；拿過就清掉 */
export function toneFor(sessionId: string, label: string | undefined): string | undefined {
    const list = waiting.get(sessionId), want = bare(label ?? "");
    if (!want || !list) return undefined;
    const same = list.filter(item => bare(stripVoiceTone(item)) === want);
    if (same.length) waiting.set(sessionId, list.filter(item => !same.includes(item)));
    return same[0];
}
/** 存的時候把標過的那份跟著語音條 */
export function withVoiceTone<T extends { label?: string } | undefined>(sessionId: string, mediaType: string | undefined, data: T): T {
    const tone = mediaType === "audio" ? toneFor(sessionId, data?.label) : undefined;
    return tone ? { ...data, voiceTone: tone } as T : data;
}

export type VoiceDelivery = { text: string; emotion?: string; speed?: number };
/**
 * 要送去合成的字和選項。字後來改過（跟標過的那份對不上）、沒標、不是 MiniMax，都照原本的字唸。
 */
export function voiceDelivery(speech: string, tone: string | undefined, voice: Pick<VoiceApiConfig, "provider" | "model">): VoiceDelivery {
    if (!tone || voice.provider !== "Minimax" || bare(stripVoiceTone(tone)) !== bare(speech)) return { text: speech };
    let emotion: string | undefined, speed: number | undefined, mood: (typeof MOODS)[string] | undefined;
    const speakable = (text: string) => /[\p{L}\p{N}]/u.test(text);
    const pieces: Array<{ text: string } | { pause: number } | { sound: string }> = [];
    let at = 0;
    for (const match of tone.matchAll(new RegExp(`${ANY.source}|${ENGLISH.source}`, "gi"))) {
        pieces.push({ text: tone.slice(at, match.index) });
        at = match.index + match[0].length;
        if (match[0].startsWith("<")) { pieces.push({ pause: Math.min(2, Math.max(0.1, Number(match[0].replace(/[^\d.]/g, "")))) }); continue; }
        const tag = /^[(（]/.test(match[0]) ? SPELL.get(match[0].slice(1, -1).trim().toLowerCase()) : undefined;
        if (tag) { if (hasSounds(voice.model)) pieces.push({ sound: tag }); continue; }
        for (const word of match[0].match(new RegExp(WORD, "g")) ?? []) {
            if (MOODS[word]) mood ??= MOODS[word];
            else if (word === WHISPER) emotion ??= canWhisper(voice.model) ? "whisper" : undefined;
            else if (SPEEDS[word]) speed ??= SPEEDS[word];
            else if (PAUSES[word]) pieces.push({ pause: Math.round(PAUSES[word] * (mood?.pause ?? 1) * 100) / 100 });
            else if (hasSounds(voice.model)) pieces.push({ sound: SOUNDS[word] });
        }
    }
    pieces.push({ text: tone.slice(at) });
    emotion ??= mood?.emotion; speed ??= mood?.speed;
    let text = "", marks = 0, pause = 0, afterSound = false;
    for (const piece of pieces) {
        if ("pause" in piece) { pause = Math.max(pause, piece.pause); continue; }
        if ("sound" in piece) { if (marks < 2) { text += `(${piece.sound})`; marks += 1; afterSound = true; } pause = 0; continue; }
        const words = piece.text.replace(HALF, "");
        if (!words.trim()) continue;
        // 停頓只能夾在兩段唸得出聲的字中間，不能連著放
        if (pause && !afterSound && speakable(text) && speakable(words) && marks < 2) { text += `<#${pause}#>`; marks += 1; }
        text += words; pause = 0; afterSound = false;
    }
    return { text: tidy(text) || speech, ...(emotion ? { emotion } : {}), ...(speed ? { speed } : {}) };
}
