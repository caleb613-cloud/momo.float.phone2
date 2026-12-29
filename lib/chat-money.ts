// 聊天裡的紅包和轉帳：收下、退回、收回、退款各只生效一次。
// 一律先讀存著的那一則再決定：畫面手上的可能是舊的，照舊的做會重複退款。
import { loadChatMessages, loadChatSessions, retractChatMessage, updateMessageMediaData, type ChatMessage } from "./chat-storage";
import { clipText } from "./clip-text";
import { MONEY_HINT, MONEY_MAX, MONEY_TOO_BIG, plainDigits, readNumber, roundMoney } from "./number-draft";
import { cancelShoppingPaymentRequest } from "./shopping-payment-request";
import { creditWalletBalance, findSettledOrder, payWithWalletBalance } from "./wallet-storage";

type MoneyData = NonNullable<ChatMessage["mediaData"]>;
export type MoneyKind = "red_packet" | "transfer" | "payment_request";

const cents = (value: unknown) => { const n = Number(value ?? 0); return Number.isFinite(n) ? Math.max(0, Math.round(roundMoney(n) * 100)) : 0; };
const claimedCents = (data: MoneyData | undefined) => Object.values(data?.claimedAmounts ?? {}).reduce((sum, value) => sum + cents(value), 0);
const isMoney = (m: ChatMessage) => m.mediaType === "red_packet" || m.mediaType === "transfer";
/** 存著的那一則；已經刪掉就沒有，錢也不再動 */
const fresh = (m: ChatMessage) => loadChatMessages(m.sessionId).find(item => item.id === m.id);

/** 還等著人收：收回、收完、退掉的都不算 */
export function isMoneyOpen(m: ChatMessage): boolean {
    return !m.isRetracted && m.mediaData?.status === "pending" && (m.mediaData.claimedBy?.length ?? 0) < Math.max(1, m.mediaData.count ?? 1);
}

/** 金額欄：讀不懂就說原因，不自己截斷，也不把負號、逗號、字母拿掉湊成另一個數字；前後的幣別（$、NT$、元）可以有 */
export function parseMoneyInput(text: string, count = 1): { amount: number; error?: string } {
    const typed = plainDigits(text).replace(/^[A-Z]{0,3}\p{Sc}/iu, "").replace(/[元圓塊]$/, "");
    if (!typed) return { amount: 0 };
    if ((typed.match(/\./g)?.length ?? 0) > 1 || typed === ".") return { amount: 0, error: "金額只能有一個小數點" };
    if (readNumber(typed) === null) return { amount: 0, error: MONEY_HINT };
    if (typed.startsWith("-")) return { amount: 0, error: "金額要大於 0" };
    const value = typed.replace(/[+,]/g, "");
    if (/\.\d{3,}$/.test(value)) return { amount: 0, error: "金額最多到小數第二位" };
    const total = cents(value);
    if (Number(value) > MONEY_MAX) return { amount: 0, error: MONEY_TOO_BIG };
    if (total <= 0) return { amount: 0, error: Number(value) === 0 && !/\.\d\d$/.test(value) ? undefined : "金額要大於 0" };
    if (total < count) return { amount: 0, error: `不夠分成 ${count} 份，每份至少 0.01` };
    return { amount: total / 100 };
}

/** 拼手氣：每份不會是負的，最後一個人拿剩下的，加起來等於原本的金額 */
export function redPacketShare(data: MoneyData | undefined, random: () => number = Math.random): number {
    const left = Math.max(0, cents(data?.amount) - claimedCents(data));
    const people = Math.max(1, data?.count ?? 1) - (data?.claimedBy?.length ?? 0);
    if (people <= 1) return left / 100;
    const most = Math.max(0, left - (people - 1));
    return Math.min(most, Math.max(1, Math.round(random() * (left / people) * 2))) / 100;
}

/** 退回餘額時存不進去（餘額太大）：不能當成退好了 */
export const REFUND_STUCK = "餘額太大，這筆退不回去，先保留原樣";

