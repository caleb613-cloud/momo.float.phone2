// lib/memory-quiet-turn.ts — 她這一輪只回了「嗯」「晚安」這種短句時，要不要帶舊記憶。
// 真的沒有線索：少帶幾條，免得他硬扯別的事。短句是在回他的問題、約定，或她前面在難過：拿前一兩句一起找，照一般條數。
// 只看字，不打 API。拿不準就當作有線索。

type Line = { role: string; content: string; mediaType?: string; isRetracted?: boolean };

/** 沒有線索時最多帶幾條 */
export const QUIET_RECALL_LIMIT = 3;

/** 只有應聲、招呼、收尾，沒有講到任何事 */
const FILLER = new RegExp(`^(?:${[
    "嗯", "恩", "喔", "哦", "噢", "唔", "好(?:喔|哦|的|啊|呀|啦|吧|呦|唷|耶|噠|滴|吶|der)*", "ok(?:ay)?", "哈", "呵", "嘿", "嘻", "嗨", "哈囉", "欸", "誒", "哼",
    "對(?:啊|呀|喔|哦|欸|耶)*", "是(?:啊|喔|呀|哦)", "晚安", "早安", "午安", "早", "安安", "掰", "拜", "了解", "收到", "知道了", "謝謝(?:你|妳|您)?", "笑死",
    "(?:我)?(?:先)?(?:去)?睡(?:了|覺了)", "那", "啦", "啊", "呀", "耶", "囉", "嘍", "w", "lol", "xd+",
].join("|")})+$`, "iu");

const QUESTION = /[?？嗎呢]|(.)[不沒]\1|什麼|怎麼|怎樣|如何|幾點|幾天|哪|誰|多少|為什麼|還是|好不好|可以嗎|有沒有/u;
const PLAN = /約|見面|見到|碰面|一起|陪|接[你妳]|等[你妳我]|答應|記得|提醒|明天|明早|明晚|後天|今晚|下次|改天|週|周[一二三四五六日末]|禮拜|星期|月|號|\d|[一二三四五六七八九十]點|說好|到時|幫[你妳我]|還記得|之前|以前|上次|那天|那次/u;
/** 難過、不舒服、吵架、危險：短句多半是在回這件事 */
export const HEAVY = /難過|傷心|哭|累|壓力|煩|焦慮|緊張|怕|痛|不舒服|生病|發燒|住院|醫院|失眠|睡不著|分手|吵架|生氣|討厭|受不了|撐不|崩潰|死|不想活|自殺|消失|自殘|割|委屈|孤單|寂寞|失望|搞砸|完蛋|過世|去世|離開|別問|對不起|抱歉|算了|隨便|沒關係|沒事|沒用|沒意義|擔心|受傷|失敗|後悔|丟臉|冷戰|難受|鬱/u;
/** 道別的客套話，不算約定 */
const GOODBYE = /(?:明天|明早|待會|晚點|等等|改天)?(?:見|再聊|再說)(?=$|[\s，,。.！!~～])|晚安|好夢|早點睡/gu;

const isWords = (line: Line) => !line.isRetracted && (!line.mediaType || line.mediaType === "quote") && Boolean(line.content?.trim()) && !/^data:/.test(line.content.trim());
const plain = (text: string) => text.replace(/笑死/g, "").replace(/\[(內心|狀態列)\][\s\S]*?\[\/\1\]/g, "").replace(/<[^>]+>/g, " ").trim();
const letters = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");

/**
 * normal：照原本的找。quiet：沒有線索，少帶。
 * answering：短句是在回前面那件事，lines 是要一起拿去找的前一兩句。
 */
export type QuietTurn = { kind: "normal" } | { kind: "quiet" } | { kind: "answering"; lines: string[] };

export function readQuietTurn(history: readonly Line[]): QuietTurn {
    const normal: QuietTurn = { kind: "normal" };
    const talk = history.filter(line => !line.isRetracted && (line.role === "user" || line.role === "assistant"));
    let at = talk.length;
    while (at > 0 && talk[at - 1].role === "user") at--;
    const burst = talk.slice(at);
    // 最後說話的不是她、有圖片語音貼圖、有引用、或哪一則不只是應聲：照原本的
    if (!burst.length || burst.some(line => !isWords(line) || line.mediaType === "quote" || /[?？]/.test(line.content) || !FILLER.test(letters(line.content)))) return normal;
    let from = at;
    while (from > 0 && talk[from - 1].role === "assistant") from--;
    const his = talk.slice(from, at);
    const before = talk.slice(Math.max(0, from - 8), from);
    // 他剛傳了圖片、語音、卡片：看不出短句在回什麼，照原本的
    if (his.some(line => !isWords(line))) return normal;
    const hisLines = his.map(line => plain(line.content)).filter(Boolean);
    const hers = before.filter(line => line.role === "user" && isWords(line)).map(line => plain(line.content));
    const said = hisLines.join("\n").replace(GOODBYE, " ");
    const lately = hers.slice(-2).join("\n").replace(GOODBYE, " ");
    const heavy = HEAVY.test(hers.slice(-4).join("\n")) || HEAVY.test(said);
    if (!heavy && !QUESTION.test(said) && !PLAN.test(said) && !QUESTION.test(lately) && !PLAN.test(lately)) return { kind: "quiet" };
    // 她前面那句只是應聲的不用帶；難過的要帶到她說的那句
    const worth = (list: string[]) => list.filter(text => !FILLER.test(letters(text)));
    const upset = heavy ? worth(hers).filter(text => HEAVY.test(text)).slice(-1) : [];
    const lines = [...new Set([...upset, ...worth(hers).slice(-1), ...worth(hisLines).slice(-2)])];
    return lines.length ? { kind: "answering", lines } : normal;
}

/** 拿去找記憶的對話：短句換成它在回的那幾句 */
export function withAnsweredLines<T extends Line>(history: readonly T[], lines: readonly string[]): T[] {
    const burst = new Set(currentUserBurstLines(history));
    const kept = history.filter(line => !burst.has(line));
    const last = [...burst].at(-1);
    return last ? [...kept, { ...last, content: lines.join("\n") }] : [...history];
}

function currentUserBurstLines<T extends Line>(history: readonly T[]): T[] {
    const talk = history.filter(line => line.role === "user" || line.role === "assistant");
    let at = talk.length;
    while (at > 0 && talk[at - 1].role === "user") at--;
    return talk.slice(at);
}
