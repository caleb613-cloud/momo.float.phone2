"use client";

import type { InstalledCustomApp } from "./custom-app-types";
import type { BindingSlot, PresetConfig, Prompt, RegexConfig, WorldBookConfig } from "./settings-types";
import { mergeCustomAppResourceTags } from "./custom-app-tags";
import {
  loadBindingConfig,
  loadPresets,
  loadRegexes,
  loadWorldBooks,
  parsePresetFromJson,
  parseRegexFromJson,
  parseWorldBookFromJson,
  ensureSettingsStorageHydrated,
  saveBindingConfig,
  savePresets,
  saveRegexes,
  saveWorldBooks,
} from "./settings-storage";

type JsonRecord = Record<string, unknown>;
type ImportKind = "regex" | "worldbook";

type ImportedPresets = {
  count: number;
  refs: Map<string, string>;
};

export type CustomAppRegistrationSummary = {
  presets: number;
  regexes: number;
  worldBooks: number;
  bindingUpdated: boolean;
  warnings: string[];
};

export type CustomAppRegistrationRemovalSummary = {
  presets: number;
  regexes: number;
  worldBooks: number;
  bindingRemoved: boolean;
};

const EMPTY_SUMMARY: CustomAppRegistrationSummary = {
  presets: 0,
  regexes: 0,
  worldBooks: 0,
  bindingUpdated: false,
  warnings: [],
};

function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function cleanId(value: unknown): string {
  return cleanText(value, 120)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function dataUrlToText(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return "";
  const header = dataUrl.slice(0, comma).toLowerCase();
  const payload = dataUrl.slice(comma + 1);
  if (header.includes(";base64")) {
    try {
      return decodeURIComponent(escape(atob(payload)));
    } catch {
      return atob(payload);
    }
  }
  return decodeURIComponent(payload);
}

function readDeclarationText(app: InstalledCustomApp, filename: string): string {
  const direct = app.assets[filename]?.dataUrl;
  if (direct) return dataUrlToText(direct);
  const match = Object.values(app.assets).find(asset => asset.path.toLowerCase() === filename.toLowerCase());
  return match ? dataUrlToText(match.dataUrl) : "";
}

function parseJsonAsset(app: InstalledCustomApp, filename: string, warnings: string[]): unknown {
  const text = readDeclarationText(app, filename);
  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    warnings.push(`${filename} 不是有效 JSON，已跳過。`);
    return null;
  }
}

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

function declarationItems(value: unknown, key: string): unknown[] {
  if (Array.isArray(value)) return value;
  const record = asRecord(value);
  if (Array.isArray(record[key])) return record[key] as unknown[];
  if (Object.keys(record).length > 0) return [record];
  return [];
}

// 固定檔名（存在才讀）加上 manifest.resources 宣告的檔案，合併成一份清單
function readDeclarations(
  app: InstalledCustomApp,
  filenames: string[],
  declared: string[] | undefined,
  key: string,
  warnings: string[],
): unknown[] {
  const seen = new Set<string>();
  const items: unknown[] = [];
  for (const path of [...filenames, ...(declared ?? [])]) {
    const filename = path.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/^\/+/, "");
    const lower = filename.toLowerCase();
    if (!lower.endsWith(".json") || seen.has(lower)) continue;
    seen.add(lower);
    if (!filenames.includes(path) && !readDeclarationText(app, filename)) {
      warnings.push(`找不到宣告的檔案 ${filename}，已跳過。`);
      continue;
    }
    const parsed = parseJsonAsset(app, filename, warnings);
    if (parsed) items.push(...declarationItems(parsed, key));
  }
  return items;
}

function sourceRef(raw: unknown, fallback: string, index: number): string {
  const record = asRecord(raw);
  return cleanText(record.id ?? record.identifier ?? record.name ?? fallback, 120) || `item-${index + 1}`;
}

function finalResourceId(app: InstalledCustomApp, kind: ImportKind, ref: string): string {
  return `custom_app_${cleanId(app.id)}_${kind}_${cleanId(ref) || "item"}`;
}

function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return hash.toString(36);
}

