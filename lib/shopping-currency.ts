// lib/shopping-currency.ts — 購物的價格用哪一種幣別：照「現實世界」的使用者所在地，沒設定或認不出來就用新台幣。
// 只讀已存的地點快取，不連網；送出去的只有幣別，不帶地名。
import { loadRealWorldSettings } from "./real-world/types";
import { readGeoCache } from "./real-world/weather";

type Currency = { name: string; example: string };

const TWD: Currency = { name: "新台幣", example: "NT$1,280" };
const EUR: Currency = { name: "歐元", example: "€38" };
// 日圓、人民幣的 ¥ 在畫面上會被當成 NT$，所以寫中文幣名。
const BY_COUNTRY: Record<string, Currency> = {
  TW: TWD,
  JP: { name: "日圓", example: "日圓 5,800" },
  CN: { name: "人民幣", example: "人民幣 280" },
  HK: { name: "港幣", example: "HK$320" },
  MO: { name: "澳門幣", example: "MOP$320" },
  KR: { name: "韓元", example: "₩52,000" },
  SG: { name: "新加坡幣", example: "S$52" },
  MY: { name: "馬幣", example: "馬幣 180" },
  TH: { name: "泰銖", example: "泰銖 1,300" },
  US: { name: "美元", example: "US$39" },
  CA: { name: "加幣", example: "CA$55" },
  AU: { name: "澳幣", example: "AU$60" },
  NZ: { name: "紐幣", example: "NZ$66" },
  GB: { name: "英鎊", example: "£32" },
  DE: EUR, FR: EUR, IT: EUR, ES: EUR, NL: EUR, BE: EUR, AT: EUR, IE: EUR, PT: EUR, FI: EUR, GR: EUR,
};

/** 合計列用：認得出來的幣別寫法 */
export const SHOPPING_CURRENCY_PATTERN = /[A-Za-z]+\s*\$|[€£₩]|日圓|人民幣|馬幣|泰銖/;

/** 自己改過的提示詞若已經講了幣別，就照她寫的，不再加。 */
export function withShoppingCurrency(prompt: string, template: string = prompt): string {
  // 硬幣、錢幣這種東西不算講了幣別
  if (/(?<![硬錢紙]|紀念)幣|[$¥￥€£₩]|日圓|美元|歐元|韓元|泰銖|\d\s*元/.test(template)) return prompt;
  let currency = TWD;
  try {
    currency = BY_COUNTRY[readGeoCache(loadRealWorldSettings().user.city)?.countryCode ?? ""] ?? TWD;
  } catch { /* 讀不到設定就用新台幣 */ }
  return `${prompt}\n\n[價格] 一律用${currency.name}，寫成「${currency.example}」這種格式，金額照當地行情；不要混用其他幣別。`;
}
