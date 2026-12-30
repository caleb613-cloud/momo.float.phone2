// lib/hidden-blocks.ts
// [內心]…[/內心]、[狀態列]…[/狀態列] 不給人看的區塊：全站共用的收法。不碰瀏覽器，雲函式與測試都能用。
//
// 模型常漏寫收尾、寫錯收尾，或用全形括號、簡體、冒號寫法。收法：
//   1. 有收尾：照收尾收，中間幾段都算。
//   2. 收尾寫錯（[/内心想法]、[/]、[/狀態列]、拿開頭標記當收尾…）：認得出來就當收尾。
//   3. 沒有收尾：內心只收到這一行結束，或下一個標記、下一位發言者為止。提示詞裡內心就是一行、
//      正文從下一行開始；分不出來時寧可少收一行想法，也不吃掉真正說出口的話。
//      狀態列多收後面緊接著的「欄位：內容」行。
//   4. 生成途中還沒等到收尾：從開頭標記起全部先不顯示，等寫完再照 1～3 收。

import { hideCallMarks, takeCallOpening } from "./call-marker";
import { stripLetterFromReply } from "./letter-tag";

export type HiddenBlockKind = "inner" | "status";

export type HiddenBlockResult = {
    cleaned: string;
    content: string;
    /** 至少有一塊沒等到收尾 */
    unclosed: boolean;
};

const L = "[\\[［【<＜]";
const R = "[\\]］】>＞]";
const NAMES: Record<HiddenBlockKind, string> = {
    inner: "[內内]心(?:想法|獨白|独白|活動|活动|話|话|戲|戏|os)?",
    status: "(?:狀態列|狀態欄|状态列|状态栏)",
};
const other = (kind: HiddenBlockKind): HiddenBlockKind => (kind === "inner" ? "status" : "inner");

/** 開頭標記：[內心]、[內心]：、[內心：…（冒號寫法，內容在括號裡） */
const openRe = (kind: HiddenBlockKind) => new RegExp(`${L}\\s*${NAMES[kind]}\\s*(?:${R}(?:[ \\t]*[：:])?|([：:]))`, "gi");
/** 收尾標記：[/內心]、[／内心]、[內心/]、[內心結束]、</內心>、少了右括號的 [/內心 */
const closeSource = (kind: HiddenBlockKind) =>
    `${L}\\s*[/／\\\\]\\s*${NAMES[kind]}\\s*(?:${R}|(?=\\s|$))|${L}\\s*${NAMES[kind]}\\s*(?:[/／\\\\]|結束|结束|完)\\s*${R}`;
const closeRe = (kind: HiddenBlockKind) => new RegExp(closeSource(kind), "gi");
/** 名字寫壞但看得出是收尾：[/]、[/心]、[/內] */
const VAGUE_CLOSE_RE = new RegExp(`${L}\\s*[/／\\\\]\\s*(?:內心?|内心?|心|狀態?|状态?)?\\s*${R}`, "g");

const ANY_OPEN_RE = new RegExp(`${L}\\s*(?:${NAMES.inner}|${NAMES.status})\\s*(?:${R}|[：:])`, "i");
const ANY_TAG_RE = new RegExp(`${L}\\s*[/／\\\\]?\\s*(?:${NAMES.inner}|${NAMES.status})`, "i");
/** 群聊換人說話：行首的 [名字]: */
const ROLE_LINE_RE = /\n[ \t]*[\[［【][^\]］】\n]{1,32}[\]］】][ \t]*[：:]/;
/** 富媒體與動作標記：一定是說出口、做出來的，不屬於內心 */
const RICH_MARK_RE = /[\[［](?:[^\]］\n：:]{1,14}[：:]|[^\]］\n]{0,40}(?:拍了拍|發起了|发起了|領取|领取|接受|拒收|拒絕|拒绝|退回|見面))/;
const FIELD_LINE_RE = /^\s*(?:[-•·*|<]|\x00|[^\s：:=，。！？]{1,12}\s*[：:=|｜]\s*\S)/;

type Span = { start: number; end: number };

function find(text: string, re: RegExp, from: number): (Span & { colon: boolean }) | null {
    re.lastIndex = from;
    const m = re.exec(text);
    return m ? { start: m.index, end: m.index + m[0].length, colon: !!m[1] } : null;
}

function lineIsOnly(text: string, span: Span): boolean {
    const from = text.lastIndexOf("\n", span.start - 1) + 1;
    const to = text.indexOf("\n", span.end);
    return !text.slice(from, span.start).trim() && !text.slice(span.end, to < 0 ? text.length : to).trim();
}