// 編號會濾掉中文，同一包裡不同名稱可能算出同一個編號。只有撞號時，名稱含非英數字元的那幾個
// 才加上名稱雜湊；沒撞號和純英數的編號跟以前一樣。keep 用來挑出沿用原編號的那一個（已經存過的資料）。
function distinctIds(
  items: Array<{ base: string; ref: string }>,
  keep?: (base: string, indexes: number[]) => number | undefined,
): string[] {
  const groups = new Map<string, number[]>();
  items.forEach((item, index) => groups.set(item.base, [...(groups.get(item.base) ?? []), index]));
  const ids = items.map(item => item.base);
  for (const [base, indexes] of groups) {
    if (new Set(indexes.map(index => items[index].ref)).size < 2) continue;
    const foreign = indexes.filter(index => /[^\x00-\x7f]/.test(items[index].ref));
    const kept = foreign.length === indexes.length ? keep?.(base, indexes) : undefined;
    for (const index of foreign) {
      if (kept !== undefined && items[index].ref === items[kept].ref) continue;
      ids[index] = `${base}_${hashText(items[index].ref)}`;
    }
  }
  return ids;
}

// 以前撞號只會存下一份：同名的那個沿用原編號（改過名就沿用給最後一個，和以前的覆蓋結果一致），重匯入不會變兩份
function keepStored<T extends { id: string; name: string }>(stored: T[], items: Array<{ name: string }>) {
  return (base: string, indexes: number[]): number | undefined => {
    const old = stored.find(item => item.id === base);
    if (!old) return undefined;
    return indexes.find(index => items[index].name === old.name) ?? indexes[indexes.length - 1];
  };
}

function customAppPromptPrefix(appId: string): string {
  return `custom_app_${cleanId(appId)}_prompt_`;
}

function customAppPromptIdentifier(app: InstalledCustomApp, ref: string, index: number): string {
  return `${customAppPromptPrefix(app.id)}${cleanId(ref) || `item_${index + 1}`}`;
}

function rememberRef(refMap: Map<string, string>, key: unknown, value: string): void {
  const text = cleanText(key, 160);
  if (text) refMap.set(text, value);
  const id = cleanId(text);
  if (id) refMap.set(id, value);
}

function upsertById<T extends { id: string }>(existing: T[], imported: T[]): T[] {
  if (imported.length === 0) return existing;
  const map = new Map(existing.map(item => [item.id, item]));
  for (const item of imported) map.set(item.id, item);
  return Array.from(map.values());
}

function promptFromDeclaration(entry: unknown, fallback: string, index: number): Prompt | null {
  const record = asRecord(entry);
  const content = cleanText(record.content ?? record.prompt ?? record.text, 20000);
  if (!content) return null;
  return {
    identifier: cleanText(record.identifier ?? record.id ?? record.name, 120) || `custom_app_prompt_${index + 1}`,
    name: cleanText(record.name ?? record.label ?? record.id, 80) || fallback,
    role: cleanText(record.role, 30) || "system",
    content,
    injection_depth: Number(record.injection_depth ?? record.depth ?? 0) || 0,
    enabled: record.enabled !== false,
    system_prompt: record.system_prompt === true ? true : undefined,
    marker: record.marker === true ? true : undefined,
    forbid_overrides: record.forbid_overrides === true ? true : undefined,
    injection_position: typeof record.injection_position === "number" ? record.injection_position : undefined,
    tags: Array.isArray(record.tags) ? record.tags.map(String) : undefined,
  };
}

function scopePromptForApp(
  app: InstalledCustomApp,
  prompt: Prompt,
  tags: unknown,
  identifier: string,
): Prompt {
  return {
    ...prompt,
    identifier,
    tags: mergeCustomAppResourceTags(app, prompt.tags ?? tags),
    featureTag: undefined,
    followUpOnly: undefined,
  };
}

function findBuiltInPreset(presets: PresetConfig[]): PresetConfig | null {
  return presets.find(item => item.builtIn) ?? presets[0] ?? null;
}

