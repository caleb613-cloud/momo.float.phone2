// lib/tone-rule.ts — 角色說話的用詞和口氣：所有會產生角色說話或敘述的請求共用這一條，每次只帶一次。
// 設定裡關掉「台灣用語」就不補。內建文風裡已經有；沒帶內建文風的（短文、關掉文風、綁了文風世界書、那段自己改過）由各自的提示裡補。
import { loadChatAppSettings } from "./chat-storage";

export const TONE_RULE = "禁止大陸用語、中國北方口語和兒化音。古風、奇幻、末日這些題材只影響場景和物件，角色怎麼說話照人設；人設沒寫粗獷，禁止寫成粗獷口氣。人設另有指定口音或語言時照人設。";

export const isTaiwanPhrasingEnabled = (): boolean => loadChatAppSettings().taiwanPhrasing !== false;

/** sent：這次已經要送的文字（內建文風）；裡面有了就回空字串 */
export const toneRule = (sent = ""): string => (sent.includes(TONE_RULE) || !isTaiwanPhrasingEnabled() ? "" : TONE_RULE);

/** 內建文風連同口氣規則：文風裡沒有那條時補在前面 */
export const withTone = (house: string): string[] => [toneRule(house), house].filter(Boolean);
