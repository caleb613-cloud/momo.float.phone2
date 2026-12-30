// lib/pace-mark.ts — 他自己標的節奏：請他在某一則前面加〔脫口而出〕或〔猶豫〕，本機收下來決定快慢。
// 模型的字一進來就在這裡拿掉，後面的存檔、記憶、通知、歷史都看不到；標記跟哪一則有關另外記在記憶體裡。

import type { MessagePace } from "./typing-speed";

const HEAD = "### 傳訊息的節奏";

/** 只放規則，不放例句（他會照抄） */
export function buildPaceRule(name: string, group = false): string {
    return [
        HEAD,
        "- 你的訊息會一則一則出現，每一則多快出現由你決定：沒多想就送出的，在那一則最前面加〔脫口而出〕；打了又停、斟酌過才送出的，在那一則最前面加〔猶豫〕；沒標就是普通。",
        group
            ? "- 每位成員照自己的個性、當下的心情和忙不忙標，寫在名字和冒號後面、那則訊息前面。大部分是普通；禁止每則都標。"
            : `- 照${name}的個性、當下的心情和忙不忙標。大部分是普通；禁止每則都標。`,
        "- 對方看不到標記，它只影響快慢。禁止為了標記改變要說的內容，禁止故意加刪節號，禁止寫在一則的中間、內心或狀態列裡，也不要用別的字或別的括號。",
    ].join("\n");
}

type AnyMessage = { content?: unknown };
/** 整條規則的開頭（標題＋第一句）：她自己貼的文章剛好同一個標題，不能當成是我們請他標的 */
const RULE_START = `${HEAD}\n- 你的訊息會一則一則出現，`;

/** 這次送出去的提示詞有沒有請他標 */
export function asksForPace(messages: readonly AnyMessage[]): boolean {
    return messages.some(({ content }) => typeof content === "string"
        ? content.includes(RULE_START)
        : Array.isArray(content) && content.some(item => typeof (item as { text?: unknown })?.text === "string" && (item as { text: string }).text.includes(RULE_START)));
}
/** 組好的提示詞裡單獨的那一則（送去雲端的要拿掉） */
export const isPaceRule = (message: AnyMessage): boolean => typeof message.content === "string" && message.content.startsWith(RULE_START);

const BLURT = "脫口而出|脱口而出|脫口|脱口", HESITATE = "猶豫|犹豫|遲疑|迟疑";
const WORD = `(?:${BLURT}|${HESITATE}|普通)`;
const NAME = "[^\\S\\n]*(?:[\\[［【][^\\]］】\\n]{1,32}[\\]］】][^\\S\\n]*[:：][^\\S\\n]*)?";
/** 自己的括號：不管在哪裡、收尾寫成別的括號都認。有請他標時，多寫幾個字（猶豫一下）也算 */
const own = (extra: number) => new RegExp(`[〔﹝]{1,2}\\s*(?:節奏\\s*[:：]\\s*)?${WORD}[^〔〕﹝﹞\\n]{0,${extra}}[〕﹞\\]］】）)]{1,2}`, "g");
const OWN = own(0), OWN_LOOSE = own(12);
/** 忘了收尾 */
const HALF = new RegExp(`[〔﹝]{1,2}[^\\S\\n]*${WORD}(?![^〔〕﹝﹞\\n]*[〕﹞])[^\\S\\n]*`, "g");
/** 一則最前面只剩收尾 */
const CLOSE = new RegExp(`^(${NAME})${WORD}[〕﹞]`, "gm");
/** 只寫到一半就停：〔、〔猶、〔脫口而 */
const TAIL = /[〔﹝][^\S\n]*(?:脫|脱|脫口而?|脱口而?|猶|犹|遲|迟|普)?$/;
const EMPTY = /[〔﹝]\s*[〕﹞]/g;
/** 括號寫成別種：只在有請他標、而且放在一則最前面時才認，不動使用者自己的標籤 */
const LOOSE = new RegExp(`^(${NAME})[\\[［【<＜{｛(（]{1,2}[^\\S\\n]*${WORD}[^\\S\\n]*[\\]］】>＞}｝)）]{1,2}`, "gm");
const LOOSE_CLOSE = new RegExp(`[<＜][/／]${WORD}[>＞]`, "g");
const SLOT: Record<MessagePace, string> = { blurt: "\uE0F1", hesitate: "\uE0F2", normal: "\uE0F3" };
const paceOfText = (mark: string): MessagePace => new RegExp(HESITATE).test(mark) ? "hesitate" : new RegExp(BLURT).test(mark) ? "blurt" : "normal";