function attachPromptEntriesToBuiltInPreset(app: InstalledCustomApp, prompts: Prompt[]): number {
  if (prompts.length === 0) return 0;
  const presets = loadPresets();
  const builtIn = findBuiltInPreset(presets);
  if (!builtIn) return 0;
  const prefix = customAppPromptPrefix(app.id);
  const promptIds = new Set(prompts.map(prompt => prompt.identifier));
  const existingPrompts = (builtIn.prompts ?? []).filter(prompt => (
    !prompt.identifier.startsWith(prefix) && !promptIds.has(prompt.identifier)
  ));
  const existingOrder = (builtIn.prompt_order ?? []).filter(entry => (
    !entry.identifier.startsWith(prefix) && !promptIds.has(entry.identifier)
  ));
  const nextOrderEntries = prompts.map(prompt => ({
    identifier: prompt.identifier,
    enabled: prompt.enabled !== false,
  }));
  const dividerIndex = existingOrder.findIndex(entry => entry.identifier === "shortTermMemory" || entry.identifier === "chatHistory");
  const promptOrder = dividerIndex >= 0
    ? [
      ...existingOrder.slice(0, dividerIndex + 1),
      ...nextOrderEntries,
      ...existingOrder.slice(dividerIndex + 1),
    ]
    : [...existingOrder, ...nextOrderEntries];
  const nextBuiltIn: PresetConfig = {
    ...builtIn,
    prompts: [...existingPrompts, ...prompts],
    prompt_order: promptOrder,
    updatedAt: Date.now(),
  };
  savePresets(presets.map(item => item.id === builtIn.id ? nextBuiltIn : item));
  window.dispatchEvent(new CustomEvent("settings-presets-updated"));
  return prompts.length;
}

function removeAttachedPromptEntries(appId: string): number {
  const presets = loadPresets();
  const prefix = customAppPromptPrefix(appId);
  let removed = 0;
  const nextPresets = presets.map(preset => {
    const prompts = preset.prompts ?? [];
    const nextPrompts = prompts.filter(prompt => !prompt.identifier.startsWith(prefix));
    removed += prompts.length - nextPrompts.length;
    const nextOrder = (preset.prompt_order ?? []).filter(entry => !entry.identifier.startsWith(prefix));
    return nextPrompts.length === prompts.length && nextOrder.length === (preset.prompt_order ?? []).length
      ? preset
      : { ...preset, prompts: nextPrompts, prompt_order: nextOrder, updatedAt: Date.now() };
  });
  if (removed > 0) {
    savePresets(nextPresets);
    window.dispatchEvent(new CustomEvent("settings-presets-updated"));
  }
  return removed;
}

function importPresets(app: InstalledCustomApp, raw: unknown, warnings: string[]): ImportedPresets {
  const refs = new Map<string, string>();
  const prompts: Prompt[] = [];
  const sources: string[] = [];
  const pendingRefs: Array<[unknown, number]> = [];
  declarationItems(raw, "presets").forEach((entry, index) => {
    const fallback = `${app.name} 預設 ${index + 1}`;
    const rawRecord = asRecord(entry);
    const promptEntry = promptFromDeclaration(entry, fallback, index);
    if (promptEntry && !Array.isArray(rawRecord.prompts)) {
      const ref = sourceRef(entry, promptEntry.name, index);
      const identifier = customAppPromptIdentifier(app, ref, index);
      for (const key of [ref, promptEntry.identifier, promptEntry.name]) pendingRefs.push([key, prompts.length]);
      sources.push(ref);
      prompts.push({
        ...scopePromptForApp(app, promptEntry, rawRecord.tags, identifier),
        marker: false,
      });
      return;
    }

    const parsed = parsePresetFromJson(JSON.stringify(entry), fallback);
    if (!parsed || parsed.prompts.length === 0) {
      warnings.push(`presets.json 第 ${index + 1} 項無法解析，已跳過。`);
      return;
    }
    const ref = sourceRef(entry, parsed.name, index);
    const firstIndex = prompts.length;
    parsed.prompts.forEach((prompt, promptIndex) => {
      const promptRef = `${ref}_${prompt.identifier || prompt.name || promptIndex + 1}`;
      const identifier = customAppPromptIdentifier(app, promptRef, prompts.length + promptIndex);
      for (const key of [prompt.identifier, prompt.name]) pendingRefs.push([key, prompts.length]);
      sources.push(promptRef);
      prompts.push(scopePromptForApp(app, prompt, rawRecord.tags, identifier));
    });
    for (const key of [ref, parsed.name]) pendingRefs.push([key, firstIndex]);
  });
  distinctIds(prompts.map((prompt, index) => ({ base: prompt.identifier, ref: sources[index] })))
    .forEach((identifier, index) => { prompts[index].identifier = identifier; });
  for (const [key, index] of pendingRefs) rememberRef(refs, key, prompts[index].identifier);
  return {
    count: attachPromptEntriesToBuiltInPreset(app, prompts),
    refs,
  };
}

