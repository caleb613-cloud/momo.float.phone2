// lib/tone-rule.ts — 角色說話的用詞和口氣：所有會產生角色說話或敘述的請求共用這一條，每次只帶一次。
// 設定裡關掉「台灣用語」就不補。內建文風裡已經有；沒帶內建文風的（短文、關掉文風、綁了文風世界書、那段自己改過）由各自的提示裡補。
import { loadChatAppSettings } from "./chat-storage";
import { TONE_RULE } from "./tone-rule-text";

export { TONE_RULE };

export const isTaiwanPhrasingEnabled = (): boolean => loadChatAppSettings().taiwanPhrasing !== false;

/** sent：這次已經要送的文字（內建文風）；裡面有了就回空字串 */
export const toneRule = (sent = ""): string => (sent.includes(TONE_RULE) || !isTaiwanPhrasingEnabled() ? "" : TONE_RULE);

/** 內建文風連同口氣規則：文風裡沒有那條時補在前面 */
export const withTone = (house: string): string[] => [toneRule(house), house].filter(Boolean);
