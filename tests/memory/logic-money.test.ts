import test from "node:test";
import assert from "node:assert/strict";
import { newChar } from "./helpers/memory-kit";
import { kvGet, kvSet } from "../../lib/kv-db";
import { LEDGER_KEY, isRecapStale, loadLedger, saveLedger, summarizeMonth, LEDGER_RECAPS_KEY, type LedgerEntry } from "../../lib/ledger";
import { readBudget, readMoney } from "../../lib/number-draft";
import { adjustWalletCardAccount, creditWalletBalance, loadWalletState, payWithWalletBalance, saveWalletState, transferCardToWalletBalance, transferWalletBalanceToCard } from "../../lib/wallet-storage";
import { UNREADABLE_SAVES_KEY } from "../../lib/keep-unreadable";
import { deleteChatMessagesByIds, loadChatMessages, pushChatMessage } from "../../lib/chat-storage";
import { claimRedPacket, declineRedPacket, parseMoneyInput, retractMessage, settleTransfer } from "../../lib/chat-money";
import { displayShoppingAmount, shoppingAmountOf, shoppingQuantityOf, shoppingTotal } from "../../lib/shopping-price-display";
import { buildShoppingPaymentRequestItems, formatShoppingPaymentAmountForHistory } from "../../lib/shopping-payment-request";
import { parseMoneyLabel } from "../../lib/checkphone-money";

const entry = (id: string, amount: number, date = "2026-12-05"): LedgerEntry => ({ id, type: "expense", amount, category: "餐飲", note: "", date });
const balance = () => loadWalletState().balance;

test("記帳：看不懂的預算不當成取消，太大的數字不收", () => {
    assert.equal(readBudget("2,000"), 2000);
    assert.equal(readBudget("兩千"), null);
    assert.equal(readBudget(""), 0);
    const huge = "1" + "0".repeat(307);
    assert.equal(readBudget(huge), null);
    assert.ok(readMoney(huge).error);
    assert.ok(readMoney("0.001").error);
    assert.deepEqual(readMoney("1,200"), { amount: 1200 });
});

test("記帳：0.1 加 0.2 剛好是 0.3；同一天後記的在上面；原本的清單不動", () => {
    const entries = [entry("a", 0.1), entry("b", 0.2), entry("c", 5, "2026-12-01")];
    const month = summarizeMonth(entries, "2026-12");
    assert.equal(month.spent, 5.3);
    assert.equal(summarizeMonth(entries.slice(0, 2), "2026-12").spent, 0.3);
    assert.deepEqual(month.list.map(e => e.id), ["b", "a", "c"]);
    assert.deepEqual(entries.map(e => e.id), ["a", "b", "c"]);
});

test("記帳：以前的回顧帶著浮點尾數，不算帳改過", () => {
    const summary = summarizeMonth([entry("a", 0.1), entry("b", 0.2)], "2026-12");
    kvSet(LEDGER_RECAPS_KEY, JSON.stringify({ "2026-12|c1": { text: "x", at: "", facts: "2026-12 本月支出 0.30000000000000004，收入 0，預算 未設定。各分類：餐飲 0.30000000000000004。" } }));
    assert.equal(isRecapStale("2026-12", "c1", summary, 0), false);
    assert.equal(isRecapStale("2026-12", "c1", summarizeMonth([entry("a", 9)], "2026-12"), 0), true);
});

test("記帳：超過兩萬筆一筆都不丟；讀不懂的那筆存檔後還在", () => {
    const many = Array.from({ length: 20001 }, (_, i) => entry(String(i), 1));
    saveLedger({ entries: many, budget: 0 });
    assert.equal(loadLedger().entries.length, 20001);
    const odd = { id: "odd", amount: "三百", date: "2026-12-01" };
    kvSet(LEDGER_KEY, JSON.stringify({ entries: [entry("ok", 5), odd], budget: 100 }));
    const data = loadLedger();
    assert.deepEqual(data.entries.map(e => e.id), ["ok"]);
    saveLedger({ ...data, entries: [...data.entries, entry("new", 7)] });
    saveLedger(loadLedger());
    const raw = JSON.parse(kvGet(LEDGER_KEY)!).entries;
    assert.deepEqual(raw.filter((e: { id: string }) => e.id === "odd"), [odd], "原樣留著，也不會越存越多");
    assert.equal(raw.length, 3);
});

test("整份存檔讀不懂：原文另外留一份，不會被預設值蓋掉就沒了", () => {
    const keep = loadWalletState();
    kvSet("ai_phone_wallet_state_v1", "{壞掉");
    loadWalletState();
    assert.equal(JSON.parse(kvGet(UNREADABLE_SAVES_KEY)!)["ai_phone_wallet_state_v1"], "{壞掉");
    saveWalletState(keep);
});

