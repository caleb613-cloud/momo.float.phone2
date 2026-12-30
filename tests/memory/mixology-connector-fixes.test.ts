// 特調聯結器：GET 參數只編一次、動不到主機；金鑰不進雲端備份
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { kvGet, kvSet, hydrateKvDb } from "../../lib/kv-db";
import * as backup from "../../lib/data-management/backup";
import { importSource } from "../../lib/data-management/idb";
import { buildMixConnectorRequest } from "../../lib/mixology/connectors";

const KEY = "mixology_connectors_v1";
const conn = (url: string): any => ({ id: "k", name: "tts", url, method: "GET", response: "text", headers: {}, body: "", createdAt: 1, updatedAt: 1 });
const at = (url: string, params: Record<string, string>) => buildMixConnectorRequest(conn(url), params).url;
const base = "https://example.invalid/say";

test("機括已經編碼過的值不再編一次", () => {
    assert.equal(at(`${base}?text={{text}}`, { text: "%E8%8C%B6%20a%26b" }), `${base}?text=%E8%8C%B6%20a%26b`);
    assert.equal(at(`${base}?text={{text}}`, { text: "a+b%23" }), `${base}?text=a+b%23`);
});

test("一次帶入整串參數照原樣送，混進的換行、空格、井號另外編", () => {
    assert.equal(at(`${base}?{{query}}`, { query: "a=1&b=2" }), `${base}?a=1&b=2`);
    assert.equal(at(`${base}?v=1&{{query}}`, { query: "a=%20&b=2" }), `${base}?v=1&a=%20&b=2`);
    assert.equal(at(`${base}?{{query}}`, { query: "a=甲 乙\r\n&b=#c" }), `${base}?a=%E7%94%B2%20%E4%B9%99%0D%0A&b=%23c`);
});

test("一般文字照舊編碼", () => {
    for (const text of ["茶&咖啡", "C++", "早#晚", "甲\n乙", "100%", "50% off", "a=1&b=2"]) {
        assert.equal(new URL(at(`${base}?text={{text}}`, { text })).searchParams.get("text"), text);
    }
    assert.equal(at(`${base}?{{flag}}`, { flag: "茶&咖啡" }), `${base}?${encodeURIComponent("茶&咖啡")}`);
});

test("值改不到主機名稱，路徑裡的換行不會被吃掉", () => {
    for (const [url, value] of [
        ["https://example.invalid{{v}}", ".other.invalid/x"],
        ["https://example.invalid{{v}}", "@other.invalid/x"],
        ["https://{{v}}.example.invalid/say", "other.invalid/"],
        ["https://{{v}}.example.invalid/say", "a@other.invalid"],
    ]) assert.throws(() => buildMixConnectorRequest(conn(url), { v: value }), url + " " + value);
    assert.equal(at("https://example.invalid{{v}}", { v: "/a/b" }), "https://example.invalid/a/b");
    assert.equal(at("https://{{v}}.example.invalid/say", { v: "tw" }), "https://tw.example.invalid/say");
    assert.equal(at("https://{{v}}/say", { v: "api.example.invalid:8080" }), "https://api.example.invalid:8080/say");
    assert.equal(at("https://example.invalid/{{v}}", { v: "甲/乙\n丙" }), "https://example.invalid/甲/乙%0A丙");
});

test("雲端備份不帶聯結器，自己匯出的檔照帶；還原雲端不清掉手機上的", async () => {
    await hydrateKvDb();
    const mine = JSON.stringify([{ ...conn(base), headers: { Authorization: "SYNTHETIC-ONLY" } }]);
    kvSet(KEY, mine);
    kvSet("mixology_recipes_v1", "[]");
    const creative = backup.getBackupModules(["creative"])[0];
    const keys = async (options: object) => (await backup.buildSingleModulePayload(creative, options)).payload.sources
        .flatMap((source: any) => (source.records ?? []).map((record: any) => record.key));
    const cloud = await keys({ forCloud: true });
    assert.ok(cloud.includes("mixology_recipes_v1"));
    assert.ok(!cloud.includes(KEY));
    assert.ok((await keys({})).includes(KEY));
    await importSource({ type: "kv", records: [{ key: "mixology_recipes_v1", value: "[]" }] } as never, true, undefined, undefined, false, true);
    assert.equal(kvGet(KEY), mine);
});
