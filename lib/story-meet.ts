// lib/story-meet.ts — 故事類 App（劇情、漫卷、共創、冒險、黑市小劇場）和內建桌遊（真心話大冒險、鬥地主）：不論角色選哪種世界觀，故事裡兩人預設就是見得到面。
// 只壓過角色卡、世界書、記憶裡「能不能見面」那一點，其他設定照送；規則放在原本那次請求裡，不多打一次。
// 劇情多一條：她自己在劇情裡寫了分隔兩地、隔著手機或兩個世界的，照她寫的。攻略本有自己的一條（lib/strategy-book.ts）。
// 其他 App（私聊、群聊、線下、查手機、脆、時光信、邀約、日曆、夢境）不使用這裡。

export type StoryMeetKind = "story" | "vn" | "cocreate" | "adventure" | "theater" | "table";

/** 組裝器沒拿到使用者名字時的佔位，不能直接放進句子裡 */
const PLACEHOLDER_NAMES = new Set(["", "你", "user", "使用者"]);

const PLACE_LINE: Record<StoryMeetKind, (who: string) => string> = {
    story: who => `這個劇情裡，你和${who}就在同一個世界、同一個地方，見得到面，可以面對面說話、碰觸、一起行動；有其他在場角色時也一樣。分頭行動時照各自的位置寫，會合就見得到。`,
    vn: who => `故事裡你和${who}就在同一個世界、同一個地方，見得到面，可以面對面說話、碰觸、一起行動。`,
    cocreate: who => `你和${who}就在同一個地方一起創作，可以面對面討論；作品裡寫到你們兩人時，也是在同一個世界、同一個地方，見得到面。`,
    adventure: who => `不管在遊戲裡還是遊戲外，你和${who}都在同一個世界、同一個地方，見得到面，可以面對面說話、碰觸、一起行動。分頭行動時照各自的位置寫，會合就見得到。`,
    theater: who => `這場小劇場裡，你和${who}就在同一個世界、同一個現場，見得到面，可以面對面說話、碰觸、一起行動。劇情指令另外寫了場景的，照劇情指令。`,
    table: who => `你和${who}、其他玩家就坐在同一張桌子旁一起玩，見得到面，可以面對面說話，看得到彼此的表情和動作。`,
};

export function buildStoryMeetBlock(kind: StoryMeetKind, userName: string | null | undefined): string {
    const name = (userName ?? "").trim();
    const who = PLACEHOLDER_NAMES.has(name.toLowerCase()) ? "對方" : name;
    return [
        `### ${kind === "table" ? "桌上" : "故事裡"}的見面（這一點最優先）`,
        `- ${PLACE_LINE[kind](who)}`,
        ...(kind === "story" ? [`- 例外：${who}在劇情設定或自己寫的內容裡，寫了兩人分隔兩地、隔著手機或在兩個世界，就照${who}寫的，下面兩條這時不適用。`] : []),
        "- 禁止把兩人的互動寫成隔著手機、螢幕或訊息，也禁止寫成跨世界、碰不到或見不到面。",
        "- 直接當成本來就在一起，禁止解釋或暗示為什麼能見面，也禁止特別感嘆終於見到了。",
        "- 角色卡、世界書、記憶或前文若寫到不能見面、只能用手機聯絡，只有那一點在這裡不適用；其他設定（世界觀背景、身分、個性、經歷、關係）照舊。",
    ].join("\n");
}

/** 小動作：漫卷、共創、冒險、黑市小劇場、劇情共用；線上聊天不用 */
export const STORY_HABIT_LINE =
    "角色的小動作（包含角色卡寫的習慣動作）：情緒對得上才寫；前文剛出現過的禁止又寫，換個說法寫同一個動作也禁止。";
/** 給使用者選的選項：攻略本、漫卷共用 */
export const OPTION_TIMELINE = "選項裡的話和動作必須符合當下已經發生的事，禁止把還沒打開、還沒吃喝、還沒看到的東西寫成已經知道。";
/** 漫卷另外管選項 */
const VN_OPTION_HABIT = `選項寫使用者可以做的決定，禁止拿角色的小動作當選項。${OPTION_TIMELINE}`;

export function buildStoryHabitBlock(kind: StoryMeetKind): string {
    // 桌遊不用；劇情自己已經帶了小動作那條（lib/story-engine.ts）
    if (kind === "table" || kind === "story") return "";
    return `### 小動作\n- ${STORY_HABIT_LINE}${kind === "vn" ? `\n- ${VN_OPTION_HABIT}` : ""}`;
}

/** 冒險的主持人（開場、裁定、結局）：看不到角色卡和世界書，但會接著隊員說過的話往下寫 */
export const ADVENTURE_DM_MEET_LINE =
    "隊伍成員都在同一個世界，見得到面、可以面對面互動；禁止寫成隔著手機、跨世界或見不到面，也禁止解釋為什麼能見面。分頭行動時照各自的位置寫，會合就見得到。";
