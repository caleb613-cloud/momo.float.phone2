import { currentDefaultName } from "./old-default-names";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { roundMoney } from "./number-draft";
import { clipText } from "./clip-text";
import { keepUnreadableSave } from "./keep-unreadable";
import { formatCurrencyAmount, resolveUserCurrency, type CurrencyInfo } from "./currency";
import type { WalletAccountType, WalletCard, WalletPaymentInput, WalletPaymentResult, WalletState, WalletTransaction } from "./wallet-types";

const WALLET_STATE_KEY = "ai_phone_wallet_state_v1";
const LEGACY_DEFAULT_WALLET_CARD_ID = "wallet_default_balance_card";
const DEFAULT_WALLET_BANK_CARD_ID = "wallet_default_bank_card";
const DEFAULT_WALLET_BALANCE = 10000;

export const WALLET_BALANCE_ACCOUNT_ID = "wallet_balance_account";
export const WALLET_UPDATED_EVENT = "wallet-state-updated";

registerKvMigration(WALLET_STATE_KEY);

function cleanText(value: unknown, maxLength: number): string {
  return clipText(String(value ?? "").replace(/\u0000/g, "").trim(), maxLength);
}

/** 存著的金額；逗號位置不對的（1,2,3）不猜，算讀不懂 */
function readStoredMoney(value: unknown): number {
  if (typeof value === "number") return value;
  const text = String(value ?? "").replace(/[¥￥元\s]/g, "");
  return text.includes(",") && !/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d*)?$/.test(text) ? Number.NaN : Number(text.replace(/,/g, ""));
}
/** 有寫字、但不是看得懂的金額 */
const isGarbledMoney = (value: unknown): boolean => typeof value === "string" && !Number.isFinite(readStoredMoney(value));

function normalizeMoney(value: unknown): number {
  const amount = readStoredMoney(value);
  // 換成分會變無限大的也不收，不然存回來是 0
  if (!Number.isFinite(amount * 100)) return 0;
  return Math.max(0, roundMoney(amount));
}

function normalizeSignedMoney(value: unknown): number {
  const amount = readStoredMoney(value);
  // 換成分會變無限大的也不收，不然存回來是 0
  if (!Number.isFinite(amount * 100)) return 0;
  return roundMoney(amount);
}

function generateWalletId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function isBalanceAccountId(accountId: string | undefined): boolean {
  return !accountId || accountId === WALLET_BALANCE_ACCOUNT_ID || accountId === LEGACY_DEFAULT_WALLET_CARD_ID;
}

function getAccountType(accountId: string): WalletAccountType {
  return isBalanceAccountId(accountId) ? "balance" : "card";
}

function createDefaultWalletCard(now = new Date().toISOString()): WalletCard {
  return {
    id: DEFAULT_WALLET_BANK_CARD_ID,
    title: "儲蓄卡",
    bankLabel: "CHAT WALLET",
    maskedNumber: "**** **** **** 0214",
    cardStyle: "graphite",
    balance: 0,
    note: "系統自動建立的預設銀行卡",
    accentLabel: "儲蓄",
    isDefault: true,
    createdAt: now,
    updatedAt: now,
  };
}

function normalizeCard(value: unknown): WalletCard | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = cleanText(record.id, 120);
  const title = cleanText(record.title, 80);
  if (!id || !title) return null;
  // 只改系統自己開的那張舊名字，她自己取一樣的名字照留
  const normalizedTitle = title === "備用餘額卡" && id === DEFAULT_WALLET_BANK_CARD_ID ? "儲蓄卡" : currentDefaultName(title);
  const rawStyle = cleanText(record.cardStyle, 40);
  const cardStyle = rawStyle === "graphite" || rawStyle === "silver" ? rawStyle : "obsidian";
  const now = new Date().toISOString();
  return {
    id,
    title: normalizedTitle,
    bankLabel: cleanText(record.bankLabel, 80) || "CHAT WALLET",
    maskedNumber: cleanText(record.maskedNumber, 40) || "**** **** **** 0000",
    cardStyle,
    balance: normalizeMoney(record.balance),
    note: currentDefaultName(cleanText(record.note, 240)),
    accentLabel: currentDefaultName(cleanText(record.accentLabel, 24)) || "儲蓄",
    isDefault: record.isDefault === true,
    createdAt: cleanText(record.createdAt, 80) || now,
    updatedAt: cleanText(record.updatedAt, 80) || now,
  };
}

