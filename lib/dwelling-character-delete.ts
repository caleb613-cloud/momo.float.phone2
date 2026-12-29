// 刪角色且勾了「一起刪除」：他的棲所房間、探索過的內容、房間圖一起清，沒有備份。沒勾就不會走到這裡。
// 每個角色各有自己的一份（用 characterId 分），沒有幾個人共用的房間；別人的一筆都不動。
import { clearDwellingData, collectRoomImageRefs, countDwellingData, loadDwellingLayout, roomImagesOfOthers } from "./dwelling-storage";
import { deleteMediaRef } from "./media-cache-storage";

/** 確認視窗上寫的那一行；沒有東西可刪就是空的 */
export async function describeDwellingDelete(characterId: string): Promise<string[]> {
    if (!characterId) return [];
    try {
        const { rooms, images, explored } = await countDwellingData(characterId);
        if (!rooms && !explored) return [];
        return [[
            rooms ? `棲所 ${rooms} 間房間${images ? `（含 ${images} 張房間圖）` : ""}` : "棲所",
            explored ? `${explored} 件探索過的內容` : "",
        ].filter(Boolean).join(rooms ? "、" : " ")];
    } catch {
        // 讀不到有幾項：照樣講清楚會刪
        return ["棲所的房間和探索過的內容"];
    }
}

/** 房間和探索內容同一筆交易刪，沒成就都還在；成了才刪圖。 */
export async function purgeDwellingCharacter(characterId: string): Promise<void> {
    if (!characterId) return;
    let images: string[];
    try {
        images = collectRoomImageRefs((await loadDwellingLayout(characterId))?.layout);
        await clearDwellingData(characterId);
    } catch (error) {
        console.error("[Dwelling] delete character data failed:", error);
        throw Object.assign(new Error("棲所的房間還在"), { name: "PurgeError" });
    }
    if (!images.length) return;
    // 房間已經刪了，圖沒刪成也不算失敗：沒人用的圖，「儲存空間佔用」的清理找得到
    try {
        const others = await roomImagesOfOthers(characterId);
        for (const ref of new Set(images)) if (!others.has(ref)) await deleteMediaRef(ref);
    } catch (error) {
        console.warn("[Dwelling] delete image failed:", error);
    }
}
