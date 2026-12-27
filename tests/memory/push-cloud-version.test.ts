import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

(globalThis as Record<string, unknown>).location ??= { origin: "https://float.test" };
const LATEST = JSON.parse(readFileSync("public/ai-phone-push/version.json", "utf8")).version as string;
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();

type Health = Record<string, unknown> | "down" | "error";
let health: Health = {};
let calls: string[] = [];
globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("version.json")) return Response.json({ version: LATEST });
    if (health === "down") throw new TypeError("Failed to fetch");
    if (health === "error") return Response.json({ ok: false, error: "x" }, { status: 500 });
    return Response.json({ ok: true, schemaVersion: 3, ...health });
}) as typeof fetch;

async function setup(subscribed = true) {
    const { kvSet, kvRemove } = await import("../../lib/kv-db");
    const { saveCloudBackupConfig, loadCloudBackupConfig } = await import("../../lib/cloud-backup/config");
    const { markAccountPushSubscribed } = await import("../../lib/push-client");
    const url = "https://abcdefghijklmnopqrst.supabase.co";
    saveCloudBackupConfig({ ...loadCloudBackupConfig(), url, key: "fake-key" });
    kvSet("personal_push_cloud_state_v1", JSON.stringify({ enabled: true, projectRef: "abcdefghijklmnopqrst", url, schemaVersion: 3 }));
    kvRemove("personal_push_version_check_v1");
    markAccountPushSubscribed(subscribed);
    calls = [];
    return import("../../lib/personal-push-version");
}

test("雲端推送：部署包的版本標記跟著內容走，忘了重新打包會被擋下", async () => {
    // @ts-expect-error 打包用的 .mjs 沒有型別
    const { buildBundle, bundleVersion } = await import("../../scripts/personal-push-bundle.mjs");
    const lf = (text: string) => text.replaceAll("\r\n", "\n");
    for (const [output, text] of buildBundle().files as [string, string][]) {
        assert.equal(lf(readFileSync(output, "utf8")), lf(text), `${output} 沒有重新打包，請跑 npm run push:build-dist`);
    }
    assert.ok(readFileSync("public/ai-phone-push/gateway.mjs", "utf8").includes(`BUNDLE_VERSION = "${LATEST}"`));
    assert.notEqual(bundleVersion(["a", "b"]), bundleVersion(["a", "c"]));
    assert.equal(bundleVersion(["a\r\nb"]), bundleVersion(["a\nb"]));
});

test("雲端推送：新版不提醒；一天最多查一次", async () => {
    const m = await setup();
    health = { bundleVersion: LATEST };
    assert.equal(await m.checkPushCloudVersionDaily(NOW), false);
    assert.equal(m.isPushCloudOutdated(), false);
    const before = calls.length;
    assert.equal(before, 2);
    await m.checkPushCloudVersionDaily(NOW + DAY / 2);
    assert.equal(calls.length, before);
    await m.checkPushCloudVersionDaily(NOW + DAY);
    assert.equal(calls.length, before + 2);
});

test("雲端推送：舊函式沒回報就是舊版，提醒過同一版不再跳，部署完標籤消失", async () => {
    const m = await setup();
    health = {};
    assert.equal(await m.checkPushCloudVersionDaily(NOW), true);
    assert.equal(m.isPushCloudOutdated(), true);
    m.markPushCloudReminded();
    assert.equal(await m.checkPushCloudVersionDaily(NOW + 1000), false);
    assert.equal(await m.checkPushCloudVersionDaily(NOW + DAY), false);
    assert.equal(m.isPushCloudOutdated(), true); // 標籤留著，直到重新部署
    m.clearPushCloudOutdated();
    assert.equal(m.isPushCloudOutdated(), false);
    health = { bundleVersion: LATEST };
    assert.equal(await m.checkPushCloudVersionDaily(NOW + 2 * DAY), false);
    assert.equal(m.isPushCloudOutdated(), false);
});

test("雲端推送：連不上或回錯誤不算舊版，也不會洗掉已經查到的結果", async () => {
    const m = await setup();
    for (const state of ["down", "error"] as const) {
        health = state;
        assert.equal(await m.checkPushCloudVersionDaily(NOW + (state === "down" ? 0 : DAY)), false);
        assert.equal(m.isPushCloudOutdated(), false);
    }
    health = { bundleVersion: "older" };
    assert.equal(await m.checkPushCloudVersionDaily(NOW + 2 * DAY), true);
    health = "down";
    await m.checkPushCloudVersionDaily(NOW + 3 * DAY);
    assert.equal(m.isPushCloudOutdated(), true);
});

test("雲端推送：沒開離線推送的人不查", async () => {
    const m = await setup(false);
    assert.equal(await m.checkPushCloudVersionDaily(NOW), false);
    assert.equal(calls.filter(url => url.includes("version.json") || url.includes("health")).length, 0);
});
