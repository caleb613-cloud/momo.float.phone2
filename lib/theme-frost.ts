// 主題色的卡片做成霧面玻璃：算底色要鋪多厚，字才跟實心的一樣讀得清楚。
// 設定或深淺色變了才算一次；畫面用的是 components/ui/theme-frost.ts。
import { contrast, luminance } from "./photo-tone";

type Rgb = readonly [number, number, number];
export type Frost = {
  /** 底色多厚，0～1 */
  veil: number;
  /** 次要字往標題字靠多少，0～1；底變透了，淡字要深一點才一樣清楚 */
  firm: number;
};

/** 玻璃後面最不利的顏色：淺玻璃把後面提亮到至少這樣，深玻璃壓暗到最多這樣（跟樣式裡的 --frost-back 同一組） */
const WORST = { light: 120, dark: 116 } as const;
const TARGET = 4.5;
const THIN = 0.56;
const THICK = 0.9;

export const mix = (from: Rgb, to: Rgb, amount: number) => from.map((value, i) => value + (to[i] - value) * amount) as [number, number, number];

/** card：卡片底色；ink、soft：標題字和次要字；tone：字是深的（淺玻璃）還是淺的（深玻璃） */
export function frostFor(card: Rgb, ink: Rgb, soft: Rgb, tone: "dark" | "light"): Frost {
  const behind = Array(3).fill(WORST[tone === "dark" ? "light" : "dark"]) as unknown as Rgb;
  const reads = (words: Rgb, under: Rgb) => contrast(luminance(...under), luminance(...words));
  // 使用者的配色本來就不到 4.5 的，不要求比實心更清楚
  const inkGoal = Math.min(TARGET, reads(ink, card) * 0.94);
  const softGoal = Math.min(TARGET, reads(soft, card) * 0.94);
  for (let veil = THIN; veil < THICK; veil += 0.02) {
    const under = mix(behind, card, veil);
    if (reads(ink, under) < inkGoal) continue;
    for (const firm of [0, 0.2, 0.4, 0.6]) {
      if (reads(mix(soft, ink, firm), under) >= softGoal) return { veil: Math.round(veil * 100) / 100, firm };
    }
  }
  return { veil: THICK, firm: 0.6 };
}
