// lib/group-private-gap.ts — 群聊裡每位成員「自己和使用者的私聊」區段。純函式，不碰儲存。
// 每位成員只看得到自己和使用者的私聊（放在他自己的成員區塊裡），看不到別人的；
// 共用的上下文只有群聊與其他公開的東西。

/** 群聊每次都帶：成員之間沒有根據的往事 */
export const GROUP_SHARED_PAST_RULE = "成員之間的往事、交情和習慣，只能用群聊紀錄或設定裡寫明的：禁止替兩個成員編沒寫過的舊事，禁止因為都認識同一個人就當成彼此很熟。同一輪裡別人剛編的猜測或玩笑，禁止當成真的發生過，之後也一樣。";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** 私聊空窗期短於這個就算「剛聊過」 */
const RECENT_PRIVATE_MS = 12 * HOUR_MS;
/** 比現在晚超過這麼久的時間不能信（手機時鐘改過、匯入的資料） */
const AHEAD_MS = 60 * 1000;

/** 白話的「多久以前」：不到 1 小時、X 小時前、X 天前、X 週前、X 個月前。 */
export function describeAgo(gapMs: number): string {
    if (!Number.isFinite(gapMs) || gapMs < HOUR_MS) return "不到 1 小時前";
    if (gapMs < DAY_MS) return `${Math.max(1, Math.round(gapMs / HOUR_MS))} 小時前`;
    const days = Math.round(gapMs / DAY_MS);
    if (days <= 7) return `${days} 天前`;
    if (days < 30) return `${Math.round(days / 7)} 週前`;
    return `${Math.round(days / 30)} 個月前`;
}

const groupFactsText = (facts: readonly string[]): string => `群裡的人見面時發生過、不是每個人都知道的事，你知道這些：\n${facts.join("\n")}`;
/** 圍觀群沒有私聊區段：只帶他自己知道的那幾件事；沒有就空字串 */
export const buildMemberFactsSection = (facts: readonly string[] = []): string => facts.length ? `<only_you_know>\n${groupFactsText(facts)}\n</only_you_know>` : "";

/**
 * 一位成員自己的私聊區段：空窗期、自己最近的私聊（只當心裡的背景）、私聊狀態怎麼影響在群裡的樣子。
 * 只放進這位成員自己的區塊。
 */
export function buildMemberPrivateSection(input: {
    userName: string;
    lastAt: number | null | undefined;
    entries: string[];
    /** 下面的群聊裡有他不在場時說的話（還沒進群、離群那段） */
    missed?: boolean;
    /** 群聊線下發生過、只有部分成員知道，而他知道的事 */
    facts?: string[];
    nowMs: number;
    /** 關掉聊天時間感知時不講空窗期（不給時間資訊） */
    timeAware?: boolean;
}): string {
    const who = input.userName.trim() || "對方";
    const lines: string[] = [];
    if (input.timeAware === false || (typeof input.lastAt === "number" && input.lastAt - input.nowMs > AHEAD_MS)) {
        // 不帶空窗期（時間在未來的也不帶：說不準隔了多久）
    } else if (typeof input.lastAt === "number" && Number.isFinite(input.lastAt)) {
        const gap = Math.max(0, input.nowMs - input.lastAt);
        lines.push(`私聊空窗期：你和${who}上次私聊是 ${describeAgo(gap)}。`);
        if (gap < RECENT_PRIVATE_MS) lines.push("你們剛私聊過不久，就算群裡安靜了一陣子，也不要說「好久不見」之類的話。");
    } else {
        lines.push(`私聊空窗期：你還沒和${who}私聊過。`);
    }
    if (input.missed) lines.push("你有一段時間不在這個群裡（看群聊紀錄裡誰加入、誰離開）：你不在時說的話你沒看過，禁止提起、引用或表現得知道；有人在群裡告訴你，才算知道。");
    if (input.facts?.length) lines.push(groupFactsText(input.facts));
    const entries = input.entries.map(entry => entry.trim()).filter(Boolean);
    if (entries.length) {
        lines.push(
            `以下是你自己和${who}最近的私聊與兩人一起的紀錄，只當作你心裡的背景，不是要你在群裡回應的內容。`
            + `這些是你和${who}單獨的事，群裡其他人都看不到；群聊紀錄才是這個群公開的內容。`,
        );
        lines.push(entries.join("\n"));
    }
    lines.push(
        `群裡的${who}就是和你私聊的同一個人，你們的關係照舊延續。`
        + "私聊裡如果剛有摩擦，在群裡可能有點彆扭，彆扭到什麼程度照你的性格；"
        + "不要把私聊的事變成群裡的話題，也不要在群裡說出私聊的內容。",
    );
    return `<private_with_user>\n${lines.join("\n")}\n</private_with_user>`;
}
