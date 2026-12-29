// 平常會遇到的：刪角色時還沒收的錢、改名後群裡的舊泡泡、刪掉還沒回的代付請求（只動 App 裡的虛擬餘額）
import { newChar } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanupDeletedCharacter } from "../../lib/character-delete";
import { removeCharacterChatReferences } from "../../lib/character-chat-cleanup";
import { chatDb } from "../../lib/chat-db";
import * as chat from "../../lib/chat-storage";
import { createDefaultWalletState, getWalletBalance, loadWalletState, payWithWalletBalance, saveWalletState } from "../../lib/wallet-storage";

// 測試環境沒有資料庫：刪除當作成功，看的是記憶體裡那份
for (const table of [chatDb.messages, chatDb.sessions, chatDb.contacts]) Object.assign(table, { bulkDelete: async () => undefined, delete: async () => undefined, clear: async () => undefined, bulkPut: async () => undefined, where: () => ({ equals: () => ({ delete: async () => 0 }) }) });

const balance = () => getWalletBalance(loadWalletState());
let id = "", sid = "", start = 0;
beforeEach(() => { ({ id, sid } = newChar({ name: "周遠" })); saveWalletState(createDefaultWalletState()); start = balance(); });
const session = (over: object) => chat.saveChatSessions([...chat.loadChatSessions(), { unreadCount: 0, isPinned: false, updatedAt: "", isGroup: false, ...over } as never]);
const pay = (amount: number, over: object = {}, sessionId = sid) => {
    const paid = payWithWalletBalance({ amount, title: "轉帳", detail: "", category: "聊天" } as never);
    return chat.pushChatMessage({ sessionId, role: "user", content: "", mediaType: "transfer", mediaData: { status: "pending", amount, walletTransactionId: paid.transaction!.id, ...over } });
};

test("刪角色：私聊裡還沒收的退回，收過的不退；群聊裡的留著不動", async () => {
    session({ id: `${sid}g`, contactId: `group_${sid}`, isGroup: true, groupName: "小隊", participantIds: [id, "b", "c"] });
    pay(50); pay(7, { status: "received" });
    const inGroup = pay(30, { count: 2 }, `${sid}g`);
    assert.equal(balance(), start - 87);
    await cleanupDeletedCharacter({ id, name: "周遠" }, false);
    assert.equal(chat.loadChatSessions().some(item => item.id === sid), false);
    assert.equal(balance(), start - 37);
    assert.equal(chat.loadChatMessages(`${sid}g`).find(item => item.id === inGroup.id)?.mediaData?.status, "pending", "別人還收得到，她也還能收回");
});

test("刪角色：別處還有同一筆就先不退", async () => {
    const one = pay(20);
    session({ id: `${sid}b`, contactId: `${id}b` });
    chat.pushChatMessage({ sessionId: `${sid}b`, role: "user", content: "", mediaType: "transfer", mediaData: one.mediaData });
    await removeCharacterChatReferences(id);
    assert.equal(balance(), start - 20);
});

test("刪角色中途失敗：聊天已經清掉的退一次，再刪一次不會再退；聊天還在的不退", async () => {
    pay(50);
    const fail = { cleanup: async () => { throw new Error("寫不進去"); } };
    await assert.rejects(cleanupDeletedCharacter({ id, name: "周遠" }, false, fail as never));
    assert.equal(balance(), start - 50, "聊天還在：他還收得到");
    const late = { cleanup: async (who: string) => { await removeCharacterChatReferences(who); throw new Error("後面的沒清完"); } };
    for (let i = 0; i < 2; i += 1) { await assert.rejects(cleanupDeletedCharacter({ id, name: "周遠" }, false, late as never)); assert.equal(balance(), start); }
    await cleanupDeletedCharacter({ id, name: "周遠" }, false);
    assert.equal(balance(), start);
    assert.equal(loadWalletState().transactions.filter(item => item.title === "轉帳退回").length, 1);
});
