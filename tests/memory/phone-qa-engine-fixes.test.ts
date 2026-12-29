// 工坊：引擎、GitHub 讀寫與紀錄的查錯修正（全部用假回應，不連外）
import "./helpers/env";
import "./helpers/fake-idb";
import test from "node:test";
import assert from "node:assert/strict";
import * as qa from "../../lib/qa-agent-tools";
import * as gh from "../../lib/qa-github";
import { createQaPullRequest } from "../../lib/qa-github-write";
import { createQaStreamFilter, hasTruncatedDirective, callQaAgent, compactQaContext } from "../../lib/qa-agent-engine";
import { QA_FAQ_DOC_MD, readQaFaqPage } from "../../lib/qa-faq";
import { setQaPageChars } from "../../lib/qa-prefs";
import { pushApiLog, getQaApiLogs } from "../../lib/api-log-store";
import { hydrateKvDb, kvGet, kvSet } from "../../lib/kv-db";
import { IFRAME_ERROR_CAPTURE_SCRIPT } from "../../lib/qa-iframe-error-bridge";

const cfg = { owner: "fixture", repo: "work", branch: "topic", token: "fixture-token", apiBase: "https://fixture.invalid" };
const json = (v: unknown, init?: ResponseInit) => new Response(JSON.stringify(v), init);
const net = (fn: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
    globalThis.fetch = (async (u: unknown, init?: RequestInit) => fn(String(u), init)) as typeof fetch;
};
const call = (name: string, args: Record<string, unknown>) => qa.runQaToolCall({ name, args });
const query = async (kind: string, number?: number) => (await call("倉庫查詢", { kind, number })).resultForModel;

test.before(async () => {
    net(() => { throw Error("offline"); });
    await hydrateKvDb();
    gh.saveQaGithubConfig(cfg);
});

// ── 暫存區 ──
test("QW84 提交暫存區依倉庫和分支隔開，切回來還在；舊資料照樣讀得到", async () => {
    kvSet("ai_phone_qa_commit_staging_v1", JSON.stringify([["old.txt", "舊暫存"]]));
    assert.match((await call("讀取", { type: "repo", path: "old.txt" })).resultForModel, /舊暫存/);
    await call("寫入", { type: "repo", path: "a.txt", content: "只在甲" });
    for (const other of [{ ...cfg, repo: "other" }, { ...cfg, branch: "side" }]) {
        gh.saveQaGithubConfig(other);
        const r = await call("編輯", { type: "repo", path: "a.txt", find: "只在甲", replace: "新" });
        assert.doesNotMatch(r.resultForModel, /✓/);
        assert.doesNotMatch((await call("清單", {})).resultForModel, /a\.txt|old\.txt/);
        await call("發布", { type: "repo", clear: true });
    }
    gh.saveQaGithubConfig(cfg);
    assert.match((await call("清單", {})).resultForModel, /old\.txt/);
    assert.match((await call("編輯", { type: "repo", path: "a.txt", find: "只在甲", replace: "新" })).resultForModel, /✓/);
    assert.ok((kvGet("ai_phone_qa_commit_staging_v1") || "").includes("舊暫存"));
    await call("發布", { type: "repo", clear: true });
});

// ── GitHub 讀取 ──
test("QW105 超過 1MB 的檔案改取原檔；取不到就明講", async () => {
    net((_u, init) => /raw/.test(String((init?.headers as Record<string, string>).Accept))
        ? new Response("完整內容", { headers: { "Content-Type": "application/vnd.github.raw+json" } })
        : json({ type: "file", size: 1_200_000, encoding: "none", content: "" }));
    assert.equal((await gh.readQaGithubFile(cfg, "big.txt")).text, "完整內容");
    net((_u, init) => /raw/.test(String((init?.headers as Record<string, string>).Accept))
        ? new Response("", { status: 403 })
        : json({ type: "file", size: 1_200_000, encoding: "none", content: "" }));
    await assert.rejects(gh.readQaGithubFile(cfg, "big.txt"), /檔案太大/);
});

test("QW104 raw 回應是 JSON 陣列時當檔案內容", async () => {
    net(() => json([1, 2], { headers: { "Content-Type": "application/vnd.github.raw+json" } }));
    assert.equal((await gh.readQaGithubFile(cfg, "a.json")).text, "[1,2]");
});

