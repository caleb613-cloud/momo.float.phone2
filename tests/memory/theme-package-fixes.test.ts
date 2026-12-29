// 主題包、主題預設、字型判斷和桌面存檔：匯入匯出與恢復預設不能弄丟使用者的東西，舊資料照樣讀得到。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import * as kv from "../../lib/kv-db";
import * as pkg from "../../lib/theme-package";
import * as presets from "../../lib/theme-preset-storage";
import * as assets from "../../lib/theme-storage";
import * as widgets from "../../lib/widget-storage";
import * as layout from "../../lib/desktop-layout-storage";
import { DOCK_DEFAULT, PAGE_3_DEFAULT, PAGE_4_DEFAULT } from "../../lib/desktop-config";
import { DEFAULT_THEME_PROFILE, normalizeThemeProfile as profile } from "../../lib/theme-types";
import { fontDecision, specifiedFontFamily } from "../../lib/theme-font";
import { resetFakeIndexedDB } from "./helpers/fake-idb";

test.before(async () => { await kv.hydrateKvDb(); });

const PRESET_KEY = "ai_phone_theme_presets_v1";
const WIDGET_KEY = "ai_phone_widgets_v1";
function reset() {
    resetFakeIndexedDB();
    kv.kvRemove(PRESET_KEY);
    kv.kvRemove(WIDGET_KEY);
    widgets.saveDIYTemplates([]);
    assets.writeThemeProfile(profile({}));
    layout.writeDockLayout([...DOCK_DEFAULT]);
    layout.writeDesktopFolders({});
    layout.writeDesktopIconLayout(layout.normalizeDesktopIconLayout({ page1: [], page2: [] }));
}
const record = (id: string, data = "YQ==") => ({ id, type: "wallpaper" as const, mimeType: "image/png", dataUrl: `data:image/png;base64,${data}`, updatedAt: "2026-01-01T00:00:00Z" });
const widget = { id: "w", type: "diy-1" as const, size: "2x2" as const, page: 1, row: 1, col: 1 };
const template = { id: "diy-1", name: "相框", mode: "image" as const, size: "2x2" as const, slots: [{ id: "a", top: 1, bottom: 1, left: 1, right: 1 }] };
const snapshot = (theme: object = {}, list: object[] = []) => ({ themeProfile: profile(theme), iconLayout: layout.normalizeDesktopIconLayout({ page1: [], page2: [] }), widgets: list as never[] });
async function pack(manifest: object, files: Record<string, string> = {}) {
    const zip = new JSZip();
    zip.file("manifest.json", JSON.stringify({ schema: "ai-phone-theme-package", version: 1, ...manifest }));
    for (const [name, value] of Object.entries(files)) zip.file(name, value);
    return new File([await zip.generateAsync({ type: "uint8array" }) as BlobPart], "theme.zip");
}
const entry = (id: string, path: string) => ({ id, type: "wallpaper", mimeType: "image/png", path });
async function exported(input: ReturnType<typeof snapshot>) {
    const result = await pkg.createThemePackageBlob(input);
    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
    return { result, manifest: JSON.parse(await zip.file("manifest.json")!.async("text")) };
}

test("匯出不帶已刪照片槽的舊照片，桌面上的元件資料不改（TH33、61）", async () => {
    reset();
    widgets.saveDIYTemplates([template]);
    const placed = { ...widget, config: { "img-a": "data:image/jpeg;base64,a2VlcA==", "img-gone": "data:image/jpeg;base64,Z29uZQ==" } };
    const { manifest } = await exported(snapshot({}, [placed]));
    assert.deepEqual(Object.keys(manifest.desktop.widgets[0].config), ["img-a"]);
    assert.equal(Object.keys(placed.config).length, 2);
});

test("程式元件自己存的 img- 設定照樣匯出", async () => {
    reset();
    widgets.saveDIYTemplates([{ id: "diy-1", name: "程式", mode: "code", size: "2x2", htmlString: "<b></b>" }]);
    const { manifest } = await exported(snapshot({}, [{ ...widget, config: { "img-own": "x" } }]));
    assert.equal(manifest.desktop.widgets[0].config["img-own"], "x");
});

test("清單不完整就不寫入（TH35、42）", async () => {
    reset();
    widgets.saveDIYTemplates([template]);
    await assert.rejects(async () => pkg.installThemePackageFile(await pack({})), /不完整/);
    assert.equal(widgets.loadDIYTemplates().length, 1);
    const gone = await pack({ themeProfile: {}, desktop: {}, assets: [entry("t", "gone.png")] });
    await assert.rejects(() => pkg.inspectThemePackageFile(gone), /缺少資源/);
});

