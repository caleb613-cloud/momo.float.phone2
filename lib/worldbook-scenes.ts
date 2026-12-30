// lib/worldbook-scenes.ts
// 世界書條目的使用場合：每條可限定只在私聊、主動找你、群聊、線下、其他 App、記憶與整理裡用。
// 沒設定的條目照舊：除了「記憶與整理」以外都用（記憶整理以前不看世界書，要自己勾才會帶）。
// 只限打字是再縮小範圍：私聊、主動找你、群聊勾了它，就只在打字聊天時用，線下和通話不送；沒勾照舊。
// 只勾它、沒勾是哪種聊天的，私聊和群聊都算。線下、其他 App、記憶整理勾了照送，不受它影響。
// 只限語音：只在會唸出聲音的時候用（通話、語音條），打字、線下、其他 App、記憶整理都不送；勾了是哪種聊天就只限那幾種。
// 兩個「只限」都勾：打字和語音都用，線下、其他 App 照各自有沒有勾。
// 場合不符的條目在掃描關鍵字之前就拿掉。

import type { WorldBookEntry, WorldBookScene } from "./settings-types";

export const WORLD_BOOK_SCENES: Array<{ id: WorldBookScene; label: string }> = [
    { id: "private", label: "私聊" },
    { id: "proactive", label: "主動找你" },
    { id: "group", label: "群聊" },
    { id: "offline", label: "線下" },
    { id: "other_apps", label: "其他 App" },
    { id: "memory", label: "記憶與整理" },
    { id: "typing", label: "只限打字" },
    { id: "voice", label: "只限語音" },
];

export const DEFAULT_WORLD_BOOK_SCENES: WorldBookScene[] = ["private", "proactive", "group", "offline", "other_apps"];

const PROACTIVE_TAGS = new Set(["followup", "idle_wake", "timed_wake", "user_timed_wake", "period_care", "group_aftertalk", "said_wake", "random_visit"]);

export function sanitizeWorldBookScenes(value: unknown): WorldBookScene[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const scenes = WORLD_BOOK_SCENES.map(scene => scene.id).filter(id => value.includes(id));
    return scenes.length > 0 ? scenes : undefined;
}

export function entryScenes(entry: Pick<WorldBookEntry, "scenes">): WorldBookScene[] {
    return Array.isArray(entry.scenes) && entry.scenes.length > 0 ? entry.scenes : DEFAULT_WORLD_BOOK_SCENES;
}

const CHAT_PLACES = new Set<WorldBookScene>(["private", "proactive", "group"]);

/** 從提示詞的 App 標籤判斷這次是哪個場合（群聊線下算兩個）；打字聊天另外附上 typing，通話附上 voice，線下都沒有。 */
export function scenesForTags(tags: string[]): WorldBookScene[] {
    const has = (tag: string) => tags.includes(tag);
    const typing: WorldBookScene[] = has("voice") || has("video") ? ["voice"] : ["typing"];
    if (has("group_chat")) return has("offline") ? ["group", "offline"] : ["group", ...typing];
    if (tags[0] === "chat") {
        if (has("offline")) return ["offline"];
        if (tags.some(tag => PROACTIVE_TAGS.has(tag))) return ["proactive", ...typing];
        return ["private", ...typing];
    }
    return ["other_apps"];
}

export function entryInScenes(entry: Pick<WorldBookEntry, "scenes">, scenes: WorldBookScene[]): boolean {
    const allowed = entryScenes(entry);
    const ways = allowed.filter(scene => scene === "typing" || scene === "voice");
    const voiceOnly = ways.length === 1 && ways[0] === "voice";
    const anyChat = ways.length > 0 && !allowed.some(scene => CHAT_PLACES.has(scene));
    return scenes.some(scene => {
        if (scene === "typing" || scene === "voice") return false;
        if (!CHAT_PLACES.has(scene)) return !voiceOnly && allowed.includes(scene);
        return (anyChat || allowed.includes(scene)) && (!ways.length || ways.some(way => scenes.includes(way)));
    });
}
/** 點一個場合：「只限語音」用不到線下、其他 App、記憶整理，勾了它就一起取消；反過來勾那幾個就取消「只限語音」。畫面上亮著的都是真的有用的 */
export function toggleScene(current: readonly WorldBookScene[], id: WorldBookScene): WorldBookScene[] {
    const next = current.includes(id) ? current.filter(scene => scene !== id) : [...current, id];
    if (!next.includes("voice") || next.includes("typing")) return next;
    const silent = (scene: WorldBookScene) => scene === "offline" || scene === "other_apps" || scene === "memory";
    return silent(id) && next.includes(id) ? next.filter(scene => scene !== "voice") : next.filter(scene => !silent(scene));
}

/** 只有唸出聲音時才用、打字讀不到的條目 */
export const isVoiceOnlyEntry = (entry: Pick<WorldBookEntry, "scenes">): boolean => !!entry.scenes?.includes("voice") && !entry.scenes.includes("typing");

/** 離最新訊息多近：角色設定前 < 角色設定後 < 按深度插入（深度越小越近） */
const nearness = (entry: WorldBookEntry): number =>
    entry.position === 4 ? -(entry.depth ?? 4) : entry.position === 0 || entry.position === "before_char" ? -2e6 : -1e6;

/**
 * 同一次請求裡內文一字不差的條目只送一份，留離最新訊息最近的那條，一樣近就留前面的。
 * voiceOf：內文有 {{char}} 這類巨集時，展開成不同人的不算同一條；發話身分不同的也不算。
 */
export function dropRepeatedEntries<T>(items: readonly T[], entryOf: (item: T) => WorldBookEntry, voiceOf: (item: T) => string = () => ""): T[] {
    const keyOf = (item: T) => {
        const entry = entryOf(item), text = entry.content?.trim() ?? "";
        return text && JSON.stringify([text, entry.position === 4 ? entry.role ?? 0 : 0, text.includes("{{") ? voiceOf(item) : ""]);
    };
    const best = new Map<string, T>();
    for (const item of items) {
        const key = keyOf(item), kept = key ? best.get(key) : undefined;
        if (key && (kept === undefined || nearness(entryOf(item)) > nearness(entryOf(kept)))) best.set(key, item);
    }
    return items.filter(item => { const key = keyOf(item); return !key || best.get(key) === item; });
}

// 其他 App 的觸發文字是「角色最近 10 筆紀錄」接起來的；記下每筆，條目有掃描深度時才能只看最近幾筆。
const activationItems = new Map<string, string[]>();
export function rememberActivationItems(context: string, items: string[]): void {
    if (!context) return;
    activationItems.delete(context);
    activationItems.set(context, items);
    while (activationItems.size > 8) activationItems.delete(activationItems.keys().next().value as string);
}
export function activationItemsFor(context: string): string[] | undefined {
    return activationItems.get(context);
}
