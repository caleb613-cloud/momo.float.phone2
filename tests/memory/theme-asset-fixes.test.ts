import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as store from "../../lib/css-asset-storage";
import { kvRemove, kvSet } from "../../lib/kv-db";

const KEY = "ai_phone_css_assets_v1";
const asset = { id: "a", label: "雲", kind: "bubble", mediaRef: "ref", mimeType: "image/png", size: 200, width: 32, height: 32 } as const;

// 換掉設定、媒體與網路，只跑工具本身的邏輯
function tools(host: Record<string, unknown> = {}, send: (body: FormData) => Promise<Response> = async () => new Response('{"url":"https://example.invalid/x"}')) {
    const js = ts.transpileModule(readFileSync("lib/css-asset-tools.ts", "utf8"), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText;
    const imports: Record<string, unknown> = {
        "./css-asset-storage": store,
        "./settings-storage": {
            loadImageGenerationSettings: () => ({ imageHosting: { allowMascotUpload: true, provider: "imgbb", imgbbApiKey: "dummy", maxUploadBytes: 200, defaultExpirationSeconds: 600, ...host } }),
        },
        "./media-cache-storage": {
            loadMediaBlob: async () => ({ blob: new Blob(["a"]), category: "image", mimeType: "image/png" }),
            storeMediaBlob: async () => "saved",
        },
    };
    const out: Record<string, any> = {};
    Function("exports", "require", "fetch", js)(out, (id: string) => imports[id] ?? {}, (_url: string, init: { body: FormData }) => send(init.body));
    return out;
}

const reset = () => kvRemove(KEY);
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const slices = {
    url: "https://example.invalid/a.png",
    sliceTop: 1, sliceRight: 1, sliceBottom: 1, sliceLeft: 1,
    displayTop: 1, displayRight: 1, displayBottom: 1, displayLeft: 1,
    paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
};

test("TH90 素材編號存讀一致", () => {
    reset();
    assert.equal(store.getCssAssetRecord(store.saveCssAssetRecord({ ...asset, id: " a " }).id)?.id, "a");
    kvSet(KEY, JSON.stringify([{ ...asset, id: " b ", createdAt: 1, updatedAt: 1 }]));
    assert.ok(store.getCssAssetRecord(" b "));
});

test("TH91 空的媒體引用不回報成功", () => {
    reset();
    assert.throws(() => store.saveCssAssetRecord({ ...asset, mediaRef: " " }), /沒有圖片/);
    assert.equal(store.loadCssAssetRecords().length, 0);
});

test("TH92 時間往回調，新素材仍留在最前面", () => {
    kvSet(KEY, JSON.stringify(Array.from({ length: 120 }, (_, i) => ({ ...asset, id: String(i), createdAt: 1, updatedAt: Date.now() + 60000 + i }))));
    const saved = store.saveCssAssetRecord(asset);
    assert.equal(store.loadCssAssetRecords()[0].id, saved.id);
    assert.equal(store.loadCssAssetRecords().length, 120);
    assert.equal(store.getCssAssetRecord("0"), null);
});

test("TH93 換圖清掉舊網址，沒換圖保留", () => {
    reset();
    store.saveCssAssetRecord({ ...asset, publicUrl: "old", deleteUrl: "del" });
    assert.equal(store.saveCssAssetRecord(asset).publicUrl, "old");
    const next = store.saveCssAssetRecord({ ...asset, mediaRef: "other" });
    assert.equal(next.publicUrl, undefined);
    assert.equal(next.deleteUrl, undefined);
    store.updateCssAssetRecord("a", { publicUrl: "new" });
    assert.equal(store.updateCssAssetRecord("a", { mediaRef: "third" })?.publicUrl, undefined);
});

test("TH94 來源摘要不切半表情", async () => {
    const result = await tools().listUserUploadedImages({ history: [{ role: "user", text: "字".repeat(47) + "😀", images: ["A"] }] });
    assert.doesNotMatch(result.data, /[\ud800-\udfff]/u);
});

test("TH95 上限零不列出圖片", async () => {
    const result = await tools().listUserUploadedImages({ history: [{ role: "user", images: ["A", "B"] }], limit: 0 });
    assert.equal(result.success, false);
});

test("TH96、TH97 只給 imageIndex 取最近訊息；負數拒絕", async () => {
    reset();
    const history = [{ role: "user", images: ["A", "B"] }];
    assert.match((await tools().importUserImageAsCssAsset({ history, imageIndex: 1 })).data, /第 2 張/);
    assert.equal((await tools().importUserImageAsCssAsset({ history, messageOffset: -1 })).success, false);
    assert.equal((await tools().importUserImageAsCssAsset({ history, imageIndex: -1 })).success, false);
});

test("TH98、TH100 空白網址拒絕；切片零保留", () => {
    assert.equal(tools().buildCssAssetNineSliceCss({ ...slices, url: "  " }).success, false);
    assert.match(tools().buildCssAssetNineSliceCss({ ...slices, sliceTop: 0 }).data, /border-image-slice: 0 1 1 1 fill;/);
});

test("TH99 選擇器清單逐一套用", () => {
    const css = tools().buildCssAssetNineSliceCss({ ...slices, selector: ".a, .b" }).data;
    for (const suffix of ["", "::before", " > *"]) {
        assert.ok(css.includes(`.a:not(.chat-bubble-media)${suffix},\n.b:not(.chat-bubble-media)${suffix} {`));
    }
    const single = tools().buildCssAssetNineSliceCss({ ...slices, selector: ':is(.a,.b)[title="x,y"]' }).data;
    assert.ok(single.includes(':is(.a,.b)[title="x,y"]:not(.chat-bubble-media)::before {'));
});

test("TH101 負的期限改用預設值，零仍是永久", async () => {
    reset();
    store.saveCssAssetRecord(asset);
    const sent: unknown[] = [];
    const run = tools({}, async body => { sent.push(body.get("expiration")); return new Response('{"url":"u"}'); });
    await run.uploadCssAssetToImageHost({ assetId: "a", expirationSeconds: -1 });
    await run.uploadCssAssetToImageHost({ assetId: "a", expirationSeconds: 0 });
    assert.deepEqual(sent, ["600", "0"]);
});

test("TH102 送出前取消上傳許可就不上傳", async () => {
    reset();
    store.saveCssAssetRecord(asset);
    let count = 0;
    const host = { allowMascotUpload: true };
    const job = tools(host, async () => { count += 1; return new Response('{"url":"u"}'); }).uploadCssAssetToImageHost({ assetId: "a" });
    host.allowMascotUpload = false;
    assert.equal((await job).success, false);
    assert.equal(count, 0);
});

test("TH103 上傳期間換圖，舊網址不寫到新圖", async () => {
    reset();
    store.saveCssAssetRecord(asset);
    let finish!: (response: Response) => void;
    const job = tools({}, () => new Promise<Response>(resolve => { finish = resolve; })).uploadCssAssetToImageHost({ assetId: "a" });
    await tick();
    store.saveCssAssetRecord({ ...asset, mediaRef: "新圖" });
    finish(new Response('{"url":"舊圖網址"}'));
    assert.equal((await job).success, false);
    assert.equal(store.getCssAssetRecord("a")?.publicUrl, undefined);
});
