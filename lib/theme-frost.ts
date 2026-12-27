// 主題色的卡片做成薄玻璃：只留一層淡淡的主題色，天空和雲直接透過來；字照壓在哪一段天空換深淺，顏色從主題來。
// 設定或深淺色變了才算一次；畫面用的是 components/ui/theme-frost.ts。
import { contrast, luminance } from "./photo-tone";

export type Rgb = readonly [number, number, number];
/** 天空的兩段，各給對字最不利的顏色：上面的天空、下面的雲海 */
export type Skies = { sky: Rgb; clouds: Rgb };
export type Words = { ink: Rgb; soft: Rgb };
/** 從天空一路捲到雲海都用同一種：主題色鋪厚一點，字只有一種深淺 */
export type FixedFrost = Words & { tint: Rgb; veil: number };
export type Frost = { fixed: FixedFrost; tint: Rgb; /** 主題色多厚，0～1 */ veil: number; sky: Words; clouds: Words };

const TARGET = 4.6;
const THICK = 0.3;
const THIN = 0.12;
/** 固定一種樣子時最少多厚；字要清楚到多少 */
const FIXED = 0.66;
const CLEAR = 5.8;
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

export const mix = (from: Rgb, to: Rgb, amount: number) => from.map((value, i) => value + (to[i] - value) * amount) as [number, number, number];
const light = (color: Rgb) => luminance(...color);
export const reads = (words: Rgb, under: Rgb) => contrast(light(under), light(words));
/** 同一個色相鮮一點：只鋪薄薄一層，淡色會被後面的天空吃掉變灰 */
function vivid(color: Rgb): Rgb {
  const mean = (color[0] + color[1] + color[2]) / 3;
  const chroma = Math.max(...color) - Math.min(...color);
  const more = Math.max(1, Math.min(2.6, 74 / (chroma || 1)));
  return color.map((value) => Math.max(0, Math.min(255, mean + (value - mean) * more))) as unknown as Rgb;
}
/** 這段天空上白字比較清楚嗎 */
const wantsLight = (under: Rgb) => reads(WHITE, under) >= reads(BLACK, under);

/** 這段天空的標題字：主題的標題色、卡片色裡挑深淺對的，都不對就把標題色調深、調淺 */
function inkFrom(card: Rgb, title: Rgb, pale: boolean): Rgb {
  if (pale) return light(title) > 0.55 ? title : light(card) > 0.55 ? mix(card, WHITE, 0.35) : mix(title, WHITE, 0.88);
  return light(title) < 0.12 ? title : light(card) < 0.12 ? card : mix(title, BLACK, 0.7);
}

export function frostFor(card: Rgb, title: Rgb, soft: Rgb, skies: Skies): Frost {
  const parts = [skies.sky, skies.clouds].map((under) => ({ under, pale: wantsLight(under), ink: inkFrom(card, title, wantsLight(under)) }));
  // 整片都暗又是深色卡片：同一個色相提亮一點，才看得出是玻璃，不會只是一塊更暗的
  const first = vivid(parts.every(({ pale }) => pale) && light(card) < 0.2 ? mix(card, light(title) > 0.4 ? title : WHITE, 0.42) : card);
  const clear = (color: Rgb, veil: number) => parts.every(({ ink, under }) => reads(ink, mix(under, color, veil)) >= TARGET);
  // 先調薄；最薄還不夠清楚（例：淺色卡片配深色天空），同一個色相往字的反方向靠
  const away = parts[1].pale ? BLACK : WHITE;
  let veil = THICK;
  let tint = first;
  for (const shift of [0, 0.2, 0.4, 0.6, 0.8]) {
    tint = mix(first, away, shift);
    veil = THICK;
    while (veil > THIN && !clear(tint, veil)) veil = Math.round((veil - 0.02) * 100) / 100;
    if (clear(tint, veil)) break;
  }
  const [sky, clouds] = parts.map(({ under, pale, ink: start }) => {
    const behind = mix(under, tint, veil);
    const firm = (color: Rgb, to: Rgb) => {
      let words = color;
      for (let step = 0.1; step <= 1 && reads(words, behind) < TARGET; step += 0.1) words = mix(color, to, step);
      return words;
    };
    const ink = firm(start, pale ? WHITE : BLACK);
    // 次要字的深淺合用就用主題的，不夠清楚往標題字靠
    return { ink, soft: firm(light(soft) > 0.4 === pale ? soft : mix(ink, behind, 0.14), ink) };
  });
  return { tint, veil, sky, clouds, fixed: fixedFor(card, title, soft, skies, { tint, veil, parts }) };
}

/** 兩段天空本來就都用淺字（深色）：玻璃照原本的厚度。一亮一暗（淺色）：照主題自己的底和字，鋪到兩段都讀得清楚 */
function fixedFor(card: Rgb, title: Rgb, soft: Rgb, skies: Skies, thin: { tint: Rgb; veil: number; parts: readonly { ink: Rgb; pale: boolean }[] }): FixedFrost {
  const unders = [skies.sky, skies.clouds];
  const same = thin.parts[0].pale === thin.parts[1].pale;
  const pale = same ? thin.parts[0].pale : wantsLight(card);
  const away = pale ? WHITE : BLACK;
  const tint = same ? thin.tint : card;
  const firm = (color: Rgb, behind: readonly Rgb[]) => {
    let words = color;
    for (let step = 0.1; step <= 1 && behind.some((under) => reads(words, under) < CLEAR); step += 0.1) words = mix(color, away, step);
    return words;
  };
  const ink = same ? thin.parts[0].ink : firm(light(title) > light(card) === pale ? title : away, [card]);
  let veil = same ? thin.veil : FIXED;
  const behind = () => unders.map((under) => mix(under, tint, veil));
  while (!same && veil < 0.94 && behind().some((under) => reads(ink, under) < CLEAR)) veil = Math.round((veil + 0.02) * 100) / 100;
  return { tint, veil, ink: firm(ink, behind()), soft: firm(light(soft) > 0.4 === pale ? soft : mix(ink, behind()[0], 0.14), behind()) };
}
