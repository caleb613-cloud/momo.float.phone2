// lib/attached-chat.ts — 線下和各個 App（日記、朋友圈、劇情、查手機、排日程……）附帶的線上私聊：最近 20 則照帶；更早的，整理進記憶的才不帶，還沒整理的照帶。
// 整理過的慢信和私聊事件只留日期和開頭一兩句。只決定送什麼，不動存著的。
import { clipAtSentence } from "./round-summary";

export const ATTACHED_CHAT_TAIL = 20;
/** 整理過的信、事件留幾個字 */
const EVENT_CHARS = 60;

type Attached = { id: string; content: string; timestamp: string; privateEvent?: { head: string; text: string } };

/** 信：「某某在某天寫給你的慢信」和「內文」拆開；後面的禁止照留 */
const LETTER = /^([\s\S]*?在信裡寫)：\n「([\s\S]*)」(?:\n([\s\S]*))?$/;

/**
 * entries：這位角色的線上私聊（舊到新）。covered：整理進記憶了沒。eventTail：往回看幾則以內的事件留摘要。
 * whole：這幾封信整封帶（lettersInFull）。
 * 回傳留下的那些（舊到新）；整理過的事件 content 換成短的。
 */
export function fitAttachedChat<T extends Attached>(entries: readonly T[], covered: (entry: T) => boolean, eventTail: number, whole: ReadonlySet<string> = new Set()): T[] {
    const talk = entries.filter(entry => !entry.privateEvent);
    const recent = new Set(talk.slice(-ATTACHED_CHAT_TAIL));
    const events = new Set(entries.slice(-Math.max(eventTail, ATTACHED_CHAT_TAIL)).filter(entry => entry.privateEvent));
    const rules = new Set<string>();
    const kept: T[] = [];
    for (let i = entries.length - 1; i >= 0; i--) {
        const entry = entries[i];
        if (!covered(entry) || recent.has(entry) || whole.has(entry.id)) {
            const own = entry.privateEvent && LETTER.exec(entry.privateEvent.text)?.[3];
            if (own) rules.add(own);
            kept.push(entry);
            continue;
        }
        if (!entry.privateEvent || !events.has(entry)) continue;
        const { head, text } = entry.privateEvent;
        const letter = LETTER.exec(text);
        const clip = (value: string) => { const flat = value.replace(/\s+/g, " ").trim(), short = clipAtSentence(flat, EVENT_CHARS); return short.length < flat.length ? `${short}（後面整理進記憶了）` : flat; };
        // 信後面的禁止每封都一樣：留最新那封的
        const rule = letter?.[3] && !rules.has(letter[3]) ? letter[3] : "";
        if (rule) rules.add(rule);
        kept.push({ ...entry, content: `${head} ${letter ? `${letter[1]}：「${clip(letter[2])}」${rule ? `\n${rule}` : ""}` : clip(text)}` });
    }
    return kept.reverse();
}