function normalizeTransaction(value: unknown): WalletTransaction | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = cleanText(record.id, 120);
  const rawCardId = cleanText(record.cardId, 120);
  const cardId = rawCardId === LEGACY_DEFAULT_WALLET_CARD_ID ? WALLET_BALANCE_ACCOUNT_ID : rawCardId;
  // 以前有存成空白標題的：錢已經動過，明細不能不見
  const title = currentDefaultName(cleanText(record.title, 120)) || "交易";
  const rawKind = cleanText(record.kind, 40);
  const kind = rawKind === "payment" || rawKind === "adjustment" || rawKind === "transfer_out" || rawKind === "refund"
    ? rawKind
    : "transfer_in";
  if (!id || !cardId) return null;
  const rawAccountType = cleanText(record.accountType, 40);
  return {
    id,
    cardId,
    accountType: rawAccountType === "card" || rawAccountType === "balance" ? rawAccountType : getAccountType(cardId),
    title,
    amount: normalizeSignedMoney(record.amount),
    kind,
    category: currentDefaultName(cleanText(record.category, 80)) || "餘額",
    createdAt: cleanText(record.createdAt, 80),
    detail: currentDefaultName(cleanText(record.detail, 400)),
    balanceAfter: normalizeMoney(record.balanceAfter),
    relatedOrderId: cleanText(record.relatedOrderId, 120) || undefined,
  };
}

const TRANSACTIONS_MAX = 300;
/** 退款、代付：同一個編號只能動一次錢 */
const isOnceOnly = (item: WalletTransaction) => Boolean(item.relatedOrderId) && (item.relatedOrderId!.startsWith("refund:") || (item.kind === "payment" && item.category === "代付"));

/** 這個編號退過、付過的那筆交易；明細只留最近的，擠掉的也查得到 */
export function findSettledOrder(relatedOrderId: string): string | undefined {
  const id = cleanText(relatedOrderId, 120), state = loadWalletState();
  if (!id) return undefined;
  return state.transactions.find(item => item.relatedOrderId === id && isOnceOnly(item))?.id
    ?? (Object.hasOwn(state.settledOrders ?? {}, id) ? state.settledOrders![id] : undefined);
}

function normalizeWalletState(state: WalletState): WalletState {
  const now = new Date().toISOString();
  const cards = state.cards.length > 0 ? state.cards : [createDefaultWalletCard(now)];
  const defaultCardId = cards.some(card => card.id === state.defaultCardId) ? state.defaultCardId : cards[0].id;
  const settled = [
    ...Object.entries(state.settledOrders ?? {}),
    ...state.transactions.slice(TRANSACTIONS_MAX).filter(isOnceOnly).map(item => [item.relatedOrderId!, item.id]),
  ];
  return {
    balance: normalizeMoney(state.balance),
    cards: cards.map(card => ({
      ...card,
      isDefault: card.id === defaultCardId,
      balance: normalizeMoney(card.balance),
    })),
    transactions: state.transactions.slice(0, TRANSACTIONS_MAX),
    defaultCardId,
    updatedAt: state.updatedAt || now,
    ...(settled.length > 0 ? { settledOrders: Object.fromEntries(settled) } : {}),
  };
}

