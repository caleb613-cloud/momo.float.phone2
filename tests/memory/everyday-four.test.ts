// 平常會遇到的：刪角色時還沒收的錢、改名後群裡的舊泡泡、刪掉還沒回的代付請求（只動 App 裡的虛擬餘額）
import { newChar } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanupDeletedCharacter } from "../../lib/character-delete";
import { removeCharacterChatReferences } from "../../lib/character-chat-cleanup";
import { chatDb } from "../../lib/chat-db";
import * as chat from "../../lib/chat-storage";
import { refundDeletedMoney } from "../../lib/chat-money";
import { loadShoppingState, saveShoppingState } from "../../lib/shopping-storage";
import { settleShoppingPaymentRequest } from "../../lib/shopping-payment-request";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { senderNameNow } from "../../lib/group-sender-name";
import * as currency from "../../lib/currency";
import { mountFile } from "./helpers/mount-file";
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

test("刪掉還沒回的代付請求：訂單不再等，跟收回一樣；不扣款、不刪訂單；回過的、別處還有同一則的不動", async () => {
    const ask = (key: string, paymentStatus = "payment_requested", status = "pending") => {
        const state = loadShoppingState();
        saveShoppingState({ ...state, orders: [{ id: key, summary: "傘", items: [{ id: `${key}i`, title: "傘", merchantLabel: "小店", previewIcon: "傘", detail: "", priceLabel: "NT$30", quantityLabel: "x1" }], merchantLabel: "小店", timeLabel: "今天", totalLabel: "NT$30", note: "等著", statusLabel: "等待代付", paymentStatus, paymentRequestId: `r${key}` } as never, ...state.orders] });
        return chat.pushChatMessage({ sessionId: sid, role: "user", content: "", mediaType: "payment_request", mediaData: { status, amount: 30, shoppingOrderId: key, paymentRequestId: `r${key}` } as never });
    };
    const order = (key: string) => loadShoppingState().orders.find(item => item.id === key)!;
    const drop = (message: chat.ChatMessage) => { const gone = chat.loadChatMessages(sid).filter(item => item.id === message.id); chat.deleteChatMessage(message.id); return refundDeletedMoney(gone); };
    const one = ask(`${sid}o1`);
    assert.equal(refundDeletedMoney([one]), 0); assert.equal(order(`${sid}o1`).paymentStatus, "payment_requested", "還在的不動");
    assert.equal(drop(one), 0);
    assert.deepEqual([order(`${sid}o1`).paymentStatus, order(`${sid}o1`).statusLabel, balance()], ["payment_canceled", "已取消", start]);
    assert.equal(settleShoppingPaymentRequest({ orderId: `${sid}o1`, requestId: `r${sid}o1`, accepted: true }), null, "晚到的回覆不能翻案");
    drop(ask(`${sid}o2`, "paid_by_character", "paid")); assert.equal(order(`${sid}o2`).paymentStatus, "paid_by_character");
    const copied = ask(`${sid}o3`);
    session({ id: `${sid}c`, contactId: `${id}c` });
    chat.pushChatMessage({ sessionId: `${sid}c`, role: "user", content: "", mediaType: "payment_request", mediaData: copied.mediaData });
    drop(copied); assert.equal(order(`${sid}o3`).paymentStatus, "payment_requested");
    ask(`${sid}o4`); await removeCharacterChatReferences(id);
    assert.equal(order(`${sid}o4`).paymentStatus, "payment_canceled", "刪角色也一樣");
});

test("群裡舊泡泡：照編號顯示現在的名字；刪掉的角色、路人、沒記編號的用存著的；存著的訊息不改", () => {
    session({ id: `${sid}n`, contactId: `group_n${sid}`, isGroup: true, groupName: "小隊", participantIds: [id] });
    const said = (senderCharacterId: string | undefined, senderName: string, over: object = {}) => chat.pushChatMessage({ sessionId: `${sid}n`, role: "assistant", content: "嗨", senderCharacterId, senderName, ...over });
    const [his, gone, extra, plain] = [said(id, "周遠"), said("不在了", "許和"), said("extra_1", "老闆"), said(undefined, "周遠")];
    const before = JSON.stringify(chat.loadChatMessages(`${sid}n`));
    saveCharacters(loadCharacters().map(item => item.id === id ? { ...item, name: "顧言" } : item));
    assert.deepEqual([his, gone, extra, plain].map(senderNameNow), ["顧言", "許和", "老闆", "周遠"]);
    assert.equal(JSON.stringify(chat.loadChatMessages(`${sid}n`)), before);
    const pay = { ...his, mediaType: "payment_request", mediaData: { amount: 5, status: "pending" } };
    const modal = mountFile("components/chat/message-bubble.tsx", "MediaDetailModal", { "@/lib/group-sender-name": { senderNameNow }, "@/lib/currency": currency });
    const text = JSON.stringify(modal.render({ msg: pay, userName: "小滿", onAccept() {}, onClose() {} }).map(node => node.props.children), (key, value) => key === "_owner" ? undefined : value);
    assert.ok(text.includes("顧言") && !text.includes("周遠"));
});
