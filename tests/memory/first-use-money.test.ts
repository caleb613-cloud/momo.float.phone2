// 紅包和轉帳：收回、退回、領取、退款各只生效一次（只動 App 裡的虛擬餘額）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { claimRedPacket, declineRedPacket, findGroupMoney, isMoneyOpen, parseMoneyInput, redPacketShare, retractMessage, settleTransfer } from "../../lib/chat-money";
import { loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions, type ChatMessage, type ChatSession } from "../../lib/chat-storage";
import { handleFollowUpMediaAction } from "../../lib/follow-up-service";
import { loadWalletState, payWithWalletBalance } from "../../lib/wallet-storage";

const { id } = newChar();
const session = { id: `s_${id}`, contactId: id, unreadCount: 0, isPinned: false, updatedAt: new Date().toISOString() } as ChatSession;
saveChatSessions([...loadChatSessions(), session]);
const balance = () => loadWalletState().balance;
const send = (mediaType: "red_packet" | "transfer", data: NonNullable<ChatMessage["mediaData"]>) => {
    const paid = payWithWalletBalance({ amount: data.amount!, title: "測試", detail: "測試", category: "測試" });
    return pushChatMessage({ sessionId: session.id, role: "user", content: "", mediaType, mediaData: { status: "pending", count: 1, ...data, walletTransactionId: paid.transaction!.id } });
};
const now = (m: ChatMessage) => loadChatMessages(session.id).find(item => item.id === m.id)!;

test("收回：錢退回餘額並說明，之後不能領；再收回一次不會多退", () => {
    const start = balance();
    const m = send("red_packet", { amount: 12.3 });
    assert.equal(balance(), start - 12.3);
    assert.match(retractMessage(m).note, /12\.30 元退回餘額/);
    assert.equal(balance(), start);
    assert.equal(claimRedPacket(m, "阿青"), null);
    retractMessage(m);
    assert.equal(balance(), start);
    const taken = send("transfer", { amount: 5 });
    settleTransfer(taken, true);
    assert.match(retractMessage(taken).note, /不會退回/);
    assert.equal(balance(), start - 5);
});

test("退回：拿著舊的那一則重複退，只退一次；追問那條路退回也會還錢", () => {
    const start = balance();
    const m = send("red_packet", { amount: 10 });
    assert.ok(declineRedPacket(m, "阿青"));
    assert.equal(declineRedPacket(m, "阿青"), null);
    assert.equal(balance(), start);
    const t = send("transfer", { amount: 20 });
    handleFollowUpMediaAction("decline_transfer", session.id, [t]);
    handleFollowUpMediaAction("decline_transfer", session.id, [t]);
    assert.equal(balance(), start);
    assert.equal(now(t).mediaData?.status, "declined");
});

test("拼手氣：每份不是負的，加起來等於原本的；不夠分的送不出去", () => {
    for (const [amount, count] of [[0.03, 3], [0.01, 3], [1, 7], [88.88, 5]] as const) for (const roll of [0, 0.5, 0.999]) {
        const data: NonNullable<ChatMessage["mediaData"]> = { amount, count, claimedBy: [], claimedAmounts: {} };
        for (let i = 0; i < count; i += 1) {
            const share = redPacketShare(data, () => roll);
            assert.ok(share >= 0, `${amount}/${count} 第 ${i + 1} 份 ${share}`);
            data.claimedBy!.push(`${i}`); data.claimedAmounts![`${i}`] = share;
        }
        assert.equal(Math.round(Object.values(data.claimedAmounts!).reduce((a, b) => a + b, 0) * 100), Math.round(amount * 100));
    }
    assert.match(parseMoneyInput("0.01", 3).error!, /不夠分成 3 份/);
    assert.equal(parseMoneyInput("0.03", 3).amount, 0.03);
});

test("群組退回：退過的人不能再領，別人照樣能領；大家都處理完，沒領走的退回去", () => {
    const start = balance();
    const m = send("red_packet", { amount: 9, count: 3 });
    assert.ok(declineRedPacket(m, "甲", 3));
    assert.equal(claimRedPacket(m, "甲"), null);
    const share = claimRedPacket(m, "乙", 3)!.share!;
    assert.equal(isMoneyOpen(now(m)), true);
    declineRedPacket(m, "丙", 3);
    assert.equal(now(m).mediaData?.status, "opened");
    assert.equal(Math.round(balance() * 100), Math.round((start - share) * 100));
});

test("群組紅包：先退後領、先領後退，剩下的都退回來；份數比人多也一樣", () => {
    for (const first of ["退", "領"]) {
        const start = balance();
        const m = send("red_packet", { amount: 10, count: 2 });
        if (first === "退") declineRedPacket(m, "甲", 2);
        const share = claimRedPacket(m, "乙", 2, () => 0.3)!.share!;
        if (first === "領") declineRedPacket(m, "甲", 2);
        assert.equal(share, 3);
        assert.equal(now(m).mediaData?.status, "opened", first);
        assert.equal(Math.round(balance() * 100), Math.round((start - 3) * 100), first);
    }
    const start = balance();
    const many = send("red_packet", { amount: 10, count: 5 });
    const got = claimRedPacket(many, "甲", 2)!.share! + claimRedPacket(many, "乙", 2)!.share!;
    assert.equal(now(many).mediaData?.status, "opened");
    assert.equal(Math.round(balance() * 100), Math.round((start - got) * 100));
});

test("群組先後轉給甲、乙：甲領的是自己那筆，乙的還在", () => {
    const to = (name: string) => send("transfer", { amount: 3, senderName: "小雨", recipientName: name });
    const first = to("甲"), second = to("乙");
    const find = (claimer: string) => findGroupMoney(loadChatMessages(session.id), "transfer", { claimer, owner: "小雨", senderOf: m => m.mediaData?.senderName || "小雨" });
    assert.equal(find("甲")?.id, first.id);
    settleTransfer(find("甲")!, true);
    assert.equal(find("甲"), undefined);
    assert.equal(find("乙")?.id, second.id);
    assert.equal(find("丙"), undefined);
});

test("金額：兩個小數點、超過兩位小數說原因，不會自己截斷", () => {
    for (const bad of ["12.3.4", "1..2", "12.345", "."]) assert.ok(!parseMoneyInput(bad).amount && parseMoneyInput(bad).error, bad);
    for (const [text, amount] of [["12.3", 12.3], ["12.", 12], [".5", 0.5], ["100", 100]] as const) assert.deepEqual(parseMoneyInput(text), { amount }, text);
    for (const text of ["", "0", "0."]) assert.deepEqual([parseMoneyInput(text).amount, parseMoneyInput(text).error], [0, undefined], "還沒打完不先說錯");
});