test("錢包：大到存不下的入帳、轉帳都不成功，餘額不動", () => {
    const before = balance();
    assert.equal(creditWalletBalance(1e307, "t", "t").ok, false);
    assert.equal(balance(), before);
    assert.equal(creditWalletBalance(0.01, "t", "t").ok, true);
    assert.equal(balance(), Math.round((before + 0.01) * 100) / 100);
    const card = loadWalletState().cards[0].id;
    assert.equal(adjustWalletCardAccount(card, 1e307, "in").ok, false);
    assert.equal(adjustWalletCardAccount(card, 500, "in").ok, true);
    assert.equal(transferCardToWalletBalance(card, 200).ok, true);
    assert.equal(transferWalletBalanceToCard(card, 100).ok, true);
    assert.equal(loadWalletState().cards[0].balance, 400);
    assert.equal(balance(), Math.round((before + 100.01) * 100) / 100);
    assert.ok(parseMoneyInput("1" + "0".repeat(307)).error);
    assert.equal(parseMoneyInput("1200").amount, 1200);
});

function send(mediaType: "transfer" | "red_packet") {
    const { sid } = newChar();
    const paid = payWithWalletBalance({ title: "t", amount: 5, detail: "t", category: "t" });
    return pushChatMessage({ sessionId: sid, content: "", role: "user", mediaType, mediaData: { amount: 5, status: "pending", count: 1, walletTransactionId: paid.transaction!.id } });
}

test("轉帳、紅包：退過又刪掉的，拿舊的那則再按一次不會多退", () => {
    for (const kind of ["transfer", "red_packet"] as const) {
        const start = balance(), m = send(kind);
        assert.equal(balance(), start - 5);
        assert.ok(kind === "transfer" ? settleTransfer(m, false) : declineRedPacket(m, "阿澈"));
        assert.equal(balance(), start);
        deleteChatMessagesByIds(m.sessionId, [m.id]);
        assert.equal(loadChatMessages(m.sessionId).length, 0);
        retractMessage(m);
        assert.equal(settleTransfer(m, false), null);
        assert.equal(declineRedPacket(m, "阿澈"), null);
        assert.equal(claimRedPacket(m, "阿澈"), null);
        assert.equal(balance(), start);
    }
});

test("轉帳：沒刪掉的照舊收回一次、退一次", () => {
    const start = balance(), m = send("transfer");
    retractMessage(m);
    assert.equal(balance(), start);
    retractMessage(m);
    assert.equal(balance(), start);
});

test("購物：省略 0、全形、逗號的標價都讀對；No.50 不會變成 0.5", () => {
    const cases: Array<[string, number]> = [["NT$.50", 0.5], ["¥０．５", 0.5], ["NT$１２３", 123], [" NT$ 1,234.50 ", 1234.5], ["0", 0], ["Rs.50", 50], ["$12.5", 12.5], ["免費", 0]];
    for (const [label, want] of cases) assert.equal(shoppingAmountOf(label), want, label);
    const counts: Array<[string | undefined, number]> = [["x2", 2], ["x0", 0], ["ｘ３", 3], ["x-5", 1], [undefined, 1], ["3 件", 3], ["一件", 1]];
    for (const [label, want] of counts) assert.equal(shoppingQuantityOf(label), want, String(label));
});

test("購物：合計、畫面、扣款、代付紀錄是同一個數字", () => {
    const total = shoppingTotal([{ priceLabel: "$1.005", quantityLabel: "x1" }]);
    const start = balance();
    payWithWalletBalance({ title: "t", amount: total, detail: "t", category: "t" });
    assert.equal(Math.round((start - balance()) * 100) / 100, total);
    assert.equal(displayShoppingAmount(1.005), `NT$${formatShoppingPaymentAmountForHistory(1.005)}`.replace(/\.00$/, ""));
    assert.equal(shoppingTotal([{ priceLabel: "$0.1", quantityLabel: "x3" }]), 0.3);
    assert.equal(buildShoppingPaymentRequestItems([{ title: "a", detail: "b", priceLabel: "$1", quantityLabel: "x0" } as never])[0].quantityLabel, "x1");
});

test("查手機的金額：全形、省略 0 也讀得懂", () => {
    const cases: Array<[string, number]> = [["－＄１２３", -123], ["- $32", -32], ["NT$ -1,200", -1200], ["+NT$3.2 萬", 32000], ["$.50", 0.5], ["$32 3 筆", 32], ["沒有", 0]];
    for (const [label, want] of cases) assert.equal(parseMoneyLabel(label), want, label);
});