export function createDefaultWalletState(): WalletState {
  const now = new Date().toISOString();
  const card = createDefaultWalletCard(now);
  return {
    balance: DEFAULT_WALLET_BALANCE,
    cards: [card],
    transactions: [{
      id: "wallet_initial_balance",
      cardId: WALLET_BALANCE_ACCOUNT_ID,
      accountType: "balance",
      title: "初始餘額",
      amount: DEFAULT_WALLET_BALANCE,
      kind: "transfer_in",
      category: "初始化",
      createdAt: now,
      detail: "系統自動建立餘額帳戶",
      balanceAfter: DEFAULT_WALLET_BALANCE,
    }],
    defaultCardId: card.id,
    updatedAt: now,
  };
}

/** 編號重複、或撞到餘額帳戶編號的卡，後面那張換一個編號：一次只動得到一張卡 */
function withOwnIds(cards: WalletCard[]): WalletCard[] {
  const used = new Set<string>([WALLET_BALANCE_ACCOUNT_ID, LEGACY_DEFAULT_WALLET_CARD_ID]);
  const all = new Set(cards.map(card => card.id));
  return cards.map(card => {
    let id = card.id;
    for (let n = 2; used.has(id) || (id !== card.id && all.has(id)); n += 1) id = `${card.id}#${n}`;
    used.add(id);
    return id === card.id ? card : { ...card, id };
  });
}

function migrateLegacyParsedState(parsed: Record<string, unknown>): WalletState {
  const now = new Date().toISOString();
  const rawCards = Array.isArray(parsed.cards)
    ? parsed.cards.map(normalizeCard).filter((card): card is WalletCard => Boolean(card))
    : [];
  // 沒有主餘額的是最早的存法，那時餘額放在「預設餘額卡」裡；有主餘額之後，叫這個名字的就是她自己開的卡
  const oldShape = parsed.balance === undefined || parsed.balance === null || (typeof parsed.balance === "string" && !parsed.balance.trim());
  const isLegacyBalanceCard = (card: WalletCard) => card.id === LEGACY_DEFAULT_WALLET_CARD_ID || (oldShape && card.title === "預設餘額卡");
  const legacyBalanceCard = rawCards.find(isLegacyBalanceCard);
  const balance = typeof parsed.balance === "number" || (typeof parsed.balance === "string" && !oldShape)
    ? normalizeMoney(parsed.balance)
    : normalizeMoney(legacyBalanceCard?.balance ?? 0);
  const cards = withOwnIds(rawCards.filter(card => !isLegacyBalanceCard(card)));
  const normalizedCards = cards.length > 0 ? cards : [createDefaultWalletCard(now)];
  const transactions = Array.isArray(parsed.transactions)
    ? parsed.transactions.map(normalizeTransaction).filter((transaction): transaction is WalletTransaction => Boolean(transaction))
    : [];
  const defaultCardId = cleanText(parsed.defaultCardId, 120);
  const settled = parsed.settledOrders && typeof parsed.settledOrders === "object" ? Object.entries(parsed.settledOrders).filter((row): row is [string, string] => typeof row[1] === "string") : [];
  return normalizeWalletState({
    balance,
    cards: normalizedCards,
    transactions,
    defaultCardId: normalizedCards.some(card => card.id === defaultCardId) ? defaultCardId : normalizedCards[0].id,
    updatedAt: cleanText(parsed.updatedAt, 80) || now,
    settledOrders: Object.fromEntries(settled),
  });
}

/** 有讀不懂的卡、明細或金額：畫面照讀得懂的來，原文另存一份，之後存新的才不會弄丟 */
function hasUnreadable(parsed: Record<string, unknown>): boolean {
  const rows = (value: unknown, ok: (row: unknown) => boolean) => value !== undefined && (!Array.isArray(value) || !value.every(ok));
  return isGarbledMoney(parsed.balance)
    || rows(parsed.cards, row => Boolean(normalizeCard(row)) && !isGarbledMoney((row as { balance?: unknown }).balance))
    || rows(parsed.transactions, row => Boolean(normalizeTransaction(row)) && !isGarbledMoney((row as { amount?: unknown }).amount) && !isGarbledMoney((row as { balanceAfter?: unknown }).balanceAfter));
}