function scopeRegexGroupForApp(app: InstalledCustomApp, entry: unknown, group: RegexConfig): RegexConfig {
  const record = asRecord(entry);
  return {
    ...group,
    rules: (group.rules ?? []).map(rule => ({
      ...rule,
      tags: mergeCustomAppResourceTags(app, rule.tags ?? record.tags),
    })),
  };
}

function importRegexes(app: InstalledCustomApp, raw: unknown, warnings: string[]): {
  items: RegexConfig[];
  refs: Map<string, string>;
} {
  const refs = new Map<string, string>();
  const items: RegexConfig[] = [];
  const sources: string[] = [];
  declarationItems(raw, "regexes").forEach((entry, index) => {
    const fallback = `${app.name} 正則 ${index + 1}`;
    const parsed = parseRegexFromJson(JSON.stringify(entry), fallback);
    if (!parsed) {
      warnings.push(`regex.json 第 ${index + 1} 項無法解析，已跳過。`);
      return;
    }
    const ref = sourceRef(entry, parsed.name, index);
    const id = finalResourceId(app, "regex", ref);
    const now = Date.now();
    const record = asRecord(entry);
    const scoped = scopeRegexGroupForApp(app, entry, parsed);
    scoped.id = id;
    scoped.name = cleanText(record.name, 80) || scoped.name || fallback;
    scoped.description = cleanText(record.description, 500) || scoped.description || `來自 APP「${app.name}」`;
    scoped.builtIn = false;
    scoped.updatedAt = now;
    if (!scoped.createdAt) scoped.createdAt = now;
    items.push(scoped);
    sources.push(ref);
  });
  distinctIds(items.map((item, index) => ({ base: item.id, ref: sources[index] })), keepStored(loadRegexes(), items))
    .forEach((id, index) => {
      items[index].id = id;
      rememberRef(refs, sources[index], id);
      rememberRef(refs, items[index].name, id);
      rememberRef(refs, id, id);
    });
  return { items, refs };
}

function importWorldBooks(app: InstalledCustomApp, raw: unknown, warnings: string[]): {
  items: WorldBookConfig[];
  refs: Map<string, string>;
} {
  const refs = new Map<string, string>();
  const items: WorldBookConfig[] = [];
  const sources: string[] = [];
  declarationItems(raw, "worldbooks").forEach((entry, index) => {
    const fallback = `${app.name} 世界書 ${index + 1}`;
    const parsed = parseWorldBookFromJson(JSON.stringify({ name: fallback, ...asRecord(entry) }));
    if (!parsed) {
      warnings.push(`worldbooks.json 第 ${index + 1} 項無法解析，已跳過。`);
      return;
    }
    const ref = sourceRef(entry, parsed.name, index);
    const id = finalResourceId(app, "worldbook", ref);
    const now = Date.now();
    const record = asRecord(entry);
    parsed.id = id;
    parsed.name = cleanText(record.name, 80) || parsed.name || fallback;
    parsed.description = cleanText(record.description, 500) || parsed.description || `來自 APP「${app.name}」`;
    parsed.updatedAt = now;
    if (!parsed.createdAt) parsed.createdAt = now;
    items.push(parsed);
    sources.push(ref);
  });
  distinctIds(items.map((item, index) => ({ base: item.id, ref: sources[index] })), keepStored(loadWorldBooks(), items))
    .forEach((id, index) => {
      items[index].id = id;
      rememberRef(refs, sources[index], id);
      rememberRef(refs, items[index].name, id);
      rememberRef(refs, id, id);
    });
  return { items, refs };
}

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(item => cleanText(item, 160)).filter(Boolean);
  const text = cleanText(value, 160);
  return text ? [text] : [];
}

function resolveRef(value: unknown, refs: Map<string, string>): string | undefined {
  const text = cleanText(value, 160);
  if (!text) return undefined;
  return refs.get(text) ?? refs.get(cleanId(text)) ?? text;
}