/** 找這一塊的收尾；找不到回 null */
function findClose(text: string, kind: HiddenBlockKind, open: Span, nextOpen: Span | null): Span | null {
    const limit = nextOpen?.start ?? text.length;
    const own = find(text, closeRe(kind), open.end);
    if (own && own.start < limit) return own;
    const rival = find(text, openRe(other(kind)), open.end)?.start ?? text.length;
    const role = ROLE_LINE_RE.exec(text.slice(open.end));
    const wall = Math.min(limit, rival, role ? open.end + role.index : text.length);
    const wrong = [find(text, closeRe(other(kind)), open.end), find(text, VAGUE_CLOSE_RE, open.end)]
        .filter((item): item is NonNullable<typeof item> => !!item && item.start < wall)
        .sort((a, b) => a.start - b.start);
    return wrong[0] ?? null;
}

/** 沒有收尾時，內容到哪裡為止 */
function unclosedEnd(text: string, kind: HiddenBlockKind, from: number): number {
    const rest = text.slice(from);
    let limit = rest.length;
    const wall = (re: RegExp) => { const m = re.exec(rest); if (m && m.index < limit) limit = m.index; };
    wall(ANY_OPEN_RE);
    wall(ROLE_LINE_RE);

    const lead = /^\s*/.exec(rest)![0].length;
    if (lead >= limit) return from + limit;
    let end = rest.indexOf("\n", lead);
    if (end < 0 || end > limit) end = limit;

    if (kind === "inner") {
        const line = rest.slice(lead, end);
        const rich = RICH_MARK_RE.exec(line);
        if (rich) end = lead + rich.index;
        // 包在別的標記裡（[語音條:[內心]…]）：不吃掉外層的右括號
        let depth = 0;
        for (let i = lead; i < end; i += 1) {
            if (/[\[［]/.test(rest[i])) depth += 1;
            else if (/[\]］]/.test(rest[i]) && --depth < 0) { end = i; break; }
        }
        return from + end;
    }

    if (/^\s*</.test(rest)) { // 直接寫 HTML：收到最後一個標籤
        const last = rest.slice(0, limit).lastIndexOf(">");
        return from + (last < 0 ? end : last + 1);
    }
    while (end < limit) {
        let next = rest.indexOf("\n", end + 1);
        if (next < 0 || next > limit) next = limit;
        if (!FIELD_LINE_RE.test(rest.slice(end + 1, next))) break;
        end = next;
    }
    return from + end;
}

/** 抽出一種區塊。streaming：文字還在長，沒收尾的部分整段先藏著。 */
export function extractHiddenBlock(text: string, kind: HiddenBlockKind, streaming = false): HiddenBlockResult {
    if (!text || !ANY_TAG_RE.test(text)) return { cleaned: text, content: "", unclosed: false };
    const blocks: string[] = [];
    let out = "";
    let pos = 0;
    let unclosed = false;
    let seen = false;
    const add = (block: string) => { seen = true; if (block.trim()) blocks.push(block.trim()); };

    for (;;) {
        const open = find(text, openRe(kind), pos);
        const stray = find(text, closeRe(kind), pos);
        if (stray && (!open || stray.start < open.start)) {
            // 只有收尾、沒有開頭：這一行就是漏了開頭標記的內心；拿掉後沒話可說就當它是台詞
            out += text.slice(pos, stray.start);
            const line = /[^\n]*\n?[ \t]*$/.exec(out)?.[0] ?? "";
            const before = out.slice(0, out.length - line.length);
            if (kind === "inner" && !seen && line.trim() && (before.trim() || text.slice(stray.end).trim())) {
                out = before;
                add(line);
            }
            seen = true;
            pos = stray.end;
            continue;
        }
        if (!open) break;
        out += text.slice(pos, open.start);

        if (open.colon) { // [內心：…]
            const line = /^[^\]］】\n]*/.exec(text.slice(open.end))![0];
            const at = open.end + line.length;
            const right = /[\]］】]/.test(text[at] ?? "");
            const nested = /[\[［【]/.exec(line);
            const close = nested ? findClose(text, kind, open, null) : null;
            if (close && close.start <= at) { add(text.slice(open.end, close.start)); pos = close.end; continue; }
            if (right) {
                add(line);
                const tail = find(text, closeRe(kind), at + 1);
                pos = tail && !text.slice(at + 1, tail.start).trim() ? tail.end : at + 1;
                continue;
            }
        }

        const nextOpen = find(text, openRe(kind), open.end);
        const close = findClose(text, kind, open, nextOpen);
        if (close) { add(text.slice(open.end, close.start)); pos = close.end; continue; }

        unclosed = true;
        if (streaming) { pos = text.length; break; }

        // 拿開頭標記當收尾：[內心]想法[內心]
        if (nextOpen && !nextOpen.colon && !findClose(text, kind, nextOpen, find(text, openRe(kind), nextOpen.end))) {
            const between = text.slice(open.end, nextOpen.start);
            if (between.trim() && (!between.includes("\n") || (lineIsOnly(text, open) && lineIsOnly(text, nextOpen)))) {
                add(between);
                pos = nextOpen.end;
                continue;
            }
        }

        let end = unclosedEnd(text, kind, open.end);
        if (kind === "status" && !out.trim() && !text.slice(end).trim() && !FIELD_LINE_RE.test(text.slice(open.end, end))) {
            end = open.end; // 整則只有一句話、又不是欄位：標記寫錯，話要留著
        }
        if (kind === "inner" && !out.trim() && !text.slice(end).trim()) {
            // 整則只有這一行，行尾是引號包起來的話：引號裡才是說出口的
            const spoken = /^([\s\S]*[。！？!?…～~])\s*(「[^「」]+」|“[^“”]+”)\s*$/.exec(text.slice(open.end, end));
            if (spoken) end = open.end + spoken[1].length;
        }
        add(text.slice(open.end, end));
        pos = end;
    }
    out += text.slice(pos);
    return { cleaned: out.trim(), content: blocks.join("\n\n"), unclosed };
}