export function loadWalletState(): WalletState {
  if (typeof window === "undefined") return createDefaultWalletState();
  try {
    const raw = kvGet(WALLET_STATE_KEY);
    if (!raw) {
      const next = createDefaultWalletState();
      saveWalletState(next);
      return next;
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const next = migrateLegacyParsedState(parsed);
    if (hasUnreadable(parsed)) keepUnreadableSave(WALLET_STATE_KEY);
    if (!("balance" in parsed) || next.cards.length === 0) saveWalletState(next);
    return next;
  } catch {
    keepUnreadableSave(WALLET_STATE_KEY);
    const next = createDefaultWalletState();
    saveWalletState(next);
    return next;
  }
}

export function saveWalletState(state: WalletState): WalletState {
  const next = normalizeWalletState({ ...state, updatedAt: new Date().toISOString() });
  kvSet(WALLET_STATE_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(WALLET_UPDATED_EVENT, { detail: next }));
  }
  return next;
}

/** 使用者錢包的金額顯示：幣別照使用者所在地（現實世界設定），沒設是新台幣；只換符號，不換算。 */
export function formatWalletAmount(amount: number, currency: CurrencyInfo = resolveUserCurrency()): string {
  return formatCurrencyAmount(normalizeMoney(amount), currency, 2);
}

export function getWalletBalance(state: WalletState): number {
  return normalizeMoney(state.balance);
}

export function getWalletTotalBalance(state: WalletState): number {
  return roundMoney(normalizeMoney(state.balance) + state.cards.reduce((sum, card) => sum + normalizeMoney(card.balance), 0));
}

export function createWalletCard(input?: Partial<Pick<WalletCard, "title" | "bankLabel" | "maskedNumber" | "cardStyle" | "balance" | "note" | "accentLabel">>): WalletState {
  const current = loadWalletState();
  const now = new Date().toISOString();
  const card: WalletCard = {
    id: generateWalletId("wallet_card"),
    title: cleanText(input?.title, 80) || "儲蓄卡",
    bankLabel: cleanText(input?.bankLabel, 80) || "CHAT WALLET",
    maskedNumber: cleanText(input?.maskedNumber, 40) || `**** **** **** ${String(Math.floor(Math.random() * 10000)).padStart(4, "0")}`,
    cardStyle: input?.cardStyle === "graphite" || input?.cardStyle === "silver" ? input.cardStyle : "obsidian",
    balance: normalizeMoney(input?.balance),
    note: cleanText(input?.note, 240),
    accentLabel: cleanText(input?.accentLabel, 24) || "儲蓄",
    isDefault: current.cards.length === 0,
    createdAt: now,
    updatedAt: now,
  };
  return saveWalletState({
    ...current,
    cards: [card, ...current.cards],
    defaultCardId: current.cards.length === 0 ? card.id : current.defaultCardId,
  });
}

export function deleteWalletCard(cardId: string): { ok: boolean; state: WalletState; error?: string } {
  const current = loadWalletState();
  if (current.cards.length <= 1) {
    return { ok: false, state: current, error: "至少需要保留一張銀行卡。" };
  }
  const nextCards = current.cards.filter(card => card.id !== cardId);
  if (nextCards.length === current.cards.length) return { ok: false, state: current, error: "未找到這張卡。" };
  const defaultCardId = current.defaultCardId === cardId ? nextCards[0].id : current.defaultCardId;
  const next = saveWalletState({
    ...current,
    cards: nextCards,
    defaultCardId,
    transactions: current.transactions.filter(transaction => transaction.cardId !== cardId),
  });
  return { ok: true, state: next };
}

export function setDefaultWalletCard(cardId: string): WalletState {
  const current = loadWalletState();
  if (!current.cards.some(card => card.id === cardId)) return current;
  return saveWalletState({ ...current, defaultCardId: cardId });
}