function normalizeDeclaredSlot(
  raw: unknown,
  refs: { presets: Map<string, string>; regexes: Map<string, string>; worldBooks: Map<string, string> },
): BindingSlot {
  const record = asRecord(raw);
  const slot: BindingSlot = {};
  const presetRef = record.presetId ?? record.preset ?? record.presetName;
  let presetId = resolveRef(presetRef, refs.presets);
  const declared = cleanText(presetRef, 160);
  // APP 自帶的預設條目是掛在內建預設底下的：綁定要指向那份預設，不是條目編號
  if (presetId && presetId !== declared) {
    const presets = loadPresets();
    presetId = presets.some(item => item.id === declared) ? declared : findBuiltInPreset(presets)?.id;
  }
  if (presetId) slot.presetId = presetId;
  const regexRefs = stringArray(record.regexIds ?? record.regexes ?? record.regex);
  const regexIds = regexRefs.map(item => resolveRef(item, refs.regexes)).filter(Boolean) as string[];
  if (regexIds.length > 0) slot.regexIds = regexIds;
  const worldBookRefs = stringArray(record.worldBookIds ?? record.worldBooks ?? record.worldbook ?? record.worldBook);
  const worldBookIds = worldBookRefs.map(item => resolveRef(item, refs.worldBooks)).filter(Boolean) as string[];
  if (worldBookIds.length > 0) slot.worldBookIds = worldBookIds;
  const apiConfigId = cleanText(record.apiConfigId, 160);
  if (apiConfigId) slot.apiConfigId = apiConfigId;
  const imageConfigId = cleanText(record.imageConfigId, 160);
  if (imageConfigId) slot.imageConfigId = imageConfigId;
  const voiceConfigId = cleanText(record.voiceConfigId, 160);
  if (voiceConfigId) slot.voiceConfigId = voiceConfigId;
  const userIdentityId = cleanText(record.userIdentityId, 160);
  if (userIdentityId) slot.userIdentityId = userIdentityId;
  return slot;
}

function isEmptySlot(slot: BindingSlot): boolean {
  return !slot.apiConfigId
    && !slot.imageConfigId
    && !slot.voiceConfigId
    && !slot.presetId
    && !slot.userIdentityId
    && (!slot.worldBookIds || slot.worldBookIds.length === 0)
    && (!slot.regexIds || slot.regexIds.length === 0);
}

function defaultImportedSlot(imported: {
  regexes: RegexConfig[];
  worldBooks: WorldBookConfig[];
}): BindingSlot {
  return {
    regexIds: imported.regexes.length > 0 ? imported.regexes.map(item => item.id) : undefined,
    worldBookIds: imported.worldBooks.length > 0 ? imported.worldBooks.map(item => item.id) : undefined,
  };
}

function applyAppDefaultBinding(app: InstalledCustomApp, slot: BindingSlot): boolean {
  if (isEmptySlot(slot)) return false;
  const appBindingId = `custom_app:${app.id}`;
  const config = loadBindingConfig();
  const appDefaults = { ...(config.appDefaults ?? {}) };
  appDefaults[appBindingId] = {
    ...(appDefaults[appBindingId] ?? {}),
    ...slot,
    regexIds: slot.regexIds ? [...slot.regexIds] : appDefaults[appBindingId]?.regexIds,
    worldBookIds: slot.worldBookIds ? [...slot.worldBookIds] : appDefaults[appBindingId]?.worldBookIds,
  };
  saveBindingConfig({ ...config, appDefaults });
  return true;
}

export function applyCustomAppRegistrations(app: InstalledCustomApp): CustomAppRegistrationSummary {
  if (typeof window === "undefined") return { ...EMPTY_SUMMARY };
  const warnings: string[] = [];
  const declared = app.manifest.resources;
  const presetsRaw = readDeclarations(app, ["presets.json"], declared?.presets, "presets", warnings);
  const regexRaw = readDeclarations(app, ["regex.json", "regexes.json"], declared?.regexes, "regexes", warnings);
  const worldBooksRaw = readDeclarations(app, ["worldbooks.json"], declared?.worldBooks, "worldbooks", warnings);
  const bindingsRaw = parseJsonAsset(app, "bindings.json", warnings);

  const presets = importPresets(app, presetsRaw, warnings);
  const regexes = importRegexes(app, regexRaw, warnings);
  const worldBooks = importWorldBooks(app, worldBooksRaw, warnings);

  regexes.items = upsertById([], regexes.items);
  worldBooks.items = upsertById([], worldBooks.items);
  if (regexes.items.length > 0) {
    saveRegexes(upsertById(loadRegexes(), regexes.items));
  }
  if (worldBooks.items.length > 0) {
    saveWorldBooks(upsertById(loadWorldBooks(), worldBooks.items));
    window.dispatchEvent(new CustomEvent("settings-worldbooks-updated"));
  }

  const bindingRecord = asRecord(bindingsRaw);
  const declaredSlot = normalizeDeclaredSlot(
    bindingRecord.app ?? bindingRecord.default ?? bindingRecord.slot ?? bindingRecord,
    { presets: presets.refs, regexes: regexes.refs, worldBooks: worldBooks.refs },
  );
  const fallbackSlot = defaultImportedSlot({
    regexes: regexes.items,
    worldBooks: worldBooks.items,
  });
  const bindingUpdated = applyAppDefaultBinding(app, isEmptySlot(declaredSlot) ? fallbackSlot : declaredSlot);

  return {
    presets: presets.count,
    regexes: regexes.items.length,
    worldBooks: worldBooks.items.length,
    bindingUpdated,
    warnings,
  };
}

