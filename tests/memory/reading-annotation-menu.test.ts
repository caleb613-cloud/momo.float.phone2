// 批註長按選單的位置：一定在畫面裡、貼著紙條；紙條捲走就收
import test from "node:test";
import assert from "node:assert/strict";
import { placeAnnotationMenu, type Box } from "../../lib/reading-annotation-menu";

const menu = { width: 99, height: 44 };
const screen = (width: number, bottom: number): Box => ({ left: 0, top: 90, right: width, bottom });
function place(slip: Box, bounds: Box, point: { x: number; y: number }) {
    const spot = placeAnnotationMenu(slip, bounds, menu, point)!;
    const box = { left: spot.left, top: spot.top, right: spot.left + menu.width, bottom: spot.top + menu.height };
    assert.ok(box.left >= bounds.left && box.right <= bounds.right && box.top >= bounds.top && box.bottom <= bounds.bottom, JSON.stringify(box));
    const over = box.left < slip.right && box.right > slip.left && box.top < slip.bottom && box.bottom > slip.top;
    return { ...box, over };
}

test("直排：紙條頂滿整頁，選單放旁邊、對著手指；工具列叫出來時在它上面", () => {
    for (const width of [320, 390]) for (const left of [0, 60, 124, width - 80]) for (const y of [130, 400, 810]) for (const bottom of [844, 719]) {
        assert.equal(place({ left, top: 119, right: left + 76, bottom: 822 }, screen(width, bottom), { x: left + 38, y }).over, false, `${width}/${left}/${y}/${bottom}`);
    }
});

test("橫排：下面放得下放下面，頁底放上面；紙條變矮時跟著上來", () => {
    const at = (top: number, bottom: number) => place({ left: 20, top, right: 374, bottom }, screen(390, 844), { x: 200, y: top + 5 });
    assert.equal(at(200, 270).top, 278); assert.equal(at(200, 240).top, 248); assert.equal(at(750, 830).bottom, 742);
});

test("紙條佔滿整頁：疊在紙條上，不出畫面也不壓在手指下；只露出一點也還在旁邊", () => {
    for (const y of [92, 300, 843]) { const box = place({ left: 0, top: 0, right: 390, bottom: 1500 }, screen(390, 844), { x: 380, y }); assert.ok(y < box.top || y > box.bottom); }
    assert.equal(place({ left: -80, top: 119, right: 4, bottom: 822 }, screen(320, 568), { x: 2, y: 560 }).over, false);
});

test("整條捲出去：沒有位置，選單收起來", () => {
    assert.equal(placeAnnotationMenu({ left: -90, top: 119, right: -5, bottom: 822 }, screen(390, 844), menu, { x: 10, y: 200 }), null);
});
