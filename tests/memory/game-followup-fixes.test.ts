// 遊戲補修：沒標必選的零下限槽、房主離開 50 秒、刪角色清選角和遊玩記錄。
import "./helpers/env";
import { mountFile } from "./helpers/mount-file";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as db from "../../lib/game-storage";
import * as backup from "../../lib/memory-delete-backup";
import * as gone from "../../lib/gone";
import { kvSet } from "../../lib/kv-db";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const slots = (...list: Any[]) => db.parseGameRoleSlots(JSON.stringify(list.map((item, i) => ({ id: `s${i}`, label: "位", ...item }))));

test.beforeEach(() => db.deleteAllGameData());

test("下限 0 又沒標必選的槽是選填；明確標必選的、沒寫下限的照舊", () => {
    assert.deepEqual(slots({ min: 0 }, { min: "0" }, { min: 0, required: true }, {}, { min: 2 }, { required: false }).map(s => [s.required, s.min]),
        [[false, 0], [false, 0], [true, 0], [true, 1], [true, 2], [false, 0]]);
    // 存過再讀回來不變
    assert.deepEqual(slots(...slots({ min: 0 })).map(s => s.required), [false]);
});

test("兩份製作說明寫的房主離開秒數是 50", () => {
    for (const file of ["lib/custom-app-creator-guide.ts", "lib/game-creator-guide.ts"]) assert.match(readFileSync(file, "utf8"), /房主掉線(約)? 50 秒/, file);
});

function characterDelete(storage: Any = db) {
    const mine = mountFile("lib/game-character-delete.ts", "purgeGameCharacter", { "./game-storage": storage }, { console: { ...console, error() {} } }).out as Any;
    const app = mountFile("lib/character-delete.ts", "cleanupDeletedCharacter", { "./game-character-delete": mine, "./memory-delete-backup": backup, "./gone": gone }).out as Any;
    const memories = new Map<string, Any>();
    const deps = {
        load: async () => [...memories.values()], cleanup: async () => undefined,
        remove: async (key: string) => { memories.delete(key); }, removeAll: async (keys: string[]) => { keys.forEach(key => memories.delete(key)); },
        save: async (entry: Any) => { memories.set(entry.id, entry); }, write: async (key: string, value: string) => { kvSet(key, value); },
    };
    const run = (id: string, withMemories: boolean) => app.cleanupDeletedCharacter({ id, name: id }, withMemories, deps);
    return { run, mine, memories };
}

function seed() {
    const game = db.installGameTemplate(db.getGameCatalog()[0]).installedGame!;
    db.saveGameRoleAssignments(game.localId, [{ slotId: "a", characterIds: ["甲", "乙"] }, { slotId: "b", characterIds: ["甲"] }]);
    for (const characterId of ["甲", "乙"]) db.recordGameProjectionEvent({ localGameId: game.localId, remoteTemplateId: game.remoteTemplateId, templateTitle: "牌", characterId, characterName: characterId, playerName: "我", summary: `${characterId}贏了` });
    db.saveGameSave(game.localId, { round: 3 });
}
const picked = () => db.loadGameState().installedGames[0].roleAssignments.map(item => item.characterIds);

test("刪角色沒勾：選角清掉，遊玩記錄、存檔和別人的不動", async () => {
    seed();
    await characterDelete().run("甲", false);
    assert.deepEqual(picked(), [["乙"], []]);
    assert.deepEqual([db.loadGameProjectionEntries("甲").length, db.loadGameProjectionEntries("乙").length], [1, 1]);
    assert.deepEqual(db.loadGameSave(db.loadGameState().installedGames[0].localId), { round: 3 });
});

test("刪角色有勾：他的遊玩記錄也刪，別人的留著；沒有記憶也看得到會刪幾條", async () => {
    seed();
    const del = characterDelete();
    assert.deepEqual(del.mine.describeGameDelete("甲"), ["遊玩記錄 1 條"]);
    assert.deepEqual(del.mine.describeGameDelete("丙"), []);
    await del.run("甲", true);
    assert.deepEqual(picked(), [["乙"], []]);
    assert.deepEqual([db.loadGameProjectionEntries("甲").length, db.loadGameProjectionEntries("乙").length], [0, 1]);
    const view = mountFile("components/character/delete-memories-option.tsx", "DeleteMemoriesOption", {
        "@/lib/dwelling-character-delete": { describeDwellingDelete: async () => [] }, "@/lib/memory-storage": { getMemoryCount: async () => 0 }, "@/lib/game-character-delete": del.mine, "@/lib/cocreate-memory": { describeCoCreateDelete: () => [] }, "@/lib/vn-character-delete": { describeVnDelete: () => [] },
    });
    const nodes = view.render({ characterId: "乙", checked: true, onChange() {} });
    assert.match(JSON.stringify(nodes.map(n => n.props.children)), /遊玩記錄 1 條/);
});

test("遊戲資料清不掉：照實丟錯、記憶放回去", async () => {
    seed();
    const del = characterDelete({ ...db, saveGameState: () => { throw new Error("滿了"); } });
    del.memories.set("m1", { id: "m1", characterId: "甲", content: "一" });
    await assert.rejects(del.run("甲", true), (error: Error) => error.name === "CharacterDeleteError" && /遊戲裡的資料可能沒清乾淨/.test(error.message));
    assert.equal(del.memories.size, 1);
    assert.equal(db.loadGameProjectionEntries("甲").length, 1);
});
