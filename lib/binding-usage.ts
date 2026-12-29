// lib/binding-usage.ts — 世界書、正則內頁那行「目前用在哪裡」。
import { loadCharacters } from "./character-storage";
import { loadBindingConfig } from "./settings-storage";
import type { BindingPlaceLink } from "./character-deeplink";
import type { BindingSlot } from "./settings-types";
import { eachSlot, labelBindings } from "./worldbook-delete-backup";

/** 掛著的一個地方：兩個都沒寫是全域預設 */
export type BindingPlace = BindingPlaceLink & { label: string };

function placesWhere(has: (slot: BindingSlot) => boolean): BindingPlace[] {
    const people = loadCharacters();
    const names = new Map(people.map(character => [character.id, character.name]));
    return eachSlot(loadBindingConfig()).filter(({ slot }) => has(slot)).flatMap(({ ref }) => {
        // 角色已經不在的沒有名字，略過
        const [label] = labelBindings([ref], names);
        if (!label) return [];
        // 兩個人同名時，清單上要分得出是誰
        const person = people.find(character => character.id === ref.characterId);
        const twin = person && people.some(character => character.id !== person.id && character.name === person.name);
        return [{ ...ref, label: `${readable(label)}${twin ? `（帳號 ${person.wechatID}）` : ""}` }];
    });
}

/** 這本世界書掛在哪裡（全域、App、角色、角色的 App） */
export const worldBookPlaces = (bookId: string): BindingPlace[] => placesWhere(slot => !!slot.worldBookIds?.includes(bookId));

/** 這組正則掛在哪裡。沒勾就不會用，沒有預設全用。 */
export const regexPlaces = (regexId: string): BindingPlace[] => placesWhere(slot => !!slot.regexIds?.includes(regexId));

/** 按下去直接開哪裡；掛在好幾個不同的地方時回傳 null，要問使用者。 */
export function onlyPlace(places: readonly BindingPlace[]): BindingPlaceLink | null {
    if (places.length === 0) return {};
    const [{ characterId, appId }] = places;
    if (places.length === 1) return { characterId, appId };
    // 都是同一個角色的：開他的設定，各 App 在那頁都看得到
    return characterId && places.every(place => place.characterId === characterId) ? { characterId } : null;
}

// 自訂 App 沒有中文名稱對照，不把內部代號秀出來
const readable = (label: string): string => label.replace(/custom_app:.*$/, "自訂 App");

export function bindingUsageText(labels: readonly string[]): string {
    const names = [...new Set(labels.map(readable))];
    if (names.length === 0) return "目前沒有角色在用，到「API 套用規則」勾選後才會生效";
    const shown = names.slice(0, 3).join("、");
    return names.length > 3 ? `用在：${shown}等 ${names.length} 處` : `用在：${shown}`;
}

/** 列表上標他自己的那幾本；上面那句已經寫了名字，這裡不重複 */
const IN_USE = "使用中";

/** 從角色檔案進世界書時：哪幾本是這個角色的，和一句說明。角色不在了就沒有。 */
export function characterBookMarks(characterId: string, bookIds: ReadonlySet<string>): { note: string; marks: Map<string, string> } | null {
    const name = loadCharacters().find(character => character.id === characterId)?.name.trim();
    if (name === undefined) return null;
    const who = name || "他";
    const config = loadBindingConfig();
    const binding = config.characterBindings.find(item => item.characterId === characterId);
    const own = [binding?.defaults, ...Object.values(binding?.appOverrides ?? {})].flatMap(slot => slot?.worldBookIds ?? []);
    const marks = new Map<string, string>();
    // 他自己有預設的書就不讀全域那幾本；加掛的照讀
    const added = binding?.defaults?.worldBookMode === "append";
    if (added || !binding?.defaults?.worldBookIds?.length) for (const id of config.globalDefaults.worldBookIds ?? []) if (bookIds.has(id)) marks.set(id, "全域預設");
    const shared = marks.size > 0;
    for (const id of own) if (bookIds.has(id)) marks.set(id, IN_USE);
    const count = [...marks.values()].filter(label => label === IN_USE).length;
    const note = count > 0
        ? `${who}有 ${count} 本，標著「${IN_USE}」${!shared ? "" : added ? "；全域預設那幾本也會讀" : "；沒另外設的地方跟著全域預設"}`
        : shared ? `${who}沒有自己的世界書，跟著全域預設那幾本` : `${who}還沒有世界書，到「API 套用規則」勾選後才會用到`;
    return { note, marks };
}
