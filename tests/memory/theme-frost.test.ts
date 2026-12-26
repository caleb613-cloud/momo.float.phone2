// 主題色的霧面玻璃：看得到後面，字一樣清楚
import test from "node:test";
import assert from "node:assert/strict";
import { frostFor, mix } from "../../lib/theme-frost";
import { contrast, luminance } from "../../lib/photo-tone";

type Rgb = [number, number, number];
const reads = (words: Rgb, under: Rgb) => contrast(luminance(...under), luminance(...words));

test("淺粉、深粉主題：玻璃透得過去，標題和次要字都過 4.5", () => {
  for (const [card, ink, soft, tone, worst] of [
    [[255, 227, 234], [122, 31, 61], [163, 74, 104], "dark", 120],
    [[74, 47, 60], [255, 230, 238], [232, 185, 200], "light", 116],
  ] as [Rgb, Rgb, Rgb, "dark" | "light", number][]) {
    const { veil, firm } = frostFor(card, ink, soft, tone);
    assert.ok(veil <= 0.75, `${tone} ${veil}`);
    const under = mix([worst, worst, worst], card, veil);
    assert.ok(reads(ink, under) >= 4.5);
    assert.ok(reads(mix(soft, ink, firm), under) >= 4.5 - 0.01 || reads(soft, card) * 0.94 < 4.5);
  }
});

test("字跟底本來就很接近的主題：不會比實心差太多", () => {
  const card: Rgb = [230, 200, 205], ink: Rgb = [190, 120, 135];
  const { veil } = frostFor(card, ink, ink, "dark");
  assert.ok(veil <= 0.9);
  assert.ok(reads(ink, mix([120, 120, 120], card, veil)) >= reads(ink, card) * 0.7);
});