/** 把沒被領走的退回餘額；同一則、同一筆扣款只退一次。stuck：該退但沒退成 */
function refundRest(m: ChatMessage, data: MoneyData, reason: string): { data: MoneyData; refunded: number; stuck?: true } {
    const rest = cents(data.amount) - claimedCents(data);
    if (m.role !== "user" || !data.walletTransactionId || data.walletRefundTransactionId || rest <= 0) return { data, refunded: 0 };
    // 匯入的複本帶著同一筆扣款：另一則已經退過就不再退
    const debt = `refund:${data.walletTransactionId}`, paid = findSettledOrder(debt);
    if (paid) return { data: { ...data, walletRefundTransactionId: paid }, refunded: 0 };
    const result = creditWalletBalance(rest / 100, reason, `${reason}：${data.label || m.content || "聊天款項"}`, "聊天退款", debt);
    return result.ok && result.transaction ? { data: { ...data, walletRefundTransactionId: result.transaction.id }, refunded: rest / 100 } : { data, refunded: 0, stuck: true };
}

export type MoneyChange = { data: MoneyData; share?: number };

/** 退錢沒退成：狀態留在還沒結束，之後收回就會再退一次 */
function endWithRefund(m: ChatMessage, before: MoneyData, ended: MoneyData, reason: string): MoneyData {
    const back = refundRest(m, ended, reason);
    return back.stuck ? { ...ended, status: before.status } : back.data;
}
/** 這個人碰過這包了；編號（id）在就認編號，改名也算同一個人 */
const touched = (data: MoneyData, name: string, id?: string) => Boolean(data.claimedBy?.includes(name) || data.declinedBy?.includes(name) || (id && data.handledIds?.includes(id)));

/** 領紅包。name 是領的人、id 是他的編號；已經領過、退過、領完、收回的回 null。能領的人（eligible）都處理完了就結束，沒領走的退回去 */
export function claimRedPacket(message: ChatMessage, name: string, eligible = 1, random?: () => number, id?: string): MoneyChange | null {
    const m = fresh(message), data = m?.mediaData;
    // 0 元的（以前存下來的）沒有東西可領，不說領到了
    if (!m || !data || !isMoneyOpen(m) || touched(data, name, id) || cents(data.amount) <= 0) return null;
    const share = redPacketShare(data, random);
    const claimedBy = [...(data.claimedBy ?? []), name];
    let next: MoneyData = { ...data, claimedBy, ...(id ? { handledIds: [...(data.handledIds ?? []), id] } : {}), claimedAmounts: { ...data.claimedAmounts, [name]: share }, status: claimedBy.length >= Math.max(1, data.count ?? 1) ? "opened" : "pending" };
    if (next.status === "pending" && claimedBy.length + (data.declinedBy?.length ?? 0) >= eligible) next = endWithRefund(m, data, { ...next, status: "opened" }, "紅包退回");
    updateMessageMediaData(m.id, next);
    return { data: next, share };
}

/** 退回紅包。群裡一個人退回只代表他不領；能領的人（eligible）都處理完了才結束，沒領走的退回去 */
export function declineRedPacket(message: ChatMessage, name: string, eligible = 1, id?: string): MoneyChange | null {
    const m = fresh(message), data = m?.mediaData;
    if (!m || !data || !isMoneyOpen(m) || touched(data, name, id)) return null;
    const declinedBy = [...(data.declinedBy ?? []), name];
    const claimed = data.claimedBy?.length ?? 0;
    let next: MoneyData = { ...data, declinedBy, ...(id ? { handledIds: [...(data.handledIds ?? []), id] } : {}) };
    if (claimed + declinedBy.length >= eligible) next = endWithRefund(m, data, { ...next, status: claimed ? "opened" : "declined" }, "紅包退回");
    updateMessageMediaData(m.id, next);
    return { data: next };
}

/** 收下或退回轉帳；已經處理過的、退不回餘額的回 null，狀態不動，可以再試 */
export function settleTransfer(message: ChatMessage, accept: boolean): MoneyChange | null {
    const m = fresh(message), data = m?.mediaData;
    if (!m || !data || !isMoneyOpen(m)) return null;
    // 以前存下來的 0 元、不到一分的：收了也不會入帳，就不說收下
    if (accept && cents(data.amount) <= 0) return null;
    const back = accept ? null : refundRest(m, { ...data, status: "declined" }, "轉帳退回");
    if (back?.stuck) return null;
    const next: MoneyData = back ? back.data : { ...data, status: "received" };
    updateMessageMediaData(m.id, next);
    return { data: next };
}