test("舊包沒帶元件、排版時保留本機的（TH36）", async () => {
    reset();
    widgets.saveDIYTemplates([template]);
    widgets.saveWidgets([widget]);
    layout.writeDesktopIconLayout(layout.normalizeDesktopIconLayout({ page1: [{ id: "chat", row: 5, col: 1 }] }));
    const result = await pkg.installThemePackageFile(await pack({ themeProfile: {}, desktop: {} }));
    assert.deepEqual(result.widgets.map((w) => w.id), ["w"]);
    assert.deepEqual(widgets.loadWidgets().map((w) => w.id), ["w"]);
    assert.equal(result.iconLayout.page1[0]?.id, "chat");
    assert.equal(widgets.loadDIYTemplates().length, 1);
});

test("匯入不拿掉本機元件；同編號不同內容換新號，匯兩次不重複（TH37）", async () => {
    reset();
    widgets.saveDIYTemplates([template, { ...template, id: "diy-2" }]);
    const file = await pack({ themeProfile: {}, desktop: { widgets: [widget], diyTemplates: [{ ...template, name: "別人的" }] } });
    const first = await pkg.installThemePackageFile(file);
    const second = await pkg.installThemePackageFile(file);
    const list = widgets.loadDIYTemplates();
    assert.equal(list.length, 3);
    assert.equal(list.find((t) => t.id === "diy-1")?.name, "相框");
    assert.equal(list.find((t) => t.id === first.widgets[0].type)?.name, "別人的");
    assert.equal(second.widgets[0].type, first.widgets[0].type);
    assert.ok(first.widgets[0].type.startsWith("diy-"));
});

test("自己匯出的包再匯入，不會多出元件或素材", async () => {
    reset();
    await assets.writeThemeAssetRecords([record("bg")]);
    widgets.saveDIYTemplates([{ ...template, bgAssetId: "bg" }, { ...template, id: "diy-2", bgAssetId: "lost" }]);
    const { result } = await exported(snapshot({ wallpaperAssetId: "bg" }, [widget]));
    const installed = await pkg.installThemePackageFile(new File([result.blob], result.fileName));
    assert.equal(installed.themeProfile.wallpaperAssetId, "bg");
    assert.equal(installed.widgets[0].type, "diy-1");
    assert.equal(widgets.loadDIYTemplates().length, 2);
});

test("同編號不同圖不蓋掉本機那張，引用跟著換號（TH38）", async () => {
    reset();
    await assets.writeThemeAssetRecords([record("sky")]);
    const file = await pack({ themeProfile: { wallpaperAssetId: "sky", iconSkins: { chat: "sky" } }, desktop: {}, assets: [entry("sky", "sky.png")] }, { "sky.png": "b" });
    const first = await pkg.installThemePackageFile(file);
    const id = first.themeProfile.wallpaperAssetId!;
    assert.notEqual(id, "sky");
    assert.deepEqual(first.themeProfile.wallpaperLibrary, [id]);
    assert.equal(first.themeProfile.iconSkins.chat, id);
    assert.equal(await assets.getThemeAssetDataUrl("sky"), record("sky").dataUrl);
    assert.equal((await pkg.installThemePackageFile(file)).themeProfile.wallpaperAssetId, id);
});

test("找不到的素材不留空引用，網址照留（TH39、40）", async () => {
    reset();
    const installed = await pkg.installThemePackageFile(await pack({ themeProfile: { wallpaperAssetId: "absent", iconSkins: { chat: "https://example.com/a.png" } }, desktop: {} }));
    assert.equal(installed.themeProfile.wallpaperAssetId, null);
    assert.deepEqual(installed.themeProfile.wallpaperLibrary, []);
    assert.equal(installed.themeProfile.iconSkins.chat, "https://example.com/a.png");
    const { result, manifest } = await exported(snapshot({ wallpaperAssetId: "none" }));
    assert.equal(manifest.themeProfile.wallpaperAssetId, null);
    assert.equal(result.missingAssetCount, 1);
});

test("同號素材只算一個（TH41）", async () => {
    reset();
    const file = await pack({ themeProfile: { wallpaperAssetId: "two" }, desktop: {}, assets: [entry("two", "a"), entry("two", "b")] }, { a: "a", b: "b" });
    assert.equal((await pkg.installThemePackageFile(file)).summary.assetCount, 1);
});

