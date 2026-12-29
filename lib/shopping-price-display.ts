// lib/shopping-price-display.ts — 購物畫面的價格顯示。只影響看到的字，不改存檔、不改送進聊天或模型的內容。讀標籤上的金額、件數也在這裡。
import { halfWidthDigits, plainAmount, roundMoney } from "./number-draft";

/** 只動緊接在幣別後面、還沒加逗號的數字；型號、數量不碰。 */
function groupThousands(text: string): string {
    return text.replace(/([$€£₩]\s*|^\s*)(\d{4,})(?![\d,])/g, (_, lead: string, digits: string) => lead + digits.replace(/\B(?=(\d{3})+$)/g, ","));
}

const PRICE = "-?\\s*\\d+(?:,\\d+)*(?:\\.\\d+)?";
/** 後面接這些的是件數、容量，不是價格 */
const COUNT_UNIT = "個(?!.{0,2}幣)|[入件組包盒瓶份片支條張雙袋罐杯顆粒本套箱對枚串束克斤吋]|公克|公斤|毫升|公升|公分|(?:ml|kg|cm|mm|g|l|pcs?)(?![a-z])";
/** 標籤上寫價格的那幾個字：先認幣別旁邊的，再認「元」前面的，都沒有才取第一個不是件數的；沒寫價格回 null */
function priceTextOf(label: string): string | null {
    const text = plainAmount(label).replace(/[−﹣]/g, "-");
    const marked = text.match(new RegExp(`[$¥￥€£₩]\\s*(${PRICE})`)) ?? text.match(new RegExp(`(${PRICE})\\s*[元圓塊]`));
    const plain = marked || /未定|待定|洽詢|洽談|面議|待議/.test(text) ? null
        : text.match(new RegExp(`(${PRICE})(?![\\d.,]*\\d)(?!\\s*(?:${COUNT_UNIT}))`, "i"));
    return (marked ?? plain)?.[1].replace(/\s+/g, "") ?? null;
}
/** 逗號位置不對的（1,20）不猜是多少 */
const isMisgrouped = (price: string) => price.includes(",") && !/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(price);

/** 價格標籤上的數字；讀不出來是 0 */
export function shoppingAmountOf(label: string): number {
    const found = priceTextOf(label);
    // 負號寫在幣別前面（-NT$80）一樣是負的
    const price = found && !found.startsWith("-") && /^\s*[-−﹣]\s*(?:[A-Za-z]{0,3}\s*[$¥￥€£₩]|[A-Za-z]{2,3}\s*\d)/.test(plainAmount(label)) ? `-${found}` : found;
    const amount = price && !isMisgrouped(price) ? Number(price.replace(/,/g, "")) : 0;
    return Number.isFinite(amount) ? amount : 0;
}

/** 不能結帳的商品：沒寫價格、讀不出來的，或寫成負的（會抵掉別件）。寫明免費、0 元的可以。回要說的話，沒問題回空字串 */
export function unpayableItemNote(items: readonly { title: string; priceLabel: string }[]): string {
    for (const { title, priceLabel } of items) {
        const label = plainAmount(priceLabel).trim(), price = priceTextOf(priceLabel);
        if (/^[-−]/.test(label) || shoppingAmountOf(priceLabel) < 0) return `「${title}」的價格是負的，先從購物車拿掉才能結帳。`;
        if (price && isMisgrouped(price)) return `「${title}」的價格看不懂，先從購物車拿掉才能結帳。`;
        // 「不贈送」「非免費」不是免費
        if (!price && !/(?<!不|非|無|未)(?:免費|贈)|free/i.test(label)) return `「${title}」沒有寫價格，先從購物車拿掉才能結帳。`;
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
    // 1.005 × 3 在電腦裡是 3.01499…，先收到 15 位再進位到分
    return toCents(Number(items.reduce((sum, item) => sum + shoppingAmountOf(item.priceLabel) * shoppingQuantityOf(item.quantityLabel), 0).toPrecision(15)));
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