function createTransaction(input: {
  accountId: string;
  accountType: WalletAccountType;
  title: string;
  amount: number;
  kind: WalletTransaction["kind"];
  category: string;
  detail: string;
  balanceAfter: number;
  relatedOrderId?: string;
}): WalletTransaction {
  return {
    id: generateWalletId("wallet_tx"),
    cardId: input.accountId,
    accountType: input.accountType,
    title: cleanText(input.title, 120) || "交易",
    amount: normalizeSignedMoney(input.amount),
    kind: input.kind,
    category: cleanText(input.category, 80),
    createdAt: new Date().toISOString(),
    detail: cleanText(input.detail, 400),
    balanceAfter: normalizeMoney(input.balanceAfter),
    relatedOrderId: cleanText(input.relatedOrderId, 120) || undefined,
  };
}

/** 付款時錢不夠，畫面上接著說要去哪裡加。給角色和工具看的錯誤訊息照舊 */
export const PAY_SHORT_HELP = {
  balance: "餘額不夠。先到聊天的「主頁」→「餘額管理」按「轉入」；卡片也沒錢時，要先按卡片下面的「轉入帳戶」。",
  card: "這張卡的錢不夠。先到聊天的「主頁」→「餘額管理」，按卡片下面的「轉入帳戶」。",
};
const BALANCE_SHORT = "餘額不足，無法完成付款。", CARD_SHORT = "該銀行卡餘額不足，無法完成付款。";
export const payErrorHelp = (error: string | undefined): string | undefined => error === BALANCE_SHORT ? PAY_SHORT_HELP.balance : error === CARD_SHORT ? PAY_SHORT_HELP.card : error;

/** 餘額大到差這一點點算不出來：不能說扣了卻沒少 */
const TOO_BIG_TO_SPEND = "餘額太大，這筆算不準，沒有動到錢。";

export function transferCardToWalletBalance(cardId: string, amount: number): { ok: boolean; state: WalletState; transactions?: WalletTransaction[]; error?: string } {
  const current = loadWalletState();
  const transferAmount = normalizeMoney(amount);
  if (transferAmount <= 0) return { ok: false, state: current, error: "轉入金額需要大於 0。" };
  const card = current.cards.find(item => item.id === cardId);
  if (!card) return { ok: false, state: current, error: "未找到這張銀行卡。" };
  if (normalizeMoney(card.balance) < transferAmount) {
    return { ok: false, state: current, error: "這張卡的錢不夠。先按卡片下面的「轉入帳戶」，再按上面的「轉入」。" };
  }
  const now = new Date().toISOString();
  const balanceAfter = normalizeMoney(current.balance + transferAmount);
  if (balanceAfter <= current.balance) return { ok: false, state: current, error: "金額太大了，存不下。" };
  const cardBalanceAfter = normalizeMoney(card.balance - transferAmount);
  if (cardBalanceAfter >= card.balance) return { ok: false, state: current, error: TOO_BIG_TO_SPEND };
  const balanceTransaction = createTransaction({
    accountId: WALLET_BALANCE_ACCOUNT_ID,
    accountType: "balance",
    title: "銀行卡轉入餘額",
    amount: transferAmount,
    kind: "transfer_in",
    category: "轉入",
    // 金額看右邊那欄；寫死在字裡，換了所在地會跟右邊的符號對不上
    detail: `${card.title} 轉入餘額`,
    balanceAfter,
  });
  const cardTransaction = createTransaction({
    accountId: card.id,
    accountType: "card",
    title: "轉入餘額",
    amount: -transferAmount,
    kind: "transfer_out",
    category: "轉入餘額",
    detail: "轉入餘額",
    balanceAfter: cardBalanceAfter,
  });
  const next = saveWalletState({
    ...current,
    balance: balanceAfter,
    cards: current.cards.map(item => item.id === card.id ? { ...item, balance: cardBalanceAfter, updatedAt: now } : item),
    transactions: [balanceTransaction, cardTransaction, ...current.transactions],
  });
  return { ok: true, state: next, transactions: [balanceTransaction, cardTransaction] };
}

