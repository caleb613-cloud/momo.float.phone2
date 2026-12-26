import test from "node:test";
import assert from "node:assert/strict";
import { fitWallpaper, HOME_GLASS_VEIL_MAX, ownsPalette, readWallpaperTone } from "../../lib/home-glass";

const fill = (...colors: number[][]) => colors.flatMap(([r, g, b]) => Array.from({ length: 50 }, () => [r, g, b, 255])).flat();

test("白色桌布用深字，而且不用再蓋東西", () => {
    assert.deepEqual(readWallpaperTone(fill([250, 250, 250])), { tone: "light", veil: 0 });
});

test("暗色桌布用淺字，不再壓暗", () => {
    assert.deepEqual(readWallpaperTone(fill([24, 30, 52])), { tone: "dark", veil: 0 });
});

test("黑白對半的桌布挑一邊，柔化不超過上限", () => {
    const { veil } = readWallpaperTone(fill([255, 255, 255], [0, 0, 0]));
    assert.ok(veil > 0.2 && veil <= HOME_GLASS_VEIL_MAX);
});

test("改過整支手機的配色才照使用者的顏色", () => {
    assert.equal(ownsPalette(":root {\n  --app-font-family: x;\n  --c-desktop-icon: #fff;\n  --c-card-border: #ddd;\n}"), false);
    assert.equal(ownsPalette(":root {\n  --c-panel: #ffeedd;\n}"), true);
    assert.equal(ownsPalette("html[data-x] { --c-text : #333 }"), true);
    assert.equal(ownsPalette(".chat-app { --c-text: #333 }"), false);
    assert.equal(ownsPalette(".phone-shell .chat-app { --c-text: #333 }"), false);
    assert.equal(ownsPalette("/* :root { --c-text: red } */"), false);
});

const picture = (top: number[], rest: number[], spot = rest, share = 0.1) => Array.from({ length: 1000 }, (_, i) =>
    [...(i < 150 ? top : i % 10 < share * 10 ? spot : rest), 255]).flat();
const look = (data: number[]) => fitWallpaper(data, readWallpaperTone(data));

test("本來就讀得到的桌布，卡片和標題都不動", () => {
    assert.deepEqual(look(picture([24, 30, 52], [24, 30, 52])), { paper: "", head: "light", halo: 0, big: { head: "light", halo: 0 } });
    assert.deepEqual(look(picture([250, 250, 250], [250, 250, 250])), { paper: "", head: "dark", halo: 0, big: { head: "dark", halo: 0 } });
});

test("暗照片上有一小塊雪：卡片加一點中性深灰，不加滿", () => {
    const fit = fitWallpaper(picture([24, 30, 42], [24, 30, 42], [190, 192, 198]), { tone: "dark", veil: 0 });
    const alpha = Number(/^rgb\(22 25 31 \/ (\d+)%\)$/.exec(fit.paper)?.[1]);
    assert.ok(alpha > 10 && alpha < 70, fit.paper);
    assert.equal(fit.head, "light");
});

test("亮照片最上面偏暗：標題改白字", () => {
    assert.equal(fitWallpaper(picture([30, 80, 120], [240, 240, 240]), { tone: "light", veil: 0 }).head, "light");
});

test("標題後面不深不淺：加一圈暈", () => {
    const { halo } = fitWallpaper(picture([118, 120, 122], [240, 240, 240]), { tone: "light", veil: 0 });
    assert.ok(halo > 0 && halo < 1);
});

test("很花的照片：大標題照自己後面那一塊挑字色，不跟標題列一起", () => {
    const across = 20, down = 100;
    const data = Array.from({ length: across * down }, (_, i) => {
        const x = (i % across) / across, y = Math.floor(i / across) / down;
        return [...(y > 0.1 && y < 0.17 && x < 0.5 ? [40, 48, 84] : [240, 238, 220]), 255];
    }).flat();
    const fit = fitWallpaper(data, { tone: "light", veil: 0 }, across);
    assert.equal(fit.head, "dark");
    assert.deepEqual(fit.big, { head: "light", halo: 0 });
});