type Mark = { key: string; pace: MessagePace };
const plain = (text: string) => text.replace(/[\s\uE0F1-\uE0F3]/g, "");

/** 拿掉標記，並說明每個標記屬於哪一則。loose：這次有請他標，連寫壞的括號也認。 */
export function readPaceMarks(raw: string, loose = false): { text: string; marks: Mark[] } {
    if (!raw || (!loose && !/[〔〕﹝﹞]/.test(raw))) return { text: raw, marks: [] };
    const toSlot = (mark: string) => SLOT[paceOfText(mark)];
    const afterName = (mark: string, name: string) => name + toSlot(mark.slice(name.length));
    let text = raw.replace(loose ? OWN_LOOSE : OWN, toSlot).replace(HALF, toSlot).replace(CLOSE, afterName).replace(EMPTY, "").replace(TAIL, "");
    if (loose) {
        text = text.replace(LOOSE, afterName).replace(LOOSE_CLOSE, "");
    }
    const marks: Mark[] = [];
    const lines = text.split("\n");
    const plainLines: Array<{ key: string; at: number }> = [];
    lines.forEach((line, index) => {
        const slot = line.match(/[\uE0F1-\uE0F3]/)?.[0];
        if (!slot) {
            const key = plain(line.replace(new RegExp(`^${NAME}`), "")).slice(0, 40);
            if (key) plainLines.push({ key, at: marks.length });
            return;
        }
        const pace = (Object.keys(SLOT) as MessagePace[]).find(key => SLOT[key] === slot)!;
        const own = plain(line.replace(new RegExp(`^${NAME}`), ""));
        // 標記自己一行：說的是下一則
        const target = own || plain((lines.slice(index + 1).find(next => plain(next)) ?? "").replace(new RegExp(`^${NAME}`), ""));
        if (target && pace !== "normal") marks.push({ key: target.slice(0, 40), pace });
    });
    // 一模一樣的話前面還有沒標的：也記一筆，標記才不會被前面那句先拿走
    for (const { key, at } of plainLines.reverse()) {
        const alone = lines.some((line, i) => plain(lines[i + 1] ?? "").slice(0, 40) === key && /[\uE0F1-\uE0F3]/.test(line) && !plain(line));
        if (!alone && marks.slice(at).some(mark => mark.key === key)) marks.splice(at, 0, { key, pace: "normal" });
    }
    if (/[\uE0F1-\uE0F3]/.test(text)) {
        text = text.replace(/^[^\S\n]*[\uE0F1-\uE0F3][\uE0F1-\uE0F3\s]*(?:\n|$)/gm, "").replace(/[\uE0F1-\uE0F3][^\S\n]*/g, "");
    }
    return { text, marks };
}

/** 只要乾淨的字 */
export const stripPaceMarks = (raw: string, loose = false): string => readPaceMarks(raw, loose).text;

// ── 記著哪一則是什麼節奏，出現時拿來用（關掉 App 就沒了，改看字面） ──

const KEEP = 60;
const waiting = new Map<string, Mark[]>();

/** 模型的字一進來就叫這個：回傳乾淨的字，標記先記著 */
export function takePaceMarks(raw: string, sessionId: string | undefined, loose: boolean): string {
    const { text, marks } = readPaceMarks(raw, loose);
    if (sessionId && marks.length) waiting.set(sessionId, [...(waiting.get(sessionId) ?? []), ...marks].slice(-KEEP));
    return text;
}

/** 這一則他有沒有標；拿過就清掉 */
export function paceFor(sessionId: string, part: { content?: string; mediaData?: { label?: string } | undefined }): MessagePace | undefined {
    const marks = waiting.get(sessionId);
    if (!marks) return undefined;
    const text = plain(part.content?.trim() || part.mediaData?.label || "").slice(0, 40);
    if (!text) return undefined;
    const at = marks.findIndex(({ key }) => key === text || (text.length >= 3 && (key.startsWith(text) || text.startsWith(key) || key.includes(text.slice(0, 12)))));
    if (at < 0) return undefined;
    const { pace } = marks.splice(at, 1)[0];
    return pace === "normal" ? undefined : pace;
}