/** 這是哪一次代付請求：有訂單認訂單；他自己開口的認開口的時間、金額和東西，匯入的複本也對得上 */
function paymentRequestOrder(data: MoneyData, amount: number): string | undefined {
    if (data.shoppingOrderId) return data.shoppingOrderId;
    return data.paymentRequestedAt ? `payreq:${data.paymentRequestedAt}|${amount}|${clipText(data.paymentRequestItemsText ?? "", 60)}` : undefined;
}

/**
 * 妳替他代付或拒絕；已經付過、拒絕過、收回、刪掉的回 null，不再扣。
 * 餘額不夠或金額不對時什麼都不改，error 是要跟使用者說的話
 */
export function settlePaymentRequest(message: ChatMessage, accept: boolean, payerName: string, detail = ""): MoneyChange | { error: string } | null {
    const m = fresh(message), data = m?.mediaData;
    if (!m || !data || m.mediaType !== "payment_request" || !isMoneyOpen(m)) return null;
    let next: MoneyData = { ...data, status: "declined", paymentResolvedAt: new Date().toISOString(), paymentPayerName: payerName };
    if (accept) {
        const amount = cents(data.amount ?? data.paymentRequestAmountLabel) / 100;
        if (amount <= 0) return { error: "金額無效，無法代付。" };
        const order = paymentRequestOrder(data, amount);
        // 同一次請求的另一則（匯入的複本）已經付過：沿用那筆，不再扣
        let paid = order ? findSettledOrder(order) : undefined;
        if (!paid) {
            const result = payWithWalletBalance({ amount, title: "代付", detail, category: "代付", relatedOrderId: order });
            if (!result.ok || !result.transaction) return { error: result.error ?? "餘額不足，無法代付。" };
            paid = result.transaction.id;
        }
        next = { ...next, status: "paid", paymentWalletTransactionId: paid };
    }
    updateMessageMediaData(m.id, next);
    return { data: next };
}

/** 他退回之後問：能領的人（eligible）都處理完了、該結束卻還開著，就是錢沒退成 */
export function isRefundStuck(message: ChatMessage, eligible = 1): boolean {
    const m = fresh(message), data = m?.mediaData;
    return Boolean(m && data && isMoneyOpen(m) && (m.mediaType === "transfer" || (data.claimedBy?.length ?? 0) + (data.declinedBy?.length ?? 0) >= eligible));
}

/** 收回訊息；紅包和轉帳還沒被領走的退回餘額。note 是要跟使用者說的話；kept：錢退不回去，這則先不收回 */
export function retractMessage(message: ChatMessage, options?: Parameters<typeof retractChatMessage>[1]): { data: ChatMessage["mediaData"]; note: string; kept?: true } {
    const m = fresh(message);
    if (!m) return { data: message.mediaData, note: "" };
    let data = m.mediaData, note = "";
    if (isMoney(m) && m.role === "user" && data && !m.isRetracted) {
        const what = m.mediaType === "red_packet" ? "紅包" : "轉帳";
        if (isMoneyOpen(m)) {
            const back = refundRest(m, { ...data, status: "canceled" }, `${what}收回`);
            if (back.stuck) return { data, note: REFUND_STUCK, kept: true };
            data = back.data;
            updateMessageMediaData(m.id, data);
            note = claimedCents(data) > 0 && back.refunded ? `已收回，沒領走的 ${back.refunded.toFixed(2)} 元退回餘額` : back.refunded ? `已收回，${back.refunded.toFixed(2)} 元退回餘額` : "";
        } else if (data.status === "opened" || data.status === "received") note = `已收回訊息，${what}已經被收下，錢不會退回`;
    }
    if (m.mediaType === "payment_request" && m.role === "user" && isMoneyOpen(m)) cancelShoppingPaymentRequest({ orderId: data?.shoppingOrderId, requestId: data?.paymentRequestId });
    retractChatMessage(m.id, options);
    return { data, note };
}

