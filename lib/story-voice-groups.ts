// lib/story-voice-groups.ts — 劇情朗讀：同一段裡同一個人連著說的幾句「」合成一次唸，語氣才連得起來。旁白不唸。
// 畫面（story-html-renderer）用它決定哪幾句是一組，劇情頁照組播。純函式。
import { splitBilingualText } from "./bilingual-text";
import { stripStoryAccents } from "./story-accent";

/** 一組最多幾個字；加下一句會超過就另起一組 */
export const STORY_VOICE_GROUP_MAX = 300;

export type VoiceQuote = { start: number; end: number; text: string; speaker?: string };
/** userPronoun：旁白裡叫她「她」或「他」 */
export type VoiceNames = { character?: string; user?: string; userPronoun?: string };
type Who = "char" | "user" | "他" | "她" | "我";

/** 敘述裡直接寫出來的說話動詞 */
const SAID = /(?:說道|問道|答道|喊道|應道|回道|說|問|喊|答|應聲|開口)(?!不出|不上|不定|法|題|話聲)/;
/** 說話動詞前面只有這些字時，沒有換人 */
const HOW = /^(?:又|再|才|就|便|也|還|接著|跟著|然後|最後|終於|忽然|繼續|慢慢|低聲|輕聲|小聲|沉聲|柔聲|悶聲|淡淡|笑著|補充?|一字一句|頓了頓|停了停|過了一會兒?|半晌|地|的|這才|這樣|如此|，|\s)*$/;

function peopleIn(clause: string, names: VoiceNames): Who | null {
    const head = clause.trim();
    if (names.character && head.startsWith(names.character)) return "char";
    if (names.user && head.startsWith(names.user)) return "user";
    const pronoun = /^(?:而|但|可是|只見|是)?([他她你妳我])(?!們)/.exec(head)?.[1];
    if (!pronoun) return null;
    return pronoun === "你" || pronoun === "妳" || pronoun === names.userPronoun ? "user" : pronoun as Who;
}
/** 主角名字和他（她）可以是同一個人；其他不同的稱呼都當成不同人 */
const samePerson = (a: Who, b: Who): boolean => a === b || (a === "char" && (b === "他" || b === "她")) || (b === "char" && (a === "他" || a === "她"));

/** 兩句中間的旁白：提到誰在動、誰在說；有認不出的人在說就回 null */
function peopleBetween(text: string, names: VoiceNames): Who[] | null {
    const people: Who[] = [];
    for (const clause of text.split(/[，。！？；…、：:,.!?;]+/)) {
        const who = peopleIn(clause, names);
        if (who) { people.push(who); continue; }
        const said = SAID.exec(clause);
        if (said && !HOW.test(clause.slice(0, said.index).trim())) return null;
    }
    return people;
}
/** 這句後面緊接著的旁白寫明是誰說的 */
function saidBy(after: string, names: VoiceNames): Who | "other" | null {
    const clause = after.split(/[，。！？；…、,.!?;]/)[0];
    // 結尾是冒號：講的是下一句是誰說的
    if (!SAID.test(clause) || /[：:]\s*$/.test(clause)) return null;
    const who = peopleIn(clause, names);
    return who ?? (HOW.test(clause.slice(0, SAID.exec(clause)!.index).trim()) ? null : "other");
}

/** 這句前面用冒號帶出來的是誰（「她說：」） */
function ledBy(before: string, names: VoiceNames): Who | null {
    const line = before.split("\n").pop()!.trimEnd();
    return /[：:]$/.test(line) ? peopleIn(line.slice(0, -1).split(/[，。！？；…、：:,.!?;]+/).pop()!, names) : null;
}

/**
 * 每一句屬於第幾組。同一段（沒有換行）、中間的旁白只有同一個人在動、長度沒超過，才跟前一句同組；
 * 看不準是不是換人說話時就分開。
 */
export function groupVoiceQuotes(source: string, quotes: readonly VoiceQuote[], names: VoiceNames = {}): number[] {
    const groups: number[] = [];
    let people: Who[] = [], length = 0;
    quotes.forEach((quote, i) => {
        const before = quotes[i - 1];
        const between = before ? source.slice(before.end, quote.start) : "";
        const nextLine = source.slice(quote.end, quotes[i + 1]?.start ?? source.length).split("\n")[0];
        const own = saidBy(nextLine, names);
        const middle = peopleBetween(between, names);
        const cast = [...people, ...(middle ?? []), ...(own && own !== "other" ? [own] : [])];
        // 她在兩句中間有動作、前一句又沒寫明是她說的：下一句可能是她說的，分開
        const herTurn = Boolean(middle?.includes("user")) && !people.includes("user");
        // 後面緊接著是別人的動作：這句可能是那個人說的，也分開
        const beat = peopleIn(nextLine.split(/[，。！？；…、,.!?;]/)[0], names);
        const joins = Boolean(before) && !herTurn && (!beat || cast.every(who => samePerson(who, beat))) && !/[\n<]|STORY[A-Z]+PLACEHOLDER/.test(between)
            && before.speaker === quote.speaker && middle !== null && own !== "other"
            && cast.every(a => cast.every(b => samePerson(a, b)))
            && length + quote.text.length <= STORY_VOICE_GROUP_MAX;
        if (joins) { people = cast; length += quote.text.length; }
        else {
            const lead = ledBy(source.slice(before?.end ?? 0, quote.start), names);
            people = own && own !== "other" ? [own] : lead ? [lead] : [];
            length = quote.text.length;
        }
        groups.push(joins ? groups[i - 1] : (groups[i - 1] ?? -1) + 1);
    });
    return groups;
}

/** 送去唸的字：只留原文，畫面用的標記（粗體、強調、標籤）不唸 */
export function storySpeechText(text: string): string {
    const plain = stripStoryAccents(text.replace(/<[^<>]*>/g, "").replace(/\*+|`+/g, "")).trim();
    return splitBilingualText(plain)?.original || plain;
}

export type StoryVoiceSegment = {
    /** 這一組第一句的編號 */
    id: string;
    /** 這一組每一句，照順序 */
    pieces: string[];
    speaker?: string;
    /** 旁白寫明了這組是怎麼說的才有（見 voice-emotion） */
    emotion?: string;
};

/** 畫面上同一則裡的對白 → 照順序的每一組 */
export function readStoryVoiceSegments(root: ParentNode, groupId?: string): StoryVoiceSegment[] {
    const segments = new Map<string, StoryVoiceSegment>();
    for (const element of Array.from(root.querySelectorAll<HTMLElement>("[data-story-voice-group]"))) {
        const id = element.dataset.storyVoiceGroup, text = element.dataset.storyVoiceText;
        if (!id || !text || (groupId && id !== groupId)) continue;
        const segment = segments.get(id) ?? { id, pieces: [], ...(element.dataset.storyVoiceSpeaker ? { speaker: decodeURIComponent(element.dataset.storyVoiceSpeaker) } : {}), ...(element.dataset.storyVoiceEmotion ? { emotion: element.dataset.storyVoiceEmotion } : {}) };
        segment.pieces.push(decodeURIComponent(text));
        segments.set(id, segment);
    }
    return [...segments.values()];
}
