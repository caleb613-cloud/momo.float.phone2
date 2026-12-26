// 購物分類改成台灣說法：舊名稱的回覆、舊存檔、舊出廠提示詞都還認得
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SHOPPING_REFRESH_PROMPT, parseShoppingCatalog, upgradeShoppingRefreshPrompt } from "../../lib/shopping-engine";
import { loadShoppingState, saveShoppingState } from "../../lib/shopping-storage";

const item = (n: number, category: string) => `#推薦${n}\n[分類]${category}\n[名稱]商品${n}\n[店鋪]小店\n[價格]NT$ 100\n[說明]說明\n[詳情]詳情\n[圖示]🎧\n`;

test("新舊分類名都分到對的類，畫面只顯示新名稱", () => {
    const catalog = parseShoppingCatalog(["數碼好物", "3C好物", "美妝個護", "食品飲料"].map((name, i) => item(i + 1, name)).join("\n"));
    assert.deepEqual(catalog?.categories.map(c => [c.id, c.title, c.items.length]), [["digital", "3C 好物", 2], ["beauty", "美妝保養", 1], ["food", "食品飲料", 1]]);
    assert.ok(catalog?.recommendations.every(p => !/數碼|個護/.test(p.tagLabel)));
});

test("已存的舊分類讀出來換成新名稱，商品都在", () => {
    const state = loadShoppingState();
    const catalog = parseShoppingCatalog(item(1, "3C 好物"))!;
    const old = JSON.parse(JSON.stringify(catalog).replaceAll("3C 好物", "數碼好物"));
    saveShoppingState({ ...state, catalog: old });
    const [category] = loadShoppingState().catalog.categories;
    assert.deepEqual([category.id, category.title, category.items[0].tagLabel], ["digital", "3C 好物", "3C 好物"]);
});

test("舊出廠提示詞換新，自己改過的行不動", () => {
    const old = DEFAULT_SHOPPING_REFRESH_PROMPT.replaceAll("3C 好物", "數碼好物").replaceAll("美妝保養", "美妝個護").replaceAll("食品飲料", "食品飲品");
    assert.equal(upgradeShoppingRefreshPrompt(old), DEFAULT_SHOPPING_REFRESH_PROMPT);
    assert.equal(upgradeShoppingRefreshPrompt("  - 數碼好物：只要耳機"), "  - 數碼好物：只要耳機");
});
