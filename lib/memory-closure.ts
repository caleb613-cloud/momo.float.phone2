// lib/memory-closure.ts — 後續結案：舊的那條在等某件事，新的這條寫明已經做完，就換掉舊的，不讓兩條並存。
// 只看字、不打 API。看不準就不動；過敏、不要提的、別件還沒到的約定一定留著。
import { safetyItems } from "./core-safety";
import { futureDaysIn } from "./date-anchors";
import { isBox } from "./memory-boxes";
import { currentContent } from "./memory-how-known";
import { isUserMemory } from "./memory-patch";
import { canon, sharesMatter } from "./memory-stance";
import { daysSince } from "./memory-gate";
import { hopeStateOf, isPinned } from "./memory-rooms";
import type { MemoryEntry } from "./memory-types";

const AHEAD = /要(?!求|不是|好)|想|等|打算|準備|期待|盼|約|說好|答應|決定|預定|預計|計畫|下次|下[週周個]|改天|之後|到時|明天|後天|週末|周末|還沒|欠/;
const DONE = /了|過|完/;
/** 模型沒指明是哪一條時，要寫明真的做了那件事：「聊了」「訂了位」不算 */
const DID = /(?:吃|喝|去|看|做|辦|見|玩|逛|送|收|考|請|還|慶祝|拍|參加|煮|搬|拿|領|爬|泡|唱|聽|走|跑|練|寫|交|賠|買)[^，。；]{0,8}?(?:了|過|完)|完成|結束了|兌現|實現/;
/** 有「了」「過」，講的還不是做完：還在約、還在想，或根本沒做成 */
const NOT_DONE = /約|說好|答應|決定|打算|準備|期待|想|要(?!求)|還沒|沒有?|不|如果|會|等|下次|改天|改到|延|取消|再過|聊|討論|提[到過起]|[說講問]|[訂選排邀]|票|確認|(?:快|差點).{0,4}了/;
const MEAL = /大餐|一頓|這頓|那頓|宰|請客|請吃|請[^，。]{0,6}吃|吃飯|聚餐|晚餐|午餐|早午餐|宵夜|餐廳/;
const KEEP = /(?:不要|別|不准|不想|不願意|禁止|不喜歡)[^，。；！？\n]{0,8}(?:提|聊|講|說|問)|過敏|不能[吃喝碰]|不[吃喝]|忌口|禁食/;

/** 一直都算數的約定，做過一次不算結案 */
const STANDING = /每[天日週周月年次晚早個逢]|以後都|從此|永遠|一直|固定|再也|隨時|生日|紀念日/;
const NOT_NEGATION = /不客氣|不錯|忍不住|差不多|不小心|不好意思/g;
/** 太常見的事，光這幾個字一樣不算同一次 */
const GENERIC = /吃飯|早餐|午餐|晚餐|宵夜|聚餐|大餐|一頓|請客|電影|出門|見面|散步|禮物|照片|電話|聊天|睡覺/g;
const RELATIVE = /媽媽?|爸爸?|哥哥|弟弟|姊姊|姐姐|妹妹|奶奶|爺爺|朋友|同事|同學|家人|室友/g;
const DUE_LOOKBACK_DAYS = 45, UNDATED_DAYS = 14;

const pieces = (text: string) => text.split(/(?<=[，,。；;：:！!？?\n])/).filter(part => part.trim());
const plain = (text: string, names: readonly string[]) => [...names].filter(name => name.length > 1).sort((a, b) => b.length - a.length).reduce((out, name) => out.split(name).join("，"), canon(text));
const kept = (piece: string, names: readonly string[]) => KEEP.test(piece) || STANDING.test(piece) || safetyItems(piece, names).length > 0;

/** 這條還在等某件事發生 */
export const isWaiting = (entry: MemoryEntry, now: number): boolean => entry.type === "long_term" && !entry.metadata?.closedBy
    && (entry.category === "promise" || entry.metadata?.room === "hopes" || isPinned(entry, now) || Boolean(entry.metadata?.pinnedUntil) || AHEAD.test(entry.content))
    && !["fulfilled", "disappointed"].includes(hopeStateOf(entry));

export type Closing = {
    /** 新的這條和它是哪一天的事 */
    text: string; day: string;
    /** 人名不算在講同一件事 */
    names: readonly string[];
    /** 模型指明就是這條（correct、same_event、repeat_of）；沒指明的要對得更緊 */
    marked: boolean;
};