export function transferWalletBalanceToCard(cardId: string, amount: number): { ok: boolean; state: WalletState; transactions?: WalletTransaction[]; error?: string } {
  const current = loadWalletState();
  const transferAmount = normalizeMoney(amount);
  if (transferAmount <= 0) return { ok: false, state: current, error: "提領金額需要大於 0。" };
  const card = current.cards.find(item => item.id === cardId);
  if (!card) return { ok: false, state: current, error: "未找到這張銀行卡。" };
  if (normalizeMoney(current.balance) < transferAmount) {
    return { ok: false, state: current, error: "餘額不足，無法提領。" };
  }
  const now = new Date().toISOString();
  const balanceAfter = normalizeMoney(current.balance - transferAmount);
  if (balanceAfter >= current.balance) return { ok: false, state: current, error: TOO_BIG_TO_SPEND };
  const cardBalanceAfter = normalizeMoney(card.balance + transferAmount);
  if (cardBalanceAfter <= card.balance) return { ok: false, state: current, error: "金額太大了，存不下。" };
  const balanceTransaction = createTransaction({
    accountId: WALLET_BALANCE_ACCOUNT_ID,
    accountType: "balance",
    title: "提領到銀行卡",
    amount: -transferAmount,
    kind: "transfer_out",
    category: "提現",
    detail: `提領到 ${card.title}`,
    balanceAfter,
  });
  const cardTransaction = createTransaction({
    accountId: card.id,
    accountType: "card",
    title: "餘額提領入帳",
    amount: transferAmount,
    kind: "transfer_in",
    category: "提現",
    detail: "餘額提領入帳",
    balanceAfter: cardBalanceAfter,
  });
  const next = saveWalletState({
    ...current,
    balance: balanceAfter,
    cards: current.cards.map(item => item.id === card.id ? { ...item, balance: cardBalanceAfter, updatedAt: now } : item),
    transactions: [balanceTransaction, cardTransaction, ...current.transactions],
  });
  return { ok: true, state: next, transactions: [balanceTransaction, cardTransaction] };
}

export function adjustWalletCardAccount(
  cardId: string,
  amount: number,
  direction: "in" | "out",
): { ok: boolean; state: WalletState; transaction?: WalletTransaction; error?: string } {
  const current = loadWalletState();
  const transferAmount = normalizeMoney(amount);
  if (transferAmount <= 0) return { ok: false, state: current, error: "金額需要大於 0。" };
  const card = current.cards.find(item => item.id === cardId);
  if (!card) return { ok: false, state: current, error: "未找到這張銀行卡。" };
  const signedAmount = direction === "in" ? transferAmount : -transferAmount;
  const balanceAfter = normalizeMoney(card.balance + signedAmount);
  if (direction === "out" && balanceAfter >= card.balance) return { ok: false, state: current, error: TOO_BIG_TO_SPEND };
  if (direction === "in" && balanceAfter <= card.balance) return { ok: false, state: current, error: "金額太大了，存不下。" };
  if (direction === "out" && normalizeMoney(card.balance) < transferAmount) {
    return { ok: false, state: current, error: "該銀行卡餘額不足，無法轉出帳戶。" };
  }
  const now = new Date().toISOString();
  const transaction = createTransaction({
    accountId: card.id,
    accountType: "card",
    title: direction === "in" ? "轉入帳戶" : "轉出帳戶",
    amount: signedAmount,
    kind: direction === "in" ? "transfer_in" : "transfer_out",
    category: "銀行卡帳戶",
    detail: `${card.title} ${direction === "in" ? "轉入帳戶" : "轉出帳戶"}`,
    balanceAfter,
  });
  const next = saveWalletState({
    ...current,
    cards: current.cards.map(item => item.id === card.id ? { ...item, balance: balanceAfter, updatedAt: now } : item),
    transactions: [transaction, ...current.transactions],
  });
  return { ok: true, state: next, transaction };
}