const item = { number: 1, title: "清單", body: "正文", state: "open", head: { ref: "topic" }, base: { ref: "main" }, comments: 131, changed_files: 51 };
const paged = (url: string, count: number, make: (i: number) => unknown) => {
    const u = new URL(url);
    const size = Number(u.searchParams.get("per_page")) || 30, n = Number(u.searchParams.get("page")) || 1, start = size * (n - 1);
    return json(Array.from({ length: Math.max(0, Math.min(count - start, size)) }, (_, i) => make(start + i + 1)),
        { headers: start + size < count ? { Link: `<${url}>; rel="next"` } : {} });
};

test("QW106-108 清單跨頁", async () => {
    net(u => u.includes("/branches?") ? paged(u, 101, i => ({ name: `分支${i}`, commit: { sha: "sha" } })) : json({ default_branch: "main" }));
    assert.match(await query("branches"), /共 101 個分支/);
    net(u => paged(u, 21, i => ({ ...item, number: i })));
    assert.match(await query("pulls"), /僅顯示前 20 個/);
    net(u => paged(u, 61, i => i < 61 ? { ...item, number: i, pull_request: {} } : { ...item, number: i }));
    assert.match(await query("issues"), /#61 /);
    net(u => paged(u, 400, i => ({ ...item, number: i, pull_request: {} })));
    assert.doesNotMatch(await query("issues"), /沒有 open 狀態的 issue。/);
});

test("QW109-110 詳情用總數，評論取最新", async () => {
    net(u => u.includes("/files?") ? paged(u, 51, i => ({ filename: `檔${i}`, status: "modified" })) : json(item));
    assert.match(await query("pulls", 1), /改動 51 個檔案/);
    net(u => u.includes("/comments?") ? paged(u, 101, i => ({ body: `評論${i}號`, user: { login: "u" } })) : json({ ...item, comments: 101 }));
    const s = await query("issues", 1);
    assert.match(s, /評論 101 條/);
    for (const i of [97, 101]) assert.ok(s.includes(`評論${i}號`), s);
});

test("QW111-112 檔案清單、評論讀不到就明講", async () => {
    net(u => { if (u.includes("/files?")) throw Error("offline"); return json(item); });
    assert.match(await query("pulls", 1), /改動 51 個檔案（清單讀取失敗/);
    net(u => u.includes("/comments?") ? new Response("", { status: 500 }) : json(item));
    const s = await query("issues", 1);
    assert.match(s, /評論讀取失敗/);
    assert.doesNotMatch(s, /無評論/);
});

test("QW113-114 驗證要有倉庫欄位；省略目標分支用預設分支", async () => {
    net(() => json({}));
    assert.equal((await gh.validateQaGithubConfig(cfg)).ok, false);
    let base = "";
    net((_u, init) => { if (init?.method === "POST") base = JSON.parse(String(init.body)).base; return json({ number: 1, default_branch: "main" }); });
    await createQaPullRequest(cfg, { head: "topic", title: "測試" });
    assert.equal(base, "main");
});

// ── 引擎 ──
async function api(native: boolean, replies: unknown[]) {
    const s = await import("../../lib/settings-storage");
    s.saveApiConfigs([{ id: "api1", name: "a", provider: "Custom", baseUrl: "http://llm.invalid/v1", apiKey: "k", defaultModel: "m", enableNativeTools: native } as never]);
    const b = s.loadBindingConfig();
    s.saveBindingConfig({ ...b, qaApiConfigId: "api1", globalDefaults: { ...b.globalDefaults, apiConfigId: "api1" } });
    const sent: { messages: { content: string }[] }[] = [];
    net((_u, init) => {
        sent.push(JSON.parse(String(init?.body)));
        const r = (replies.shift() ?? { delta: { content: "結束" }, finish_reason: "stop" }) as object;
        return new Response(`data: ${JSON.stringify({ choices: [r] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    });
    return sent;
}
async function run(native: boolean, replies: unknown[]) {
    const sent = await api(native, replies);
    let text = "";
    const tools: string[] = [];
    await callQaAgent([], { context: [{ role: "user", content: "查一下" }], callbacks: { onDelta: t => { text += t; }, onToolStart: n => { tools.push(n); } } });
    return { sent, text, tools };
}

test("QW88 普通長文被截斷：不多送請求，訊息裡講明", async () => {
    const r = await run(false, [{ delta: { content: "第一步先" }, finish_reason: "length" }]);
    assert.equal(r.sent.length, 1);
    assert.match(r.text, /第一步先[\s\S]*長度上限[\s\S]*繼續/);
});

test("QW92 同一個要求同時寫在內文及原生呼叫只做一次", async () => {
    const r = await run(true, [{
        delta: { content: "[執行動作:清單({})]", tool_calls: [{ index: 0, id: "t", type: "function", function: { name: "list_items", arguments: "{}" } }] },
        finish_reason: "tool_calls",
    }]);
    assert.deepEqual(r.tools, ["清單"]);
    assert.equal(r.sent.length, 2);
});

async function shown(text: string, size: number) {
    let out = "";
    const f = createQaStreamFilter(t => { out += t; });
    for (let i = 0; i < text.length; i += size) await f.push(text.slice(i, i + size));
    await f.flush();
    return out;
}
test("QW93-94 不是指令的方括號原樣保留", async () => {
    for (const text of ["請看[工具呼叫]說明", "請看[如何執行動作](#help)，接著開設定", "[工具呼叫: 說明]在（設定）裡"]) {
        for (const size of [1, 3, 500]) assert.equal(await shown(text, size), text);
        assert.equal(hasTruncatedDirective(text), false, text);
    }
    assert.equal(await shown("甲[執行動作:清單({})]乙", 1), "甲乙");
    assert.equal(hasTruncatedDirective("[執行動作:寫入"), true);
});

test("QW95-97 壓縮時保留結尾與使用者的限制", async () => {
    const cases = [
        [{ role: "user", content: "字".repeat(4000) + "不要送出" }],
        [{ role: "user", content: "見附件", files: [{ name: "說明", content: "字".repeat(4000) + "不要送出" }] }],
        [{ role: "user", content: "不要送出" }, ...Array.from({ length: 39 }, () => ({ role: "tool", content: "字".repeat(4000) }))],
    ];
    for (const entries of cases) {
        const sent = await api(false, [{ delta: { content: "備忘" }, finish_reason: "stop" }]);
        await compactQaContext(entries as never);
        const body = sent[0].messages[1].content;
        assert.ok(body.includes("不要送出"));
        assert.ok(body.length <= 150_200);
    }
});

// ── 文件、紀錄 ──
test("QW98-99 答疑文件", () => {
    assert.doesNotMatch(QA_FAQ_DOC_MD, /停滯超 90 秒會自動中斷並改用整段獲取/);
    setQaPageChars(2000);
    assert.doesNotMatch(readQaFaqPage(1000), /還有內容/);
    assert.match(readQaFaqPage(1), /還有內容/);
});

test("QW100-101 報錯收集", async () => {
    const log = await import("../../lib/qa-error-log");
    const fire = (type: string, extra: object) => window.dispatchEvent(Object.assign(new Event(type), extra));
    fire("unhandledrejection", { reason: 1n });
    assert.equal(log.getQaErrorEntries().at(-1)?.message, "1");
    window.dispatchEvent(new MessageEvent("message", { data: { source: "ai-phone-iframe-error", kind: "unhandledrejection", message: "斷線" } }));
    assert.equal(log.getQaErrorEntries().at(-1)!.kind, "unhandledrejection");
    assert.ok(IFRAME_ERROR_CAPTURE_SCRIPT.includes("unhandledrejection"));
});

test("QW102 日誌不把表情切半", () => {
    pushApiLog({ source: "qa", channel: "qa", model: "m", messages: [{ role: "user", content: "甲".repeat(3999) + "😀" }], rawResponse: "乙".repeat(7999) + "😀" });
    const last = getQaApiLogs().at(-1)!;
    const halfChar = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    assert.doesNotMatch(last.messages[0].content + last.rawResponse, halfChar);
});

test("工具沒做成要標失敗；替換文字照原樣", async () => {
    for (const [name, args] of [["編輯", { type: "repo", path: "a.txt", find: "x" }], ["分支管理", {}], ["寫入", { type: "repo", path: "../a", content: "1" }]] as const) {
        const r = await call(name, args);
        assert.equal(r.success, false, r.resultForModel);
        assert.doesNotMatch(r.resultForModel, /工具執行失敗/);
    }
    await call("寫入", { type: "repo", path: "r.txt", content: "甲乙" });
    assert.equal((await call("編輯", { type: "repo", path: "r.txt", find: "找不到", replace: "1" })).success, false);
    assert.equal((await call("編輯", { type: "repo", path: "r.txt", find: "甲", replace: "$&$&" })).success, true);
    assert.match((await call("讀取", { type: "repo", path: "r.txt" })).resultForModel, /\$&\$&乙/);
    await call("發布", { type: "repo", clear: true });
});
