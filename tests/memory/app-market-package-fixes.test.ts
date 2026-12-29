import "./helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import nodeCrypto from "node:crypto";
import ts from "typescript";
import * as s from "../../lib/custom-app-storage";
import * as kv from "../../lib/kv-db";
import * as reg from "../../lib/custom-app-registration";
import * as st from "../../lib/settings-storage";
import { createCustomAppPackageFile } from "../../lib/custom-app-package";
import "./helpers/fake-idb";

const app = (id: string, extra: Record<string, unknown> = {}, assets: Record<string, unknown> = {}) => {
  const manifest = s.normalizeCustomAppManifest({ id, name: id, version: "1", ...extra });
  return { id, name: manifest.name, version: manifest.version, manifest, entryHtml: "<p>ok</p>", permissions: [], assets, installedAt: "2024-01-01T00:00:00Z", updatedAt: "2024-01-01T00:00:00Z" } as any;
};
const json = (path: string, data: unknown) => ({ [path]: { path, mime: "application/json", dataUrl: "data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(data)) } });
const png = (bytes: number) => "data:image/png;base64," + Buffer.alloc(bytes, 1).toString("base64");
const booksOf = (id: string) => st.loadWorldBooks().filter(w => w.id.startsWith(`custom_app_${id}_worldbook_`));
const two = [{ name: "春日", entries: [{ content: "港口" }] }, { name: "夏夜", entries: [{ content: "銀河" }] }];

test.before(async () => { await kv.hydrateKvDb().catch(() => {}); await st.ensureSettingsStorageHydrated().catch(() => {}); });

test("純英數名稱的編號和以前一樣", () => {
  reg.applyCustomAppRegistrations(app("plain", {}, json("worldbooks.json", [{ name: "Spring Day" }, { name: "Night" }])));
  assert.deepEqual(booksOf("plain").map(w => w.id).sort(), ["custom_app_plain_worldbook_night", "custom_app_plain_worldbook_spring-day"]);
  reg.applyCustomAppRegistrations(app("single", {}, json("worldbooks.json", [two[0]])));
  assert.equal(booksOf("single")[0].id, "custom_app_single_worldbook_item");
});

test("舊版撞號只存下一本：重匯入沿用原編號，不會變兩份同名書", () => {
  st.saveWorldBooks([...st.loadWorldBooks(), { id: "custom_app_old_worldbook_item", name: "夏夜", entries: [], createdAt: 1, updatedAt: 1 } as any]);
  const pack = app("old", {}, json("worldbooks.json", two));
  for (let i = 0; i < 2; i += 1) reg.applyCustomAppRegistrations(pack);
  assert.deepEqual(booksOf("old").map(w => w.name).sort(), ["夏夜", "春日"]);
  assert.equal(booksOf("old").find(w => w.name === "夏夜")?.id, "custom_app_old_worldbook_item");
});

test("全新安裝重匯入兩次仍是兩本", () => {
  const pack = app("fresh", {}, json("worldbooks.json", two));
  reg.applyCustomAppRegistrations(pack);
  reg.applyCustomAppRegistrations(pack);
  assert.equal(booksOf("fresh").length, 2);
});

test("兩個正則檔內容相同只算一份；宣告的檔案不存在會提示", () => {
  const rules = [{ name: "sky", rules: [{ findRegex: "a", replaceString: "b" }] }];
  const summary = reg.applyCustomAppRegistrations(app("dup", { resources: { worldBooks: ["data/none.json"] } }, { ...json("regex.json", rules), ...json("regexes.json", rules) }));
  assert.equal(summary.regexes, 1);
  assert.ok(summary.warnings.some(w => w.includes("data/none.json")));
});

test("超過上限的資源和入口檔明講拒絕", async () => {
  const big = app("big", {}, { "img.png": { path: "img.png", dataUrl: png(5 * 1024 * 1024 + 1) } });
  await assert.rejects(s.loadCustomAppPackage(await createCustomAppPackageFile(big)), /img\.png/);
  await assert.rejects(s.loadSingleHtmlCustomApp(new File(["a".repeat(5 * 1024 * 1024 + 1)], "a.html")), /入口檔案太大/);
});

test("長入口檔安裝後仍完整", async () => {
  const loaded = await s.loadSingleHtmlCustomApp(new File(["a".repeat(1800000) + "尾"], "長頁.html"));
  s.installCustomApp(loaded);
  assert.equal(s.getInstalledCustomApp(loaded.id)?.entryHtml.at(-1), "尾");
});

test("匯出獨立圖示不覆蓋包裡原有的 icon.png", async () => {
  const source = app("icon", {}, { "icon.png": { path: "icon.png", mime: "image/png", dataUrl: png(3) } });
  source.iconDataUrl = "data:image/png;base64,AQ==";
  const back = await s.loadCustomAppPackage(await createCustomAppPackageFile(source));
  assert.equal(back.iconDataUrl, source.iconDataUrl);
  assert.equal(back.assets["icon.png"].dataUrl, png(3));
});

test("更新已安裝的 APP 不因新認得的主標籤被擋；新安裝照擋", () => {
  const scene = { extensions: { chat: { scenes: [{ id: "d", tag: "tide" }] } } };
  s.saveInstalledCustomApps([app("keep-a", scene), app("keep-b", { primaryTags: ["tide"] })]);
  assert.doesNotThrow(() => s.installCustomApp(app("keep-a", scene)));
  assert.throws(() => s.installCustomApp(app("keep-c", scene)), /主標籤/);
});

function route(api: string, rest: (query: string, init?: any) => Promise<any>, fetchStub = async () => Response.json({})) {
  const path = `app/api/app-market/${api}/route.ts`;
  const js = ts.transpileModule(readFileSync(path, "utf8"), { fileName: path, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const imports: Record<string, unknown> = {
    "next/server": { NextResponse: Response }, crypto: { default: nodeCrypto, ...nodeCrypto }, "node:crypto": nodeCrypto,
    "@/lib/server/account-auth": { getCurrentAccount: async () => ({ id: "me", displayName: "QA" }) },
    "@/lib/server/supabase-rest": { getSupabaseServerConfig: () => ({ url: "https://example.invalid", key: "k" }), supabaseRestFetch: rest, formatSupabaseRestError: String, encodeSupabaseFilter: encodeURIComponent },
  };
  const out: any = {};
  Function("exports", "require", "fetch", js)(out, (id: string) => imports[id] ?? {}, fetchStub);
  return out;
}
const req = (value: unknown) => ({ json: async () => value });
const row = { id: "a", app_id: "a", name: "星海", package_url: "https://example.invalid/a.zip", package_path: "me/a.zip", author_id: "u", review_status: "approved", install_count: 1 };

test("安裝計數：別的實例先寫入時重讀再加", async () => {
  let count = 1;
  let raced = false;
  const api = route("apps", async (query, init) => {
    if (!init) return { ok: true, data: [{ install_count: count }] };
    if (!raced) { raced = true; count = 5; }
    if (!query.includes(`install_count=eq.${count}&`)) return { ok: true, data: [] };
    count = JSON.parse(init.body).install_count;
    return { ok: true, data: [{ ...row, install_count: count }] };
  });
  assert.equal((await api.PATCH(req({ id: "a", action: "increment_install" }))).status, 200);
  assert.equal(count, 6);
});

test("查重會翻頁查完超過一頁的市集", async () => {
  const catalog = Array.from({ length: 1201 }, (_, i) => ({ id: "n" + i, app_id: "n" + i, name: i === 1200 ? "星海" : "月光" + i }));
  const api = route("apps", async query => {
    const offset = Number(query.match(/offset=(\d+)/)?.[1] ?? 0);
    return { ok: true, data: catalog.slice(offset, offset + 1000) };
  });
  assert.equal((await api.POST(req({ validateOnly: true, name: "星海" }))).status, 409);
});

test("下載：拿不到網址不記次數，成功才記", async () => {
  for (const [signed, expected] of [[false, 0], [true, 1]] as const) {
    let logged = 0;
    const api = route("download", async (query, init) => {
      if (init) logged += 1;
      return { ok: true, data: query.startsWith("custom_app_market_apps") ? [{ ...row, package_url: "" }] : [] };
    }, async () => Response.json(signed ? { signedURL: "/signed" } : {}));
    await api.POST(req({ id: "a" }));
    assert.equal(logged, expected);
  }
});