/** 兩種一起抽（狀態列先、內心後），夾著的信也拿掉，並清掉剩下的空行 */
export function extractHiddenBlocks(text: string, streaming = false): { cleaned: string; statusPanel: string; innerMonologue: string; unclosed: boolean } {
    const status = extractHiddenBlock(takeCallOpening(stripLetterFromReply(text, streaming)).cleaned, "status", streaming);
    const inner = extractHiddenBlock(status.cleaned, "inner", streaming);
    return { cleaned: inner.cleaned, statusPanel: status.content, innerMonologue: inner.content, unclosed: status.unclosed || inner.unclosed };
}

/** 只去掉內心的標籤，裡面的字留著（記憶庫那種一筆一筆的紀錄用）。只用在顯示，不改存檔。 */
export function stripInnerTags(text: string): string {
    if (!text || !ANY_TAG_RE.test(text)) return text;
    const colon = new RegExp(`${L}\\s*${NAMES.inner}\\s*[：:]\\s*([^\\[［【\\]］】\\n]*)[\\]］】]`, "gi");
    const marked = text
        .replace(colon, "$1\x01")
        .replace(closeRe("inner"), "\x01")
        .replace(openRe("inner"), "\x02");
    if (!/[\x01\x02]/.test(marked)) return text;
    return (marked.includes("\x02") && !marked.includes("\x01") ? marked.replace(VAGUE_CLOSE_RE, "\x01") : marked)
        .replace(/^[ \t]*[\x01\x02][ \t\x01\x02]*(?:\n|$)/gm, "") // 標籤自己一行：整行拿掉
        .replace(/\x02[ \t]*/g, "")
        .replace(/\x01+(?=[ \t]*[^\s\x01])/g, "\n") // 想法後面直接接正文：換行，才不會黏成一句
        .replace(/\x01/g, "")
        .trim();
}

/** 生成途中的預覽：藏住沒收尾的區塊，連只到一半的標記（[內、[/內心）也不露出來 */
export function stripHiddenBlocksForStream(text: string): string {
    return hideCallMarks(extractHiddenBlocks(text, true).cleaned)
        .replace(/[\[［【<＜]\s*[/／\\]?\s*(?:[內内狀状寄信][^\]］】>＞\n]{0,8})?$/, "");
}

/** 這個名字是不是內心／狀態列（群聊的 [名字]: 不能把它當成角色） */
export function isHiddenBlockName(name: string): boolean {
    return new RegExp(`^\\s*[/／\\\\]?\\s*(?:${NAMES.inner}|${NAMES.status})\\s*$`, "i").test(name);
}

/** 通話裡只收到心裡的想法、沒有台詞時的字幕（不自動重試） */
export const CALL_NO_SPEECH_NOTICE = "這次沒有說出口的話，可以再說一次。";

type HiddenCarrier = { role: string; content: string; mediaType?: string; innerMonologue?: string; statusPanel?: string };
const cleanedMessages = new WeakMap<object, unknown>();

/** 舊訊息：正文裡還留著內心／狀態列的，顯示時收起來。只回傳新物件，不改存檔。 */
export function withHiddenBlocksFolded<T extends HiddenCarrier>(msg: T): T {
    if (msg.role !== "assistant" || msg.mediaType || !msg.content || !ANY_TAG_RE.test(msg.content)) return msg;
    const cached = cleanedMessages.get(msg);
    if (cached) return cached as T;
    const { cleaned, statusPanel, innerMonologue } = extractHiddenBlocks(msg.content);
    const next = cleaned === msg.content.trim() ? msg : {
        ...msg,
        content: cleaned,
        innerMonologue: msg.innerMonologue || innerMonologue || undefined,
        statusPanel: msg.statusPanel || statusPanel || undefined,
    };
    cleanedMessages.set(msg, next);
    return next;
}