/**
 * 她傳的紅包、轉帳還沒人收就整則刪掉（刪除、刪除以下、重試換掉、清空）：以後沒有人收得到，剩下的退回餘額，跟收回一樣。
 * 還沒回的代付請求也一樣：他看不到了，那筆訂單不用一直等。
 * 刪完再呼叫，gone 是剛刪掉的那幾則；還在的、別處還有同一筆（匯入的複本）的不動。回退了多少
 */
export function refundDeletedMoney(gone: readonly ChatMessage[]): number {
    const pending = gone.filter(m => m.role === "user" && isMoneyOpen(m));
    const open = pending.filter(m => isMoney(m) && m.mediaData?.walletTransactionId);
    const asked = pending.filter(m => m.mediaType === "payment_request" && m.mediaData?.shoppingOrderId && m.mediaData.paymentRequestId);
    if (!open.length && !asked.length) return 0;
    const left = loadChatSessions().flatMap(session => loadChatMessages(session.id));
    const kept = new Set(left.map(m => m.id)), held = new Set(left.map(m => m.mediaData?.walletTransactionId)), waiting = new Set(left.map(m => m.mediaData?.paymentRequestId));
    for (const { id, mediaData } of asked) if (!kept.has(id) && !waiting.has(mediaData!.paymentRequestId)) cancelShoppingPaymentRequest({ orderId: mediaData!.shoppingOrderId, requestId: mediaData!.paymentRequestId });
    return roundMoney(open.filter(m => !kept.has(m.id) && !held.has(m.mediaData!.walletTransactionId))
        .reduce((sum, m) => sum + refundRest(m, m.mediaData!, m.mediaType === "red_packet" ? "紅包退回" : "轉帳退回").refunded, 0));
}

/**
 * 他回的「收下／退回」說的是哪一筆：seen 是送出請求當時他看得到的，挑那時還等著收的最近一筆。
 * 那一筆等回覆時收回或刪掉了就不動，不換成別筆；這輪已經處理過的才輪到再前面那筆。回現在存著的那一則
 */
export function findSeenMoney(seen: readonly ChatMessage[], sessionId: string, kind: MoneyKind): ChatMessage | undefined {
    return firstStillOpen(seen.filter(m => m.role === "user" && m.mediaType === kind && isMoneyOpen(m)), sessionId, isMoneyOpen);
}

function firstStillOpen(candidates: ChatMessage[], sessionId: string, fits: (m: ChatMessage) => boolean): ChatMessage | undefined {
    const now = new Map(loadChatMessages(sessionId).map(m => [m.id, m]));
    for (const m of [...candidates].reverse()) {
        const current = now.get(m.id);
        if (!current || current.isRetracted) return undefined;
        if (fits(current)) return current;
    }
    return undefined;
}

/** 群組裡他要處理的是哪一筆：發的人、收的人都要對得上，指名給他的優先，再來才是最近的一筆。messages 是他看得到的，處理到哪裡看現在存著的 */
export function findGroupMoney(messages: readonly ChatMessage[], kind: MoneyKind, who: { claimer: string; /** 他的編號；同名分不出是哪一位時給空字串，指名給人的就不選 */ claimerId?: string; owner?: string; senderOf: (m: ChatMessage) => string }): ChatMessage | undefined {
    // 有記編號的照編號認：改了名字還是他，同名的別人不是他
    const forHim = (m: ChatMessage) => m.mediaData?.recipientId && who.claimerId !== undefined ? m.mediaData.recipientId === who.claimerId : m.mediaData?.recipientName === who.claimer;
    const fits = (m: ChatMessage) => m.mediaType === kind && isMoneyOpen(m)
        && !touched(m.mediaData ?? {}, who.claimer, who.claimerId)
        && who.senderOf(m) !== who.claimer && (!who.owner || who.senderOf(m) === who.owner)
        && (kind !== "transfer" || (!m.mediaData?.recipientName && !m.mediaData?.recipientId) || forHim(m));
    const open = messages.filter(fits), named = open.filter(forHim);
    return open.length ? firstStillOpen([...open.filter(m => !named.includes(m)), ...named], open[0].sessionId, fits) : undefined;
}
