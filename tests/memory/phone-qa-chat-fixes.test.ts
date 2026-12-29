// 工坊對話：重試與修改的輪次、壓縮與刪除、提交提案、多分頁存檔（模型、GitHub、資料庫都是替身）
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as clip from "../../lib/clip-text";

const js = ts.transpileModule(readFileSync("lib/qa-chat-store.ts", "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

/** 只有 get／put 的小資料庫：交易排隊執行、讀寫都複製一份 */
function fakeDb() {
    const rows = new Map<string, unknown>();
    const reads: string[] = [];
    let queue = Promise.resolve();
    const db = {
        rows, reads,
        open() {
            const request: any = {};
            const transaction = () => {
                const jobs: Array<() => void> = [];
                const tx: any = {
                    objectStore: () => ({
                        get: (key: string) => {
                            const get: any = {};
                            jobs.push(() => { reads.push(key); get.result = structuredClone(rows.get(key)); get.onsuccess?.(); });
                            return get;
                        },
                        put: (value: unknown, key: string) => { jobs.push(() => { rows.set(key, structuredClone(value)); }); },
                    }),
                };
                queue = queue.then(() => new Promise<void>((done) => setImmediate(() => {
                    for (let i = 0; i < jobs.length; i++) jobs[i]();
                    tx.oncomplete?.();
                    done();
                })));
                return tx;
            };
            setImmediate(() => { request.result = { transaction, close() {} }; request.onsuccess?.(); });
            return request;
        },
    };
    return db;
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const flush = async () => { for (let i = 0; i < 20; i++) await tick(); };
const gate = () => { let open!: (value?: unknown) => void; const wait = new Promise<any>((r) => { open = r; }); return { open, wait }; };
const answer = async (o: any) => { o.callbacks.onDelta("完成"); o.onContext({ role: "assistant", content: "完成" }); };
const offline = async () => { throw new Error("offline"); };
const proposal = (message = "甲案") => ({ message, files: [{ path: "a.txt", content: "內容" }] });
const commit = { sha: "fixture", branch: "work", htmlUrl: "https://fixture.invalid", parentSha: "p", fileCount: 1 };
const stage = async (o: any) => { o.callbacks.onStageCommit(proposal()); await answer(o); };

function load(db?: ReturnType<typeof fakeDb>) {
    const local = new Map<string, string>();
    const opts: any = {
        agent: answer, compact: async () => "摘要裡的舊約定", commit: async () => commit,
        repo: { owner: "someone", repo: "alpha" }, calls: [] as any[], commits: [] as string[],
    };
    const imports: Record<string, unknown> = {
        "./clip-text": clip,
        "./storage-health": { reportStorageFailure() {} },
        "./qa-agent-engine": {
            callQaAgent: async (_h: unknown, o: any) => { opts.calls.push(o.context); return opts.agent(o); },
            compactQaContext: (entries: unknown) => opts.compact(entries),
            formatQaErrorMessage: String,
        },
        "./qa-agent-tools": { findQaTool: () => null, formatQaToolSubtitle: () => "" },
        "./qa-github": { loadQaGithubConfig: () => opts.repo },
        "./qa-github-write": {
            commitQaFiles: (config: any) => { opts.commits.push(config.repo); return opts.commit(); },
            revertQaCommit: async () => {},
        },
    };
    const s: any = {};
    Function("exports", "require", "indexedDB", "localStorage", js)(s, (id: string) => imports[id], db, {
        getItem: (k: string) => local.get(k) ?? null,
        setItem: (k: string, v: string) => { local.set(k, v); },
    });
    const sessions = (): any[] => s.getQaChatSnapshot().sessions;
    const active = () => sessions().find((x) => x.id === s.getQaChatSnapshot().activeSessionId);
    const last = () => active().messages.at(-1);
    const sent = () => JSON.stringify(opts.calls.at(-1));
    return { s, opts, sessions, active, last, sent };
}

test("存檔：兩個分頁各新增的都留著，別頁刪掉的不復活；沒人寫過時不整份讀回", async () => {
    const db = fakeDb();
    const a = load(db), b = load(db);
    await Promise.all([a.s.hydrateQaChat(), b.s.hydrateQaChat()]);
    const one = a.s.createQaSession(); await flush();
    const two = b.s.createQaSession(); await flush();
    const c = load(db); await c.s.hydrateQaChat();
    assert.deepEqual(c.sessions().map((x) => x.id).sort(), [one, two].sort());
    a.s.renameQaSession(one, "改名"); await flush();
    b.s.deleteQaSession(one); await flush();
    a.s.createQaSession(); await flush();
    const d = load(db); await d.s.hydrateQaChat();
    assert.ok(!d.sessions().some((x) => x.id === one));
    assert.equal(d.sessions().length, 2);
    db.reads.length = 0;
    d.s.createQaSession(); await flush();
    assert.deepEqual(db.reads, ["rev"]);
});

test("存檔：讀檔前就新增、開庫失敗後新增，舊對話都不會被蓋掉", async () => {
    const db = fakeDb();
    const a = load(db);
    const old = a.s.createQaSession(); await flush();
    const b = load(db);
    const loading = b.s.hydrateQaChat();
    const early = b.s.createQaSession();
    await loading; await flush();
    assert.equal(b.active().id, early);
    assert.ok(b.sessions().some((x) => x.id === old));
    const c = load(db);
    const open = db.open;
    db.open = () => { throw new Error("offline"); };
    await c.s.hydrateQaChat();
    db.open = open;
    c.s.createQaSession(); await flush();
    const d = load(db); await d.s.hydrateQaChat();
    assert.equal(d.sessions().length, 3);
});

test("超過 30 個：置頂的不淘汰", () => {
    const { s, sessions } = load();
    const pinned = s.createQaSession();
    s.toggleQaSessionPin(pinned);
    for (let i = 0; i < 40; i++) s.createQaSession();
    assert.equal(sessions().length, 30);
    assert.ok(sessions().some((x) => x.id === pinned));
});

test("重試過的訊息：儲存修改與修改重送都對到原本那一輪", async () => {
    const { s, opts, active, last, sent } = load();
    opts.agent = offline;
    await s.sendQaMessage("舊約定");
    opts.agent = answer;
    await s.retryQaMessage(last().id);
    const first = active().messages[0];
    assert.ok(s.updateQaMessageContent(active().id, first.id, "新約定").ok);
    assert.equal(active().context[0].content, "新約定");
    assert.ok(s.editAndResendQaMessage(active().id, first.id, "第三版").ok);
    await flush();
    assert.doesNotMatch(sent(), /舊約定|新約定/);
});

test("失敗後又聊了別的：重試指明原本那則，改掉原文時指令一起拿掉", async () => {
    const { s, opts, active, last, sent } = load();
    opts.agent = offline;
    await s.sendQaMessage("船票");
    const failed = last().id;
    opts.agent = answer;
    await s.sendQaMessage("換題目");
    await s.retryQaMessage(failed);
    assert.match(sent(), /這一則是：船票/);
    s.updateQaMessageContent(active().id, active().messages[0].id, "車票");
    assert.doesNotMatch(JSON.stringify(active().context), /船票/);
});

test("修改重送失敗：舊問答還在；重試成功才取代", async () => {
    const { s, opts, active, last, sent } = load();
    await s.sendQaMessage("甲");
    opts.agent = offline;
    s.editAndResendQaMessage(active().id, active().messages[0].id, "乙");
    await flush();
    assert.deepEqual(active().messages.map((m: any) => m.content), ["甲", "完成", "乙", ""]);
    opts.agent = answer;
    await s.retryQaMessage(last().id);
    await flush();
    assert.deepEqual(active().messages.map((m: any) => m.content), ["乙", "完成"]);
    assert.doesNotMatch(sent(), /甲/);
});

test("壓縮過的舊訊息重送：不帶舊摘要", async () => {
    const { s, active, sent } = load();
    s.setQaContextBudgetChars(2000);
    await s.sendQaMessage("舊約定" + "x".repeat(2000));
    assert.ok(s.editAndResendQaMessage(active().id, active().messages[0].id, "取消").ok);
    await flush();
    assert.doesNotMatch(sent(), /舊約定/);
});

test("送出前整理上下文時：不重入、重試不被吞、刪除或停止後不打模型", async () => {
    const { s, opts, active, last } = load();
    s.setQaContextBudgetChars(2000);
    opts.agent = offline;
    await s.sendQaMessage("甲");
    const failed = last().id;
    opts.agent = answer;
    let wait = gate();
    opts.compact = () => wait.wait;
    let running = s.sendQaMessage("x".repeat(2000));
    await s.sendQaMessage("x".repeat(2000));
    await s.retryQaMessage(failed);
    assert.ok(active().messages.find((m: any) => m.id === failed).error);
    s.stopQaGeneration();
    wait.open("摘要"); await running;
    assert.equal(opts.calls.length, 1);
    assert.equal(last().role, "user");
    wait = gate();
    running = s.sendQaMessage("x".repeat(2000));
    s.deleteQaSession(active().id);
    wait.open("摘要"); await running;
    assert.equal(opts.calls.length, 1);
});

test("整理期間清掉工具紀錄：舊摘要作廢", async () => {
    const { s, opts, active } = load();
    s.setQaContextBudgetChars(2000);
    opts.agent = async (o: any) => { o.onContext({ role: "tool", name: "讀取", content: "舊資料" }); await answer(o); };
    await s.sendQaMessage("甲");
    const wait = gate();
    let compactions = 0;
    opts.compact = async () => (compactions++ ? "摘要" : wait.wait);
    opts.agent = answer;
    const running = s.sendQaMessage("x".repeat(1998));
    await tick();
    s.clearQaToolHistory();
    wait.open("舊資料"); await running;
    assert.doesNotMatch(JSON.stringify(active().context), /舊資料/);
});

test("刪掉回覆中的對話會中止；馬上停止不留空白回覆；中斷的工具標成未完成", async () => {
    const { s, opts, active, last } = load();
    let aborted = false;
    opts.agent = async (o: any) => { s.deleteQaSession(active().id); aborted = o.signal.aborted; };
    await s.sendQaMessage("甲");
    assert.ok(aborted);
    opts.agent = async () => { s.stopQaGeneration(); throw new Error("abort"); };
    await s.sendQaMessage("乙");
    assert.equal(last().role, "user");
    opts.agent = async (o: any) => { o.callbacks.onToolStart("讀取", {}); throw new Error("offline"); };
    await s.sendQaMessage("丙");
    assert.equal(last().tools[0].success, false);
    assert.equal(last().segments[0].tool.running, false);
});

test("提案：串流收尾不復活；同輪第二張不蓋掉第一張", async () => {
    const { s, opts, active, last } = load();
    opts.agent = async (o: any) => { o.callbacks.onStageCommit(proposal()); s.cancelQaCommit(last().id); await answer(o); };
    await s.sendQaMessage("取消");
    assert.equal(last().pendingCommit.status, "canceled");
    opts.agent = async (o: any) => { o.callbacks.onStageCommit(proposal()); await s.applyQaCommit(last().id); await answer(o); };
    await s.sendQaMessage("套用");
    assert.equal(last().pendingCommit.status, "applied");
    opts.agent = async (o: any) => { o.callbacks.onStageCommit(proposal("甲案")); o.callbacks.onStageCommit(proposal("乙案")); await answer(o); };
    await s.sendQaMessage("兩張");
    assert.deepEqual(active().messages.slice(-2).map((m: any) => m.pendingCommit.proposal.message), ["甲案", "乙案"]);
});

test("提案：換了倉庫或分支就擋下，切回來可套用、舊錯誤清掉；沒連線撤銷有說明", async () => {
    const { s, opts, last } = load();
    opts.agent = stage;
    await s.sendQaMessage("甲");
    for (const repo of [{ owner: "someone", repo: "beta" }, { owner: "someone", repo: "alpha", branch: "dev" }]) {
        opts.repo = repo;
        await s.applyQaCommit(last().id);
        assert.equal(last().pendingCommit.status, "pending");
        assert.match(last().pendingCommit.error, /跟提案不同/);
    }
    assert.equal(opts.commits.length, 0);
    opts.repo = { owner: "someone", repo: "alpha" };
    await s.applyQaCommit(last().id);
    assert.equal(last().pendingCommit.status, "applied");
    assert.equal(last().pendingCommit.error, undefined);
    opts.repo = null;
    await s.revertQaAppliedCommit(last().id);
    assert.equal(last().pendingCommit.status, "applied");
    assert.ok(last().pendingCommit.error);
});