export async function applyCustomAppRegistrationsAsync(app: InstalledCustomApp): Promise<CustomAppRegistrationSummary> {
  await ensureSettingsStorageHydrated();
  return applyCustomAppRegistrations(app);
}

export function formatCustomAppRegistrationSummary(summary: CustomAppRegistrationSummary): string {
  const parts: string[] = [];
  if (summary.presets > 0) parts.push(`${summary.presets} 個預設條目`);
  if (summary.regexes > 0) parts.push(`${summary.regexes} 個正則組`);
  if (summary.worldBooks > 0) parts.push(`${summary.worldBooks} 個世界書`);
  if (summary.bindingUpdated) parts.push("預設綁定");
  return parts.length > 0 ? `已匯入 ${parts.join("、")}` : "";
}

function resourcePrefix(appId: string, kind: ImportKind): string {
  return `custom_app_${cleanId(appId)}_${kind}_`;
}

export function removeCustomAppRegistrations(
  appId: string,
  options: { deleteResources?: boolean } = {},
): CustomAppRegistrationRemovalSummary {
  if (typeof window === "undefined") {
    return { presets: 0, regexes: 0, worldBooks: 0, bindingRemoved: false };
  }
  const appBindingId = `custom_app:${appId}`;
  const config = loadBindingConfig();
  const appDefaults = { ...(config.appDefaults ?? {}) };
  const bindingRemoved = Boolean(appDefaults[appBindingId]);
  if (bindingRemoved) {
    delete appDefaults[appBindingId];
    saveBindingConfig({ ...config, appDefaults });
  }

  if (!options.deleteResources) {
    return { presets: 0, regexes: 0, worldBooks: 0, bindingRemoved };
  }

  const removedPrompts = removeAttachedPromptEntries(appId);
  const regexPrefix = resourcePrefix(appId, "regex");
  const worldBookPrefix = resourcePrefix(appId, "worldbook");

  const regexes = loadRegexes();
  const nextRegexes = regexes.filter(item => !item.id.startsWith(regexPrefix));
  if (nextRegexes.length !== regexes.length) saveRegexes(nextRegexes);

  const worldBooks = loadWorldBooks();
  const nextWorldBooks = worldBooks.filter(item => !item.id.startsWith(worldBookPrefix));
  if (nextWorldBooks.length !== worldBooks.length) {
    saveWorldBooks(nextWorldBooks);
    window.dispatchEvent(new CustomEvent("settings-worldbooks-updated"));
  }

  return {
    presets: removedPrompts,
    regexes: regexes.length - nextRegexes.length,
    worldBooks: worldBooks.length - nextWorldBooks.length,
    bindingRemoved,
  };
}

export async function removeCustomAppRegistrationsAsync(
  appId: string,
  options: { deleteResources?: boolean } = {},
): Promise<CustomAppRegistrationRemovalSummary> {
  await ensureSettingsStorageHydrated();
  return removeCustomAppRegistrations(appId, options);
}

export function formatCustomAppRegistrationRemovalSummary(summary: CustomAppRegistrationRemovalSummary): string {
  const parts: string[] = [];
  if (summary.presets > 0) parts.push(`${summary.presets} 個預設條目`);
  if (summary.regexes > 0) parts.push(`${summary.regexes} 個正則組`);
  if (summary.worldBooks > 0) parts.push(`${summary.worldBooks} 個世界書`);
  if (summary.bindingRemoved) parts.push("預設綁定");
  return parts.length > 0 ? `已清理 ${parts.join("、")}` : "";
}
