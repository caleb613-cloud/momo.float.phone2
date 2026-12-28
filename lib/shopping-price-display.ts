// lib/shopping-price-display.ts — 購物畫面的價格顯示。只影響看到的字，不改存檔、不改送進聊天或模型的內容。讀標籤上的金額、件數也在這裡。
import { halfWidthDigits, plainAmount, roundMoney } from "./number-draft";

/** 只動緊接在幣別後面、還沒加逗號的數字；型號、數量不碰。 */
function groupThousands(text: string): string {
    return text.replace(/([$€£₩]\s*|^\s*)(\d{4,})(?![\d,])/g, (_, lead: string, digits: string) => lead + digits.replace(/\B(?=(\d{3})+$)/g, ","));
}

/** 價格標籤上的數字；讀不出來是 0 */
export function shoppingAmountOf(label: string): number {
    // 只認第一個數字：「290 2 入」後面的 2 是件數，不能接成 2902
    const match = plainAmount(label).replace(/[¥￥元,]/g, "").match(/-?\s*\d+(?:\.\d+)?/);
    const amount = match ? Number(match[0].replace(/\s+/g, "")) : 0;
    return Number.isFinite(amount) ? amount : 0;
}

/** 不能結帳的商品：沒寫價格、讀不出來的，或寫成負的（會抵掉別件）。寫明免費、0 元的可以。回要說的話，沒問題回空字串 */
export function unpayableItemNote(items: readonly { title: string; priceLabel: string }[]): string {
    for (const { title, priceLabel } of items) {
        const label = plainAmount(priceLabel).trim();
        if (/^[-−]/.test(label) || shoppingAmountOf(priceLabel) < 0) return `「${title}」的價格是負的，先從購物車拿掉才能結帳。`;
        if (!/\d/.test(label) && !/免費|贈|free/i.test(label)) return `「${title}」沒有寫價格，先從購物車拿掉才能結帳。`;
    }
    return "";
}

/** 數量標籤上的件數；沒寫、讀不出來、寫成負的都當一件 */
export function shoppingQuantityOf(label?: string): number {
    const text = halfWidthDigits(String(label ?? "")).trim();
    const match = text.match(/\d+/);
    if (!match || /^[x×X*]?-\d/.test(text)) return 1;
    return Number.isFinite(Number(match[0])) ? Number(match[0]) : 1;
}

const toCents = roundMoney;

/** 合計收到分：畫面、扣款、代付紀錄都是同一個數字 */
export function shoppingTotal(items: readonly { priceLabel: string; quantityLabel?: string }[]): number {
    return toCents(items.reduce((sum, item) => sum + shoppingAmountOf(item.priceLabel) * shoppingQuantityOf(item.quantityLabel), 0));
}

/** 價格標籤的幣別統一顯示成 NT$（舊資料和模型可能寫 ¥ 或 $），金額加千分位，小數照原樣。 */
export function displayShoppingPrice(label: string | undefined): string {
    const text = label ?? "";
    if (/[A-Za-z]\s*\$/.test(text)) return groupThousands(text); // NT$ 已經對了；US$、HK$ 不亂改
    return groupThousands(text.replace(/[¥￥$]\s*/, "NT$"));
}

/** 合計、餘額這類數字：NT$ 加千分位，有小數才顯示。 */
export function displayShoppingAmount(amount: number): string {
    const safe = Number.isFinite(amount) ? toCents(amount) : 0;
    return `${safe < 0 ? "-" : ""}NT$${Math.abs(safe).toLocaleString("zh-TW", { maximumFractionDigits: 2 })}`;
}