test("恢復預設不刪桌布庫和元件底圖，計數照唯一素材（TH43～45）", async () => {
    reset();
    await assets.writeThemeAssetRecords([record("both"), record("frame"), record("skin")]);
    widgets.saveDIYTemplates([{ ...template, bgAssetId: "frame" }, { ...template, id: "diy-2", bgAssetId: "frame" }]);
    assets.writeThemeProfile(profile({ wallpaperLibrary: ["both"], iconSkins: { chat: "both", settings: "skin" }, dockSkinAssetId: "frame" }));
    const result = await pkg.resetThemePackageState();
    assert.ok(await assets.getThemeAssetDataUrl("both"));
    assert.ok(await assets.getThemeAssetDataUrl("frame"));
    assert.equal(await assets.getThemeAssetDataUrl("skin"), null);
    assert.equal(result.summary.assetCount, 2);
});

test("舊預設沒有 dock 用目前的；時間照實際先後排；名稱不切半個表情（TH46、55、58）", () => {
    reset();
    kv.kvSet(PRESET_KEY, JSON.stringify(["2027-01-01T00:01:00+08:00", "2026-12-31T17:00:00Z"].map((updatedAt, i) => ({ id: String(i), name: `預設${i}`, updatedAt, ...snapshot() }))));
    const list = presets.readThemePresets();
    assert.equal(list[0].id, "1");
    assert.deepEqual(list[0].dock, DOCK_DEFAULT);
    assert.equal(presets.saveThemePreset("長".repeat(23) + "😀", snapshot()).name, "長".repeat(23));
});

test("非整數和超出格子的位置不當成有效（TH47～50、53、54）", async () => {
    reset();
    const installed = await pkg.installThemePackageFile(await pack({ themeProfile: {}, desktop: { widgets: [{ ...widget, row: 1.5 }] } }));
    assert.equal(installed.widgets.length, 0);
    assert.equal(presets.saveThemePreset("雨", snapshot({}, [{ ...widget, col: 1.5 }])).widgets.length, 0);
    const icons = layout.normalizeDesktopIconLayout({ page1: [{ id: "chat", row: 1.2, col: 1 }, { id: "settings", row: 1, col: 1 }], page2: [{ id: "settings", row: 2, col: 2 }] });
    assert.deepEqual(layout.getDesktopIconLayoutItems(icons).map((i) => i.id), ["settings"]);
    assert.equal(widgets.canPlaceWidget(widgets.buildOccupancyGrid([], [], 1), "1x1", 1.5, 1), false);
    // 讀的時候略過，存檔時原樣留著
    const broken = { ...widget, id: "far", row: 0 };
    kv.kvSet(WIDGET_KEY, JSON.stringify([broken]));
    assert.deepEqual(widgets.loadWidgets(), []);
    widgets.saveWidgets([widget]);
    assert.deepEqual(JSON.parse(kv.kvGet(WIDGET_KEY)!), [widget, broken]);
});

test("第三、四頁的預設圖示（TH51、52）", () => {
    assert.deepEqual(widgets.getDefaultPageIcons(3), PAGE_3_DEFAULT);
    assert.deepEqual(widgets.getDefaultPageIcons(4), PAGE_4_DEFAULT);
});

test("編號前後空白一致處理（TH56、57）", () => {
    assert.deepEqual(profile({ wallpaperAssetId: " a ", wallpaperLibrary: ["a"] }).wallpaperLibrary, ["a"]);
    assert.equal(profile({ iconSchemes: [{ id: "a" }, { id: " b " }], activeIconSchemeId: " b " }).activeIconSchemeId, "b");
});

test("資料庫不能用時存圖要失敗；localStorage 不給讀不丟錯（TH59、60）", async () => {
    reset();
    const g = globalThis as Record<string, unknown>;
    const idb = g.indexedDB;
    const reader = g.FileReader;
    g.indexedDB = undefined;
    g.FileReader = class { result = "data:font/ttf;base64,YQ=="; onload?: () => void; readAsDataURL() { this.onload?.(); } };
    try {
        await assert.rejects(() => assets.saveThemeAssetFromBlob(new Blob(["a"], { type: "font/ttf" }), "font"), /沒存進去/);
    } finally {
        g.indexedDB = idb;
        g.FileReader = reader;
    }
    const storage = Object.getOwnPropertyDescriptor(g, "localStorage")!;
    assets.writeThemeProfile(profile({ name: "快取裡的" }));
    Object.defineProperty(g, "localStorage", { configurable: true, get() { throw new Error("denied"); } });
    try {
        assert.equal(assets.readThemeProfile().name, "快取裡的");
    } finally {
        Object.defineProperty(g, "localStorage", storage);
    }
});

