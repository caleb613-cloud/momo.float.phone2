export type ExtraPromptAppId =
    | "checkphone"
    | "reading"
    | "dwelling"
    | "diary"
    | "notewall"
    | "xiaohongshu"
    | "cocreate"
    | "shopping"
    | "interview"
    | "adventure"
    | "threads"
    | "letters"
    | "dreams"
    | "strategy"
    | "black_market"
    | "mixology";

export type ExtraPromptAppDefinition = {
    id: ExtraPromptAppId;
    label: string;
};

export const EXTRA_PROMPT_APPS: ExtraPromptAppDefinition[] = [
    { id: "checkphone", label: "查手機" },
    { id: "reading", label: "閱讀" },
    { id: "dwelling", label: "棲所" },
    { id: "diary", label: "日記" },
    { id: "notewall", label: "便籤牆" },
    { id: "xiaohongshu", label: "小紅書" },
    { id: "cocreate", label: "共創" },
    { id: "shopping", label: "購物" },
    { id: "interview", label: "在場" },
    { id: "adventure", label: "冒險" },
    { id: "threads", label: "脆" },
    { id: "letters", label: "時光信" },
    { id: "dreams", label: "夢境劇場" },
    { id: "strategy", label: "攻略本" },
    { id: "black_market", label: "黑市" },
    { id: "mixology", label: "獨家特調" },
];

export const EXTRA_PROMPT_APP_LABELS = Object.fromEntries(
    EXTRA_PROMPT_APPS.map((item) => [item.id, item.label]),
) as Record<ExtraPromptAppId, string>;

export const ROLE_LABELS: Record<string, string> = { system: "系統", user: "你", assistant: "角色", tool: "工具" };

/** 組裝時記的代號換成看得懂的；認不得的英文代號一律寫「其他設定」 */
const PART_NAMES: [RegExp, string][] = [
    [/^(?:History |mixology_history$)/, "對話"], [/^(?:ShortTerm Event|recent$)/, "最近的事"], [/^(?:shortTermMemory|chatHistory|.*-(?:open|close)$)/, "最近的對話"],
    [/^(?:WB: |worldInfo)/, "世界書"], [/^characterRelations$/, "角色關係"], [/^calendarSchedule$/, "行程"], [/^dwellingContext$/, "住處"], [/^(?:char|scenario$|enhanceDefinitions$)/, "角色設定"], [/^persona/, "你的資料"], [/^dialogueExamples$/, "對話範例"],
    [/^memoryCore$/, "核心記憶"], [/^memoryLongTerm$/, "想起的記憶"], [/^(?:main|jailbreak|nsfw)$/, "預設"],
    [/^(?:TraditionalOutput|PlainTalk|ShortTalk|ChatTalk|NoCopy|HouseProse|mixology_strength)$/, "說話的規則"], [/^RestedTopics$/, "先不要提的事"],
    [/^(?:AiSelfIdentity|WorldNote|StoryMeet)$/, "現實世界"], [/^(?:groupTopics|CrossGroupAttribution)$/, "群聊近況"], [/^mixology_system$/, "這一杯的設定"], [/^blackMarketSceneDirective$/, "小劇場劇本"],
    // 剩下帶底線的都是各 App 自己那一份任務、格式說明
    [/^[a-z]+(?:_[a-z0-9]+)+$/, "這次要做的事"],
];

/** 這一段由哪些東西組成；同樣的只寫一次 */
export function partNames(marker?: string): string[] {
    const names = (marker ?? "").split(" + ").map(part => part.trim()).filter(Boolean)
        .map(part => PART_NAMES.find(([pattern]) => pattern.test(part))?.[1] ?? (/[\u3400-\u9fff]/.test(part) ? part.replace(/^[^\p{L}\p{N}【「（(]+/u, "") : "其他設定"));
    return [...new Set(names)];
}

/** 插在哪裡：從最後一則往前數 */
export function placeText(depth?: number, order?: number): string {
    if (depth === undefined) return "";
    const place = depth === 0 ? "放在最後面" : `放在倒數第 ${depth} 則前面`;
    return order !== undefined && Math.abs(order) < 100_000 ? `${place}，順序 ${order}` : place;
}