/** relatedOrderId：這筆是在還哪一筆，查有沒有還過用的 */
export function creditWalletBalance(amount: number, title: string, detail: string, category = "餘額", relatedOrderId?: string): WalletPaymentResult {
  const current = loadWalletState();
  const creditAmount = normalizeMoney(amount);
  if (creditAmount <= 0) return { ok: false, state: current, error: "入帳金額無效。" };
  const balanceAfter = normalizeMoney(current.balance + creditAmount);
  if (balanceAfter <= current.balance) return { ok: false, state: current, error: "金額太大了，存不下。" };
  const transaction = createTransaction({
    accountId: WALLET_BALANCE_ACCOUNT_ID,
    accountType: "balance",
    title: cleanText(title, 120) || "餘額入帳",
    amount: creditAmount,
    kind: "transfer_in",
    category,
    detail,
    balanceAfter,
    relatedOrderId,
  });
  const next = saveWalletState({
    ...current,
    balance: balanceAfter,
    transactions: [transaction, ...current.transactions],
  });
  return { ok: true, state: next, transaction };
}

export function payWithWalletAccount(input: WalletPaymentInput): WalletPaymentResult {
  const current = loadWalletState();
  const paymentAmount = normalizeMoney(input.amount);
  if (paymentAmount <= 0) return { ok: false, state: current, error: "付款金額無效。" };
  const accountId = input.accountId || input.cardId || WALLET_BALANCE_ACCOUNT_ID;
  const now = new Date().toISOString();

  if (isBalanceAccountId(accountId)) {
    if (normalizeMoney(current.balance) < paymentAmount) {
      return { ok: false, state: current, error: BALANCE_SHORT };
    }
    const balanceAfter = normalizeMoney(current.balance - paymentAmount);
    if (balanceAfter >= current.balance) return { ok: false, state: current, error: TOO_BIG_TO_SPEND };
    const transaction = createTransaction({
      accountId: WALLET_BALANCE_ACCOUNT_ID,
      accountType: "balance",
      title: cleanText(input.title, 120) || "餘額付款",
      amount: -paymentAmount,
      kind: "payment",
      category: cleanText(input.category, 80) || "付款",
      detail: cleanText(input.detail, 400) || "餘額付款",
      balanceAfter,
      relatedOrderId: input.relatedOrderId,
    });
    const next = saveWalletState({
      ...current,
      balance: balanceAfter,
      transactions: [transaction, ...current.transactions],
    });
    return { ok: true, state: next, transaction };
  }

  const card = current.cards.find(item => item.id === accountId);
  if (!card) return { ok: false, state: current, error: "未找到付款銀行卡。" };
  if (normalizeMoney(card.balance) < paymentAmount) {
    return { ok: false, state: current, error: CARD_SHORT };
  }
  const balanceAfter = normalizeMoney(card.balance - paymentAmount);
  if (balanceAfter >= card.balance) return { ok: false, state: current, error: TOO_BIG_TO_SPEND };
  const transaction = createTransaction({
    accountId: card.id,
    accountType: "card",
    title: cleanText(input.title, 120) || "銀行卡付款",
    amount: -paymentAmount,
    kind: "payment",
    category: cleanText(input.category, 80) || "付款",
    detail: cleanText(input.detail, 400) || "銀行卡付款",
    balanceAfter,
    relatedOrderId: input.relatedOrderId,
  });
  const next = saveWalletState({
    ...current,
    cards: current.cards.map(item => item.id === card.id ? { ...item, balance: balanceAfter, updatedAt: now } : item),
    transactions: [transaction, ...current.transactions],
  });
  return { ok: true, state: next, transaction };
}

export function payWithWalletBalance(input: Omit<WalletPaymentInput, "accountId" | "cardId">): WalletPaymentResult {
  return payWithWalletAccount({ ...input, accountId: WALLET_BALANCE_ACCOUNT_ID });
}

export function payWithWalletCard(input: WalletPaymentInput): WalletPaymentResult {
  const accountId = input.cardId || input.accountId;
  // 說好用卡付的：沒選卡就停，不改扣餘額
  if (isBalanceAccountId(accountId)) return { ok: false, state: loadWalletState(), error: "還沒選要用哪張銀行卡。" };
  return payWithWalletAccount({ ...input, accountId });
}