/** 換成做完之後的整條（text）和舊的裡沒結案、要留著的那幾句（rest）；不是同一件事、還沒做完、約的日子還沒到，回 null。oldDay：舊的是哪天記的，用來算「週六」是哪一天 */
export function closing(old: string, oldDay: string, { text, day, names, marked }: Closing): { text: string; rest: string } | null {
    // 「阿澈請吃大餐，吃完了」：做完的那小句沒寫是什麼事，連前面那句一起看
    const parts = pieces(text), still = (part: string) => NOT_DONE.test(part.replace(NOT_NEGATION, ""));
    const done = parts.flatMap((part, i) => !DONE.test(part) || still(part) || (!marked && !DID.test(part)) ? [] : i > 0 && part.length <= 6 && !still(parts[i - 1]) ? [parts[i - 1], part] : [part]);
    if (!done.length || day < oldDay) return null;
    const bare = (part: string) => marked ? plain(part, names) : plain(part, names).replace(GENERIC, "，");
    const news = done.map(bare), meal = done.some(part => MEAL.test(part));
    /** 這一小句寫的日子還有沒到的 */
    const later = (piece: string) => futureDaysIn(piece, oldDay).some(item => item.day > day);
    const olds = pieces(old), open = olds.map(piece => AHEAD.test(piece) && !kept(piece, names) && !later(piece));
    const sure = olds.map((piece, i) => open[i] && news.some(part => sharesMatter(bare(piece), part)));
    const same = olds.map((piece, i) => sure[i] || (open[i] && meal && MEAL.test(piece) && (marked || sure.some(Boolean))));
    if (!same.some(Boolean)) return null;
    if (!marked) {
        // 「跟媽媽去看展了」結不了「約好跟她去看展」：舊的寫到的人，新的也要有；新的多出來的親友也不行
        const who = names.filter(name => name.length > 1 && old.includes(name)), all = /我們|一起|大家/.test(text);
        if (!all && who.some(name => !text.includes(name))) return null;
        if ((text.match(RELATIVE) ?? []).some(word => !old.includes(word))) return null;
    }
    const rest = olds.filter((piece, i) => !same[i] && !text.includes(piece.replace(/[，,。；;：:！!？?\s]+$/, ""))).join("").replace(/[，,。；;：:\s]+$/, "");
    return { text: rest ? `${text.replace(/[。\s]+$/, "")}。${rest}` : text, rest };
}

/** 等的那天已經到了（或沒寫哪天、是最近記的）：整理時一定要拿出來對，不然事情做完了舊的還留著 */
export function isDue(entry: MemoryEntry, oldDay: string, today: string): boolean {
    const age = daysSince(oldDay, today), days = futureDaysIn(entry.content, oldDay).map(item => item.day).sort();
    if (age < 0 || age > DUE_LOOKBACK_DAYS) return false;
    return days.length ? days[0] <= today : age <= UNDATED_DAYS;
}

/** 寫明的日子全都過了。一直都算數的、過敏、不要提的不算過期 */
export function daysPassed(text: string, writtenOn: string | undefined, today: string): boolean {
    const days = writtenOn && !kept(text, []) && !/不要|別再|不准|禁止|不可以/.test(text) ? futureDaysIn(text, writtenOn) : [];
    return days.length > 0 && days.every(item => item.day < today);
}

/** 結案後：不再是盼著的、便利貼拿下來、日期改成真的發生那天 */
export function closedMeta(entry: MemoryEntry, now: string, when: { eventAt?: string; timeSpan?: string }): Pick<MemoryEntry, "category" | "metadata"> {
    const hoping = entry.metadata?.room === "hopes";
    return {
        ...(entry.category === "promise" ? { category: "experience" as const } : { category: entry.category }),
        metadata: {
            ...entry.metadata, ...(when.eventAt ? { eventAt: when.eventAt } : {}), ...(when.timeSpan ? { timeSpan: when.timeSpan } : {}),
            ...(hoping ? { room: "bond", roomFrom: "hopes", roomMovedAt: now, hopeState: "fulfilled", fulfilledAt: now } : {}),
            ...(entry.metadata?.pinnedUntil ? { pinDone: now } : {}),
        },
    };
}

/** 新記下的這條做完了哪幾條舊的在等的事：只認整條都結束、看得準的。字不改、不刪，標上是被哪條結案的 */
export function endedBy(fresh: { id: string; text: string; day: string }, olds: readonly MemoryEntry[], names: readonly string[], dayOf: (entry: MemoryEntry) => string, now: string): Array<{ id: string; change: (current: MemoryEntry) => MemoryEntry }> {
    return olds.filter(entry => entry.id !== fresh.id && !isUserMemory(entry) && !entry.metadata?.fiction && !isBox(entry) && isWaiting(entry, Date.parse(now))
        && closing(currentContent(entry), dayOf(entry), { ...fresh, names, marked: false })?.rest === "").map(entry => ({
        id: entry.id,
        change: current => current.content !== entry.content || isUserMemory(current) ? current : (() => {
            const ended = closedMeta(current, now, {});
            return { ...current, ...ended, metadata: { ...ended.metadata, closedBy: fresh.id, contentEditedAt: now } };
        })(),
    }));
}

/** 整條都被別條結案了：字照留在記憶庫，送出時不再帶（她後來改過的照送） */
export const isClosed = (entry: MemoryEntry): boolean => Boolean(entry.metadata?.closedBy) && !isUserMemory(entry);
