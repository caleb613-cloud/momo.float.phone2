// 私聊的錢：看不懂的金額不送、收的是他看到的那一筆、代付只扣一次、看到多少就扣多少（只動 App 裡的虛擬餘額）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as money from "../../lib/chat-money";
import { deleteChatMessage, loadChatMessages, pushChatMessage, type ChatMessage } from "../../lib/chat-storage";
import { parseAndSaveResponse } from "../../lib/follow-up-service";
import { plainDigits } from "../../lib/number-draft";
import { seenByCloud } from "../../lib/push-outbox-client";
import { parseAIResponse } from "../../lib/rich-message-parser";
import * as shopping from "../../lib/shopping-payment-request";
import { createDefaultWalletState, loadWalletState, saveWalletState } from "../../lib/wallet-storage";
import { senderNameNow } from "../../lib/group-sender-name";
import { localFn } from "./helpers/local-fn";
import { localUi } from "./helpers/local-ui";

const BUBBLE = "components/chat/message-bubble.tsx";
const send = (sessionId: string, amount: number, over: Partial<ChatMessage> = {}) => pushChatMessage({ sessionId, role: "user", content: "", mediaType: "transfer", mediaData: { status: "pending", amount }, ...over });
const status = (m: ChatMessage) => loadChatMessages(m.sessionId).find(item => item.id === m.id)?.mediaData?.status;

test("金額欄：負數、寫錯的逗號、科學記號、夾了別的字都不送，也不湊成另一個數字", () => {
    const typed = (text: string, count = "") => {
        const sent: unknown[] = [];
        const show = localUi("components/chat/rich-input-modals.tsx", "RedPacketModal", { plainDigits, parseMoneyInput: money.parseMoneyInput, currencyIconFontRatio: () => 1, RoomSheet: "sheet" });
        const props = { mode: count ? "red_packet" : "transfer", isGroup: true, onClose() {}, onSend: (...args: unknown[]) => sent.push(count ? [args[0], args[2]] : args[0]) };
        show(props).find(n => n.props.placeholder === "0.00")!.props.onChange({ target: { value: text } });
        if (count) show(props).find(n => n.props.placeholder === "1")!.props.onChange({ target: { value: count } });
        const ui = show(props);
        ui.press(count ? "塞入紅包" : "確認轉帳");
        return sent.length ? sent[0] : ui.find(n => n.props.role === "alert")?.props.children;
    };
    for (const bad of ["-5", "－５", "1,5", "1e3", "12🍵34", "1,2345"]) assert.equal(typeof typed(bad), "string", bad);
    for (const [text, amount] of [["1,234.50", 1234.5], ["　１，２３４．５０ ", 1234.5], ["$100", 100], ["NT$100", 100], ["100元", 100], ["12.3", 12.3], [".5", 0.5]] as const) assert.equal(typed(text), amount, text);
    assert.deepEqual(typed("10", "3"), [10, 3]);
    assert.equal(typed("10", "-3"), "個數只能填整數");
    assert.equal(typed("10", "1.5"), "個數只能填整數");
});

test("背景回覆：等的時候收回了最近那筆，不改收更早的；同一輪收兩筆照樣都收", async () => {
    const { sid } = newChar();
    const first = send(sid, 300), latest = send(sid, 1);
    const seen = loadChatMessages(sid);
    money.retractMessage(latest);
    await parseAndSaveResponse("[接受轉帳]", sid, 0, undefined, seen, { silent: true });
    assert.equal(status(first), "pending");
    const third = send(sid, 2);
    await parseAndSaveResponse("[接受轉帳]\n[接受轉帳]", sid, 0, undefined, loadChatMessages(sid), { silent: true });
    assert.deepEqual([status(first), status(third)], ["received", "received"]);
});

test("以前就收回過的不會卡住後來的；刪掉最近那筆也不改收更早的", () => {
    const { sid } = newChar();
    const old = send(sid, 5);
    money.retractMessage(send(sid, 6));
    assert.equal(money.findSeenMoney(loadChatMessages(sid), sid, "transfer")?.id, old.id);
    const latest = send(sid, 7), seen = loadChatMessages(sid);
    deleteChatMessage(latest.id);
    assert.equal(money.findSeenMoney(seen, sid, "transfer"), undefined);
});

test("聊天室裡的回覆：只收送出請求時看得到的那筆，之後才傳的不收", () => {
    const { id, sid } = newChar();
    const act = (type: string, seen: ChatMessage[]) => localFn("components/chat/chat-room.tsx", "handleAIMediaAction", {
        ...money, messages: [], session: { id: sid, contactId: id }, setMessages() {}, recordCharMoneyAction() {}, pushChatMessage, buildAssistantActionEditMeta: () => ({}),
    })(type, "阿澈", "小晴", seen);
    const first = send(sid, 1), seen = loadChatMessages(sid), later = send(sid, 300);
    act("accept_transfer", seen);
    assert.deepEqual([status(first), status(later)], ["received", "pending"]);
    act("accept_transfer", seen);
    assert.equal(status(later), "pending");
    act("decline_transfer", loadChatMessages(sid));
    assert.equal(status(later), "declined");
});

