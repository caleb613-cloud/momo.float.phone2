// lib/settings-delete-notice.ts — 刪設定前先說清楚：這一筆正在用嗎？刪掉後會改用哪一個？
// 說的話要跟實際的後備規則一致：API 換成下一組填齊的、預設回到內建、身份用清單第一個、語音沒有後備。
import type { BindingConfig, BindingSlot } from "./settings-types";
import { loadApiConfigs, loadBindingConfig, loadPresets, loadUserIdentities, pickGlobalApiConfigId } from "./settings-storage";

export type DeletableSetting = "api" | "voice" | "preset" | "identity";

const SLOT_FIELD = { api: "apiConfigId", voice: "voiceConfigId", preset: "presetId", identity: "userIdentityId" } as const;
/** 沒選就跟著全域預設的輔助 API */
const FOLLOWING_API_FIELDS = ["memorySummaryApiConfigId", "mascotApiConfigId", "qaApiConfigId", "reasoningTranslateApiConfigId"] as const;
/** 沒選就停用的 API */
const SEARCH_API_FIELDS = ["embeddingApiConfigId", "rerankApiConfigId"] as const;

function allSlots(config: BindingConfig): BindingSlot[] {
  return [
    config.globalDefaults,
    ...Object.values(config.appDefaults ?? {}),
    ...config.characterBindings.flatMap(binding => [binding.defaults, ...Object.values(binding.appOverrides ?? {})]),
  ].filter((slot): slot is BindingSlot => Boolean(slot));
}

/** 確認刪除視窗要補的一句；沒人在用就回空字串。 */
export function describeDeleteImpact(kind: DeletableSetting, id: string): string {
  const config = loadBindingConfig();
  const field = SLOT_FIELD[kind];
  let inUse = allSlots(config).some(slot => slot[field] === id);

  if (kind === "voice") return inUse ? "目前正在用，刪掉後語音會停用，要到「API 套用規則」重選。" : "";

  if (kind === "identity") {
    const identities = loadUserIdentities();
    // 沒選過身份時，實際用的就是清單第一個
    if (!config.globalDefaults.userIdentityId && identities[0]?.id === id) inUse = true;
    if (!inUse) return "";
    const next = identities.find(item => item.id !== id);
    return next ? `目前正在用，刪掉後會改用「${next.name || "未命名身份"}」。` : "目前正在用，刪掉後就沒有身份可用了。";
  }

  if (kind === "preset") {
    if (!inUse) return "";
    const rest = loadPresets().filter(item => item.id !== id);
    const next = rest.find(item => item.builtIn) ?? rest[0];
    return next ? `目前正在用，刪掉後會改用「${next.name}」。` : "目前正在用，刪掉後就沒有預設可用了。";
  }

  if (FOLLOWING_API_FIELDS.some(name => config[name] === id)) inUse = true;
  const usedBySearch = SEARCH_API_FIELDS.some(name => config[name] === id);
  if (!inUse) return usedBySearch ? "記憶搜尋正在用，刪掉後要到「API 套用規則」重選。" : "";
  const rest = loadApiConfigs().filter(item => item.id !== id);
  const globalId = config.globalDefaults.apiConfigId;
  const next = rest.find(item => item.id === pickGlobalApiConfigId(rest, globalId === id ? undefined : globalId));
  const main = next ? `目前正在用，刪掉後會改用「${next.name || next.provider}」。` : "目前正在用，刪掉後就沒有 API 可用了。";
  return usedBySearch ? `${main}記憶搜尋也要重選。` : main;
}
