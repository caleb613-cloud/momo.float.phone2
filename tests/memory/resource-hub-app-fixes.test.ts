// 資源集市：送花、上傳、審核、貢獻牆與排版清除的查錯修正
import "./helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import { hydrateKvDb, kvGet, kvSet } from "../../lib/kv-db";
import { clearMarkupRange } from "../../components/resource-hub/rich-editor";
import * as flowers from "../../lib/resource-hub-flowers";
import * as upload from "../../lib/resource-hub-upload";
import * as review from "../../lib/resource-hub-review";
import * as contrib from "../../lib/community-contrib";
import { stripAssetImageMark, RESOURCE_HUB_DEFAULT_SOURCE } from "../../lib/resource-hub-types";

const SENT = "ai_phone_resource_hub_flowers_sent_v1";
const SEEN_V1 = "ai_phone_resource_hub_flowers_seen_v1";
const RECORDS = "ai_phone_resource_hub_my_uploads_v1";
const EP = "https://hub.test";
const reply = (body: unknown, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const serve = (fn: (url: string, init?: RequestInit) => Response) => {
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => fn(String(url), init)) as typeof fetch;
};
const record = (path: string) => ({ path, name: "舊名", ownerKey: "k", uploadedAt: "2024-01-01T00:00:00Z" });
const today = () => {
    const d = new Date(), pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

test.before(async () => {
    serve(() => reply({}));
    await hydrateKvDb();
    upload.saveUploadConfig({ githubToken: "test-only", endpoint: EP });
});
test.beforeEach(() => { kvSet(SENT, "{}"); kvSet(RECORDS, "[]"); });

test("送花：舊版只記路徑的記錄當天仍算送過；不同服務分開算", async () => {
    let count = 0;
    serve(() => { count++; return reply({ ok: true }); });
    kvSet(SENT, JSON.stringify({ old: today() }));
    assert.equal(await flowers.sendFlower(EP, "old"), false);
    assert.equal(await flowers.sendFlower(EP, "a/b"), true);
    assert.equal(flowers.hasSentFlowerToday("a/b", "https://other.test"), false);
    assert.equal(await flowers.sendFlower("https://other.test", "a/b"), true);
    assert.equal(count, 2);
});

test("送花：空回應不記、連按只送一次、already 算送過", async () => {
    let count = 0;
    serve(() => { count++; return reply({}); });
    assert.equal(await flowers.sendFlower(EP, "x"), false);
    assert.equal(flowers.hasSentFlowerToday("x", EP), false);
    serve(() => { count++; return reply({ ok: true, already: true }); });
    assert.deepEqual(await Promise.all([flowers.sendFlower(EP, "x"), flowers.sendFlower(EP, "x")]), [false, false]);
    assert.equal(flowers.hasSentFlowerToday("x", EP), true);
    assert.equal(count, 2);
});

test("花數：按倉庫分開；舊記錄只給預設倉庫；不收小數和負數", async () => {
    kvSet(SEEN_V1, JSON.stringify({ a: 9 }));
    serve(() => reply({ a: 1, b: 1.5, c: -2 }));
    assert.deepEqual(await flowers.fetchFlowerCounts(RESOURCE_HUB_DEFAULT_SOURCE), { a: 9, b: 0, c: 0 });
    assert.equal((await flowers.fetchFlowerCounts({ owner: "qa", repo: "demo", branch: "main" })).a, 1);
    assert.equal(kvGet(SEEN_V1), JSON.stringify({ a: 9 }));
});

test("上傳、編輯、下架：沒有成功確認就不改本機記錄", async () => {
    serve(() => reply("<html>retry</html>"));
    const payload = { folder: "分類", name: "新", author: "", description: "", files: [] };
    await assert.rejects(upload.uploadViaService(EP, payload), /成功確認/);
    upload.mergeMyUploads([record("p")]);
    await assert.rejects(upload.editViaService(EP, record("p"), { title: "改", author: "", description: "", addFiles: [], removeFiles: [] }), /成功確認/);
    await assert.rejects(upload.ownerDeleteViaService(EP, record("p")), /成功確認/);
    assert.deepEqual(upload.loadMyUploads().map(r => r.name), ["舊名"]);
    serve(() => reply({ ok: true }));
    await upload.ownerDeleteViaService(EP, record("p"));
    assert.equal(upload.loadMyUploads().length, 0);
});

test("上傳服務只回作品位置也算成功：管理憑證留下、只送一次", async () => {
    let sent = 0;
    const payload = { folder: "分類", name: "新", author: "", description: "", files: [] };
    serve(() => { sent += 1; return reply({ path: "資源/分類/新的" }); });
    assert.deepEqual(await upload.uploadViaService(EP, payload), { merged: false, prUrl: undefined });
    assert.equal(sent, 1);
    const [saved] = upload.loadMyUploads();
    assert.equal(saved.path, "資源/分類/新的");
    assert.ok(saved.ownerKey);
    kvSet(RECORDS, "[]");
    for (const body of [{ path: "" }, { path: "/upload" }, { path: "資源/分類/新的", error: "失敗" }]) {
        serve(() => reply(body));
        await assert.rejects(upload.uploadViaService(EP, payload));
    }
    assert.equal(upload.loadMyUploads().length, 0);
});

test("本機投稿記錄：同批重複只留一筆，超過 200 筆不丟", () => {
    upload.mergeMyUploads([record("a"), record("a")]);
    upload.mergeMyUploads(Array.from({ length: 205 }, (_, i) => record(String(i))));
    assert.equal(upload.loadMyUploads().length, 206);
});

test("名稱與檔名：不切半個表情；非圖片保留 .asset", () => {
    assert.equal(upload.safeSegment("a".repeat(59) + "😀"), "a".repeat(59));
    assert.deepEqual(["q.asset.json", "花.asset.PNG"].map(stripAssetImageMark), ["q.asset.json", "花.PNG"]);
});

test("審核預覽：翻頁、刪除的檔案、空檔", async () => {
    const file = (i: number, status = "added") => ({ filename: `${i}.txt`, status, contents_url: `https://blob.test/${i}` });
    serve(url => {
        if (url.includes("/files")) return reply(url.includes("page=2") ? [file(100, "removed")] : Array.from({ length: 100 }, (_, i) => file(i)));
        return reply({ size: 0, encoding: "base64", content: "" });
    });
    const files = await review.fetchShareSubmissionFiles(1);
    assert.equal(files.length, 101);
    assert.equal(files[0].note, "空檔案");
    assert.match(files[100].note || "", /刪除/);
});

test("自動審核開關：只有設定檔不存在才新建；讀失敗或壞檔不寫", async () => {
    let writes = 0, get = () => reply({ sha: "s", content: btoa("{bad") });
    serve((_url, init) => { if (init?.method === "PUT") { writes++; return reply({}); } return get(); });
    await assert.rejects(review.setAutoApprove(true), /沒有做任何改動/);
    get = () => reply({ message: "boom" }, 500);
    await assert.rejects(review.setAutoApprove(true));
    assert.equal(writes, 0);
    get = () => reply({ message: "Not Found" }, 404);
    await review.setAutoApprove(true);
    assert.equal(writes, 1);
});

test("找回申請：欄位留空不吃下一行", () => {
    const parse = (body: string) => review.parseShareClaim({ number: 1, title: review.SHARE_CLAIM_TITLE_PREFIX, body, author: "u", createdAt: "" });
    const hash = `新鑰匙指紋：${"a".repeat(64)}`;
    assert.equal(parse(`資源路徑：\n${hash}`), null);
    const claim = parse(`資源路徑：分類/我的 作品\r\n${hash}\r\n申請人：\r\n申請編號：\r\n證明倉庫：qa/demo`);
    assert.deepEqual([claim?.entryPath, claim?.nickname, claim?.claimId, claim?.vaultRepo], ["分類/我的 作品", "匿名", undefined, "qa/demo"]);
});

test("貢獻牆：壞項目和壞編號只丟自己，照實際時刻排序；倉庫網址清乾淨", () => {
    const wall = contrib.parseContribWallJson(JSON.stringify({ items: [null, { number: -1, title: "x" }, { number: 1.5, title: "x" },
        { number: 1, title: "x", mergedAt: "2025-01-01T00:01:00+08:00" }, { number: 2, title: "y", mergedAt: "2024-12-31T23:59:00Z" }] }));
    assert.deepEqual(wall?.map(item => item.number), [2, 1]);
    assert.equal(contrib.normalizeForkRepo(" https://github.com/qa/demo.git/ "), "qa/demo");
});

test("清除格式：和貼紙同名的字是普通文字，不影響位置", () => {
    assert.equal(clearMarkupRange("[粗]甲花乙[/粗]", 1, 2), "[粗]甲[/粗]花[粗]乙[/粗]");
});
