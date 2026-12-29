// lib/character-delete.ts
// 刪角色：預設留著他的記憶；使用者勾了「一起刪除記憶」才刪，而且先整份備份，可以在記憶庫復原。
// 查手機的內容跟著記憶一起刪或一起留；那份不備份，刪了救不回來，所以中途失敗要當場放回去。
// 只碰 characterId 是他的記憶；別的角色（含同一個群聊裡的人）各有自己的記憶，不受影響。
// 以前刪掉的角色留下的記憶不在這裡處理。
import { removeCharacterChatReferences } from "./character-chat-cleanup";
import { clearDeletedCharacterRules } from "./character-delete-links";
import { eraseCharacterPhoneData, type ErasedPhoneData } from "./character-phone-data";
import { clearCharacterVersions } from "./character-version-storage";
import { purgeVnCharacter } from "./vn-character-delete";
import { isPhoneDataNotRestored } from "./checkphone-storage";
import { deleteWithBackup, listDeleteRecordOwners, restoreDeleted, type DeleteDeps, type DeleteRecord } from "./memory-delete-backup";
import { deleteMemoryEntries, deleteMemoryEntry, loadMemoryEntries, saveMemoryEntry } from "./memory-storage";
import type { MemoryEntry } from "./memory-types";
import { markCharacterDeleted, markCharacterDeleting, unmarkCharacterDeleting } from "./gone";
import { purgeGameCharacter } from "./game-character-delete";
import { purgeCoCreateCharacter } from "./cocreate-memory";
import { purgeDwellingCharacter } from "./dwelling-character-delete";

export type CharacterDeleteDeps = DeleteDeps & {
    /** strict：讀不到要丟錯，不能當成沒有記憶 */
    load: (characterId: string, options?: { strict?: boolean }) => Promise<MemoryEntry[]>;
    /** 查手機的內容；回傳放回去的方法 */
    erasePhone?: (characterId: string) => Promise<ErasedPhoneData>;
    /** 私聊、聯絡人、群成員、版本這些原本就會清的 */
    cleanup: (characterId: string) => Promise<void>;
};

const memoryDeps: DeleteDeps = { remove: deleteMemoryEntry, removeAll: deleteMemoryEntries, save: saveMemoryEntry };

const defaultDeps: CharacterDeleteDeps = {
    ...memoryDeps,
    load: loadMemoryEntries,
    erasePhone: eraseCharacterPhoneData,
    cleanup: async characterId => {
        await removeCharacterChatReferences(characterId);
        clearCharacterVersions(characterId);
        clearDeletedCharacterRules(characterId);
    },
};

export type CharacterCleanup = { memories: number; phone: boolean };

/** 沒刪成：訊息直接給使用者看，寫明停在哪、還剩什麼 */
export class CharacterDeleteError extends Error { name = "CharacterDeleteError"; }

/** 刪完的提示 */
export function characterDeletedNotice({ memories, phone }: CharacterCleanup): string {
    if (memories && phone) return `已刪除檔案和查手機內容，${memories} 條記憶可在記憶庫復原`;
    if (memories) return `已刪除檔案和 ${memories} 條記憶，記憶可在記憶庫復原`;
    return phone ? "已刪除檔案和查手機內容" : "已刪除檔案";
}

/** 沒刪成的提示 */
export function characterDeleteFailure(error: unknown): string {
    return error instanceof CharacterDeleteError ? error.message : "刪除失敗，請重試";
}

/**
 * 清掉角色在別處的資料（角色檔案本身由畫面拿掉）。withMemories 才動記憶和查手機的內容，回傳刪了什麼。
 * 備份寫不進去就丟錯、什麼都不刪；後面的步驟失敗就把記憶和查手機的內容放回去。
 */
export async function cleanupDeletedCharacter(
    character: { id: string; name: string },
    withMemories: boolean,
    deps: CharacterDeleteDeps = defaultDeps,
): Promise<CharacterCleanup> {
    // 別的 App 裡跟著他的資料
    const purges: (() => unknown)[] = [];
    let record: DeleteRecord | null = null;
    if (withMemories) purges.push(() => purgeVnCharacter(character.id), () => purgeCoCreateCharacter(character.id));
    let phone: ErasedPhoneData | undefined;
    let cleaning = false;
    // 從現在起他正在等的生成、整理、回信都不再寫回來
    markCharacterDeleting(character.id);
    purges.push(() => purgeGameCharacter(character.id, withMemories));
    // 棲所放最後：前面哪一步沒成，房間都還完整
    if (withMemories) purges.push(() => purgeDwellingCharacter(character.id));
    try {
        if (withMemories) {
            const own = (await deps.load(character.id, { strict: true })).filter(entry => entry.characterId === character.id);
            record = await deleteWithBackup(character.id, own, deps, character.name);
            phone = await deps.erasePhone?.(character.id);
        }
        cleaning = true;
        await deps.cleanup(character.id);
        // 放最後清：刪了救不回
        for (const purge of purges) await purge();
    } catch (error) {
        unmarkCharacterDeleting(character.id);
        const phoneBack = phone ? await phone.undo() : !isPhoneDataNotRestored(error);
        const memoriesBack = !record || await restoreDeleted(character.id, deps, record.id).then(() => true, () => false);
        throw new CharacterDeleteError([
            cleaning ? "只刪了一部分：聊天紀錄可能少了，角色還在，請再刪一次" : phoneBack && memoriesBack ? "沒有刪成，什麼都沒動，請再試一次" : "沒有刪成，角色還在",
            ...(error instanceof Error && error.name === "PurgeError" ? [error.message] : []),
            ...(memoriesBack ? [] : ["有些記憶沒放回來，可以到記憶庫復原"]),
            ...(phoneBack ? [] : ["查手機內容可能少了一些"]),
        ].join("；"), { cause: error });
    }
    markCharacterDeleted(character.id);
    return { memories: record?.entries.length ?? 0, phone: phone?.had ?? false };
}

export type DeletedCharacterMemories = { characterId: string; name: string; record: DeleteRecord };

/** 刪角色時一起刪掉的記憶（角色已經不在的），新的在前。 */
export function listDeletedCharacterMemories(existingIds: ReadonlySet<string>): DeletedCharacterMemories[] {
    return listDeleteRecordOwners()
        .filter(owner => !existingIds.has(owner.characterId))
        .flatMap(owner => owner.records
            .filter(record => record.characterName !== undefined)
            .map(record => ({ characterId: owner.characterId, name: record.characterName || "未命名", record })))
        .sort((a, b) => b.record.at.localeCompare(a.record.at));
}

export function restoreDeletedCharacterMemories(item: DeletedCharacterMemories) {
    return restoreDeleted(item.characterId, memoryDeps, item.record.id);
}
