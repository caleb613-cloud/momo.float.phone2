import assert from "node:assert/strict";
import { test } from "node:test";

import { clampFaceCrop } from "../../lib/face-crop";

const inside = (crop: { x: number; y: number; size: number }, w: number, h: number) => {
  const side = crop.size * Math.min(w, h);
  return crop.x >= 0 && crop.y >= 0 && crop.x * w + side <= w + 1e-6 && crop.y * h + side <= h + 1e-6;
};

test("拖到右下再拉大，方框留在圖內", () => {
  for (const [w, h] of [[300, 450], [450, 300], [400, 400]]) {
    const corner = clampFaceCrop({ x: 9, y: 9, size: 0.18 }, w, h);
    assert.ok(inside(corner, w, h));
    const bigger = clampFaceCrop({ ...corner, size: 0.8 }, w, h);
    assert.equal(bigger.size, 0.8);
    assert.ok(inside(bigger, w, h));
  }
});

test("本來就在圖內的不動，縮小也不動位置", () => {
  const crop = { x: 0.27, y: 0.12, size: 0.46 };
  assert.deepEqual(clampFaceCrop(crop, 300, 450), crop);
  assert.deepEqual(clampFaceCrop({ ...crop, size: 0.2 }, 300, 450), { ...crop, size: 0.2 });
});

test("拖出左上角停在邊上；圖還沒載入時原樣返回", () => {
  assert.deepEqual(clampFaceCrop({ x: -1, y: -1, size: 0.4 }, 300, 450), { x: 0, y: 0, size: 0.4 });
  assert.deepEqual(clampFaceCrop({ x: 2, y: 2, size: 0.4 }, 0, 0), { x: 2, y: 2, size: 0.4 });
});
