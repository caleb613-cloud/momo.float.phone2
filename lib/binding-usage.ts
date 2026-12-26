// lib/binding-usage.ts — 世界書、正則內頁那行「目前用在哪裡」。
import { loadCharacters } from "./character-storage";
import { loadBindingConfig } from "./settings-storage";
import { eachSlot, labelBindings } from "./worldbook-delete-backup";

/** 這組正則掛在哪裡（全域、App、角色、角色的 App）。沒勾就不會用，沒有預設全用。 */
export function describeRegexBindings(regexId: string): string[] {
    const refs = eachSlot(loadBindingConfig()).filter(({ slot }) => slot.regexIds?.includes(regexId)).map(({ ref }) => ref);
    return labelBindings(refs, new Map(loadCharacters().map(character => [character.id, character.name])));
}

export function bindingUsageText(labels: readonly string[]): string {
    // 自訂 App 沒有中文名稱對照，不把內部代號秀出來
    const names = [...new Set(labels.map(label => label.replace(/custom_app:.*$/, "自訂 App")))];
    if (names.length === 0) return "目前沒有角色在用，到「API 套用規則」勾選後才會生效";
    const shown = names.slice(0, 3).join("、");
    return names.length > 3 ? `用在：${shown}等 ${names.length} 處` : `用在：${shown}`;
}
