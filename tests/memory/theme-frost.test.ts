// 主題色的薄玻璃：看得到後面，字照天空的深淺換，一樣清楚
import test from "node:test";
import assert from "node:assert/strict";
import { frostFor, mix, reads, type Rgb } from "../../lib/theme-frost";
import { luminance } from "../../lib/photo-tone";

const DAY = { sky: [150, 174, 216], clouds: [66, 66, 91] } as const;
const NIGHT = { sky: [80, 92, 110], clouds: [76, 78, 86] } as const;
const light = (color: Rgb) => luminance(...color);

test("任何主題色：玻璃都薄，兩段天空上的標題和次要字都過 4.5", () => {
  const themes: [Rgb, Rgb, Rgb][] = [
    [[255, 227, 234], [122, 31, 61], [163, 74, 104]],
    [[74, 47, 60], [255, 230, 238], [232, 185, 200]],
    [[230, 200, 205], [190, 120, 135], [190, 120, 135]],
    [[20, 20, 24], [240, 240, 240], [150, 150, 150]],
    [[120, 160, 90], [30, 38, 56], [60, 70, 80]],
    [[255, 210, 0], [0, 0, 0], [90, 90, 90]],
  ];
  for (const skies of [DAY, NIGHT]) for (const [card, title, soft] of themes) {
    const frost = frostFor(card, title, soft, skies);
    assert.ok(frost.veil >= 0.12 && frost.veil <= 0.3);
    for (const side of ["sky", "clouds"] as const) {
      const under = mix(skies[side], frost.tint, frost.veil);
      for (const words of [frost[side].ink, frost[side].soft]) assert.ok(reads(words, under) >= 4.5, `${card} ${side} ${reads(words, under)}`);
    }
  }
});

test("淺粉主題：淺藍天空上用主題的深字，雲海上換淺字；深色整片都是淺字", () => {
  const pink: [Rgb, Rgb, Rgb] = [[255, 227, 234], [122, 31, 61], [163, 74, 104]];
  const day = frostFor(...pink, DAY);
  assert.deepEqual(day.sky.ink, [122, 31, 61]);
  assert.ok(light(day.clouds.ink) > 0.7);
  const night = frostFor([74, 47, 60], [255, 230, 238], [232, 185, 200], NIGHT);
  assert.ok(light(night.sky.ink) > 0.7 && light(night.clouds.ink) > 0.7);
});

test("從天空捲到雲海都用同一種：字只有一種深淺，兩段都過 4.5，深色主題照舊薄薄的", () => {
  const pink: [Rgb, Rgb, Rgb] = [[255, 227, 234], [122, 31, 61], [163, 74, 104]];
  const navy: [Rgb, Rgb, Rgb] = [[36, 48, 58], [234, 242, 244], [195, 210, 214]];
  for (const skies of [DAY, NIGHT]) for (const theme of [pink, navy, [[120, 160, 90], [30, 38, 56], [60, 70, 80]] as [Rgb, Rgb, Rgb]]) {
    const { fixed } = frostFor(...theme, skies);
    for (const under of [skies.sky, skies.clouds]) for (const words of [fixed.ink, fixed.soft]) assert.ok(reads(words, mix(under, fixed.tint, fixed.veil)) >= 4.5);
  }
  const day = frostFor(...pink, DAY).fixed;
  assert.deepEqual([day.ink, day.tint], [[122, 31, 61], [255, 227, 234]]);
  assert.ok(light(frostFor(...navy, DAY).fixed.ink) > 0.7);
  const night = frostFor(...pink, NIGHT);
  assert.equal(night.fixed.veil, night.veil);
});
