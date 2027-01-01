// lib/prompt-tags.ts — 預設條目在哪裡會送：組裝和設定畫面都用這一個判斷。
import type { Prompt } from "./settings-types";

/** 劇情送出去時帶的標籤 */
export const STORY_TAGS = ["story"];

/** 新的 tags 優先；沒有就換算舊的 featureTag、followUpOnly。沒標籤＝每個地方都送 */
export function getPromptTags(p: Prompt): string[] | null {
    if (p.tags && p.tags.length > 0) return p.tags;
    const legacy: string[] = [];
    if (p.featureTag) legacy.push(p.featureTag);
    if (p.followUpOnly) legacy.push("followup");
    return legacy.length > 0 ? legacy : null;
}

/** 條目的每個標籤都要在這次的標籤裡才送 */
export const promptFitsTags = (p: Prompt, activeTags: readonly string[]): boolean => getPromptTags(p)?.every(tag => activeTags.includes(tag)) ?? true;