test("群組：看到的那筆收回了就不動；好幾個人領同一包照樣各領各的；代付也認收回", () => {
    const { sid } = newChar();
    const who = (claimer: string) => ({ claimer, senderOf: (m: ChatMessage) => m.senderName ?? "小晴" });
    const older = send(sid, 9), latest = send(sid, 8), seen = loadChatMessages(sid);
    money.retractMessage(latest);
    assert.equal(money.findGroupMoney(seen, "transfer", who("周遠")), undefined);
    assert.equal(money.findGroupMoney(loadChatMessages(sid), "transfer", who("周遠"))?.id, older.id);
    const packet = send(sid, 10, { mediaType: "red_packet", mediaData: { status: "pending", amount: 10, count: 2 } }), before = loadChatMessages(sid);
    for (const name of ["周遠", "林澄"]) money.claimRedPacket(money.findGroupMoney(before, "red_packet", who(name))!, name, 2);
    assert.equal(status(packet), "opened");
    assert.equal(money.findGroupMoney(before, "red_packet", who("許和")), undefined);
    const bill = send(sid, 3, { mediaType: "payment_request" });
    money.retractMessage(bill);
    assert.equal(money.findGroupMoney(loadChatMessages(sid), "payment_request", who("周遠")), undefined);
});

test("雲端先寫好的回覆：之後才傳的轉帳不算他看過的；時間看不懂就照原本", () => {
    const { sid } = newChar();
    send(sid, 1, { createdAt: "2026-01-01T00:00:00.000Z" });
    send(sid, 2, { createdAt: "2026-01-01T00:10:00.000Z" });
    const all = loadChatMessages(sid);
    assert.deepEqual(seenByCloud(all, "2026-01-01T00:05:00+00:00").map(m => m.mediaData?.amount), [1]);
    assert.equal(seenByCloud(all, "").length, 2);
});

function bill(raw = "[代付請求:25:茶]") {
    const { sid } = newChar();
    saveWalletState({ ...createDefaultWalletState(), balance: 100, transactions: [] });
    const msg = pushChatMessage({ ...parseAIResponse(raw, []).parts[0], sessionId: sid, role: "assistant" });
    let told = 0;
    const amountText = localFn(BUBBLE, "amountText", { formatShoppingPaymentAmountForHistory: shopping.formatShoppingPaymentAmountForHistory });
    const open = () => localUi(BUBBLE, "MediaDetailModal", { ...money, ...shopping, senderNameNow, amountText, useMoneySymbol: () => "$", Gift: "i", ArrowLeftRight: "i", ReceiptText: "i" });
    const props = { msg, userName: "小晴", onClose() {}, onAccept: () => { told += 1; } };
    return { msg, props, open, state: () => { const w = loadWalletState(); return [w.balance, w.transactions.length, status(msg), told]; } };
}

test("代付：兩個舊畫面各按一次只扣一次；付過的不會再變成拒絕；拒絕過的不能再付", () => {
    const b = bill(), one = b.open()(b.props), two = b.open()(b.props);
    one.press("幫TA代付"); two.press("幫TA代付"); two.press("拒絕");
    assert.deepEqual(b.state(), [75, 1, "paid", 1]);
    const c = bill(), left = c.open()(c.props), right = c.open()(c.props);
    left.press("拒絕"); right.press("幫TA代付");
    assert.deepEqual(c.state(), [100, 0, "declined", 1]);
});

test("代付：訊息刪掉或收回後，舊畫面不能再扣；餘額不夠什麼都不變", () => {
    const b = bill(), ui = b.open()(b.props);
    deleteChatMessage(b.msg.id); ui.press("幫TA代付");
    assert.deepEqual(b.state(), [100, 0, undefined, 0]);
    const c = bill(), old = c.open()(c.props);
    money.retractMessage(c.msg); old.press("幫TA代付");
    assert.deepEqual(c.state(), [100, 0, "pending", 0]);
    const d = bill("[代付請求:101:茶]"), show = d.open();
    show(d.props).press("幫TA代付");
    assert.match(show(d.props).text, /餘額不足/);
    assert.deepEqual(d.state(), [100, 0, "pending", 0]);
});

test("代付：看到的金額就是扣的金額", () => {
    for (const [raw, shown] of [["2.675", "2.68"], ["1.005", "1.01"], ["25", "25.00"]] as const) {
        const b = bill(`[代付請求:${raw}:茶]`), ui = b.open()(b.props);
        assert.ok(ui.text.startsWith(`$${shown}`), ui.text);
        ui.press("幫TA代付");
        assert.equal((-loadWalletState().transactions[0].amount).toFixed(2), shown);
    }
});