test("字型：註解不算、根層級後寫的生效、不認得的模式不算（TH80～82）", () => {
    const theme = (globalCustomCSS: string, fontFamily = DEFAULT_THEME_PROFILE.fontFamily) => ({ ...DEFAULT_THEME_PROFILE, globalCustomCSS, fontFamily });
    const font = (css: string) => specifiedFontFamily(theme(css), {});
    assert.equal(fontDecision(false, theme("/* --app-font-family: Test; */"), {}), "default");
    assert.equal(font(":root{--app-font-family:A}:root{--app-font-family:B}"), "B");
    assert.equal(font(":root{--app-font-family:A !important}:root{--app-font-family:B}"), "A !important");
    assert.equal(font(":root{--app-font-family:A}.card{--app-font-family:B}"), "A");
    assert.equal(font(".card{--app-font-family:\"Only /* here\", serif}"), "\"Only /* here\", serif");
    assert.equal(font("--app-font-family: Bare;"), "Bare");
    assert.equal(fontDecision(false, theme("", "A"), { "--float-type-mode": "unknown" }), "specified");
    assert.equal(fontDecision(false, theme("", "A"), { "--float-type-mode": "serif" }), "mode");
});

test("匯入後自己的桌布還在桌布庫，包裡的也加進去，不重複", async () => {
    reset();
    await assets.writeThemeAssetRecords([record("mine"), record("other"), record("shared")]);
    assets.writeThemeProfile(profile({ wallpaperAssetId: "mine", wallpaperLibrary: ["mine", "other", "shared"] }));
    const file = await pack(
        { themeProfile: { wallpaperAssetId: "theirs", wallpaperLibrary: ["theirs", "shared"] }, desktop: {}, assets: [entry("theirs", "a.png"), entry("shared", "b.png")] },
        { "a.png": "b", "b.png": "a" },
    );
    const first = await pkg.installThemePackageFile(file);
    const second = await pkg.installThemePackageFile(file);
    for (const result of [first, second]) {
        assert.equal(result.themeProfile.wallpaperAssetId, "theirs");
        assert.deepEqual([...result.themeProfile.wallpaperLibrary].sort(), ["mine", "other", "shared", "theirs"]);
    }
    assert.deepEqual(assets.readThemeProfile().wallpaperLibrary, second.themeProfile.wallpaperLibrary);
});

test("匯出只帶正在用的桌布，沒在用的不打包也不算缺，本機桌布庫不動（TH34）", async () => {
    reset();
    await assets.writeThemeAssetRecords([record("used"), record("idle"), record("icon"), record("frame")]);
    widgets.saveDIYTemplates([{ ...template, bgAssetId: "frame" }]);
    const mine = assets.writeThemeProfile(profile({ wallpaperAssetId: "used", wallpaperLibrary: ["idle", "used", "lost", "icon"], iconSkins: { chat: "icon" } }));
    const { result, manifest } = await exported(snapshot(mine));
    assert.deepEqual(manifest.themeProfile.wallpaperLibrary, ["used"]);
    assert.deepEqual(manifest.assets.map((a: { id: string }) => a.id).sort(), ["frame", "icon", "used"]);
    assert.equal(result.missingAssetCount, 0);
    assert.deepEqual(assets.readThemeProfile().wallpaperLibrary, mine.wallpaperLibrary);

    const none = await exported(snapshot({ wallpaperLibrary: ["idle"] }));
    assert.deepEqual(none.manifest.themeProfile.wallpaperLibrary, []);
    assert.equal(none.manifest.assets.some((a: { id: string }) => a.id === "idle"), false);
    assert.equal(none.result.summary.hasWallpaper, false);
});

test("自訂樣式內嵌很大的字型檔，照樣讀得出字型名稱", () => {
    const css = `@font-face{font-family:X;src:url("data:font/woff2;base64,${"A".repeat(20_000_000)}")}:root{--app-font-family:"X\\"Y",serif}`;
    assert.equal(specifiedFontFamily({ ...DEFAULT_THEME_PROFILE, globalCustomCSS: css }, {}), '"X\\"Y",serif');
});
