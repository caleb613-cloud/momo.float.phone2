// 工坊畫面：草稿和附件跟著對話、晚回來的讀檔和驗證、連按、矮螢幕、輪數整數、別的對話在回覆。
import test from "node:test";
import assert from "node:assert/strict";
import { mount, tick, type Node } from "./helpers/mini-mount";

/* eslint-disable @typescript-eslint/no-explicit-any */
const APP = "components/phone-qa-app.tsx";
const byLabel = (nodes: Node[], label: string) => nodes.find(n => n.props["aria-label"] === label)!;
const byClass = (nodes: Node[], name: string) => nodes.filter(n => String(n.props.className ?? "").split(" ").includes(name));
const textOf = (node: any): string => Array.isArray(node) ? node.map(textOf).join("")
    : typeof node === "string" || typeof node === "number" ? String(node) : textOf(node?.props?.children ?? []);

// 整個 App：對話庫換成替身
function app() {
    const notices: string[] = [];
    const sent: { content: string; files?: { name: string }[] }[] = [];
    const listeners: Array<() => void> = [];
    let snapshot: any = { sessions: [{ id: "a", title: "甲", messages: [] }, { id: "b", title: "乙", messages: [] }], activeSessionId: "a", hydrated: true, isGenerating: false, isCompacting: false, contextUsage: 0 };
    const set = (patch: object) => { snapshot = { ...snapshot, ...patch }; listeners.forEach(f => f()); };
    const store = new Proxy({
        getQaChatSnapshot: () => snapshot,
        subscribeQaChat: (f: () => void) => { listeners.push(f); return () => { }; },
        switchQaSession: (id: string) => set({ activeSessionId: id }),
        sendQaMessage: (content: string, _images: unknown, files?: { name: string }[]) => { sent.push({ content, files }); },
        hydrateQaChat: async () => { },
        QA_TEXT_ATTACHMENT_MAX_BYTES: 1024 * 1024, QA_TEXT_ATTACHMENTS_MAX_COUNT: 6, QA_TEXT_ATTACHMENTS_MAX_CHARS: 200_000,
    } as Record<string, unknown>, { get: (target, key: string) => target[key] ?? (() => null) });

    const slots: any[] = [];
    let cursor = 0;
    let effects: Array<() => void> = [];
    const same = (x?: unknown[], y?: unknown[]) => Boolean(x && y && x.length === y.length && x.every((v, i) => Object.is(v, y[i])));
    const useEffect = (fn: any, deps?: unknown[]) => {
        const i = cursor++, prev = slots[i];
        if (prev && same(prev.deps, deps)) return;
        effects.push(() => { prev?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
    };
    const react = {
        useState: (initial: any) => { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial; return [slots[i], (next: any) => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }]; },
        useRef: (current: unknown) => slots[cursor++] ??= { current },
        useCallback: (fn: unknown) => fn, useMemo: (fn: () => unknown) => fn(), memo: (fn: unknown) => fn, useEffect,
        useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get(),
    };
    const render = mount(APP, "PhoneQaApp", { react, "@/lib/qa-chat-store": store });
    const draw = () => {
        let nodes: Node[] = [];
        // 效果可能再改狀態：多畫幾輪到穩定
        for (let i = 0; i < 4; i++) {
            cursor = 0;
            nodes = render({ onClose: () => { }, onNotice: (m: string) => notices.push(m) });
            for (const run of effects.splice(0)) run();
        }
        return nodes;
    };
    const type = (value: string) => byClass(draw(), "qa-composer-input")[0].props.onChange({ target: { value } });
    const pick = (...names: string[]) => draw().find(n => n.type === "input" && n.props.type === "file")!
        .props.onChange({ target: { files: names.map(name => ({ name, size: 6 })) }, currentTarget: {} });
    const chips = () => byClass(draw(), "qa-file-chip").map(n => n.props.title);
    const value = () => byClass(draw(), "qa-composer-input")[0].props.value;
    return { notices, sent, set, draw, type, pick, chips, value, switchTo: (id: string) => { set({ activeSessionId: id }); } };
}

// 讀檔由測試決定什麼時候回來
function heldReader() {
    const held: Array<() => void> = [];
    (globalThis as any).FileReader = class {
        result = "內容"; onload = () => { }; onerror = () => { };
        readAsText() { held.push(() => this.onload()); }
    };
    (globalThis as any).requestAnimationFrame = () => 0;
    return () => held.splice(0).forEach(f => f());
}

test("草稿和附件按對話分開，切回來還在", () => {
    const flush = heldReader();
    const ui = app();
    ui.type("甲的話");
    ui.pick("甲.txt");
    flush();
    ui.switchTo("b");
    assert.equal(ui.value(), "");
    assert.deepEqual(ui.chips(), []);
    ui.type("乙的話");
    byLabel(ui.draw(), "傳送").props.onClick();
    assert.deepEqual(ui.sent, [{ content: "乙的話", files: undefined }]);
    ui.switchTo("a");
    assert.equal(ui.value(), "甲的話");
    assert.deepEqual(ui.chips(), ["甲.txt"]);
});

test("附件還沒讀完就按傳送：讀完一起送；換了對話就取消排隊、附件留在原對話", () => {
    const flush = heldReader();
    const ui = app();
    ui.type("見附檔");
    ui.pick("約定.txt");
    byLabel(ui.draw(), "傳送").props.onClick();
    assert.equal(ui.sent.length, 0);
    assert.equal(byLabel(ui.draw(), "附件讀取中，讀完就傳送").props.disabled, true);
    flush();
    ui.draw();
    assert.deepEqual(ui.sent.map(s => [s.content, s.files?.map(f => f.name)]), [["見附檔", ["約定.txt"]]]);
    assert.deepEqual(ui.chips(), []);

    ui.type("第二則");
    ui.pick("乙.txt");
    byLabel(ui.draw(), "傳送").props.onClick();
    ui.switchTo("b");
    ui.draw();
    flush();
    ui.draw();
    assert.equal(ui.sent.length, 1);
    assert.deepEqual(ui.chips(), []);
    ui.switchTo("a");
    assert.deepEqual(ui.chips(), ["乙.txt"]);
});

test("超過六個和同名附件都講清楚", () => {
    const flush = heldReader();
    const ui = app();
    ui.pick(...Array.from({ length: 7 }, (_, i) => `${i}.txt`));
    flush();
    assert.equal(ui.chips().length, 6);
    assert.match(ui.notices.at(-1)!, /6\.txt.*最多 6 個/);
    ui.switchTo("b");
    ui.pick("甲.txt");
    flush();
    ui.pick("甲.txt");
    flush();
    assert.match(ui.notices.at(-1)!, /甲\.txt.*同名/);
});

test("別的對話在回覆：這裡沒有停止鍵，傳送停用並說是誰在忙", () => {
    const ui = app();
    ui.draw();
    ui.set({ sessions: [{ id: "a", title: "甲", messages: [{ id: "m", role: "assistant", content: "", ts: 5 }] }, { id: "b", title: "乙", messages: [] }], isGenerating: true });
    assert.ok(byLabel(ui.draw(), "停止生成"));
    ui.switchTo("b");
    ui.type("乙的話");
    assert.equal(byLabel(ui.draw(), "停止生成"), undefined);
    assert.equal(byLabel(ui.draw(), "傳送").props.disabled, true);
    assert.match(textOf(byClass(ui.draw(), "qa-msg-note")[0]), /甲.*還在回覆/);
    ui.set({ isGenerating: false });
    assert.equal(byLabel(ui.draw(), "傳送").props.disabled, false);
});

test("沒有剪貼簿時說複製失敗", () => {
    const ui = app();
    ui.set({ sessions: [{ id: "a", title: "甲", messages: [{ id: "m", role: "user", content: "一", ts: 1 }] }] });
    Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
    ui.draw().find(n => n.props.onCopy)!.props.onCopy("一");
    assert.match(ui.notices.at(-1)!, /複製失敗/);
});

test("設定：小數輪數不存；欄位能捲、儲存列不跟著捲", () => {
    const saved: unknown[] = [], notices: string[] = [];
    let closed = false;
    const render = mount(APP, "QaSettingsSheet", {
        "@/lib/qa-chat-store": { subscribeQaChat: () => () => { }, getQaActiveContextChars: () => 0, getQaContextBudgetChars: () => 5000, setQaContextBudgetChars: () => saved.push(1), QA_CONTEXT_BUDGET_MIN: 2000, QA_CONTEXT_BUDGET_MAX: 9000, QA_DEFAULT_CONTEXT_BUDGET_CHARS: 5000 },
        "@/lib/qa-prefs": {
            getQaPageChars: () => 3000, getQaMaxRounds: () => 20, getQaMaxOutputTokens: () => null, setQaMaxRounds: (n: number) => saved.push(n), setQaPageChars: () => { }, setQaMaxOutputTokens: () => { },
            QA_PAGE_CHARS_MIN: 2000, QA_PAGE_CHARS_MAX: 9000, QA_MAX_ROUNDS_MIN: 1, QA_MAX_ROUNDS_MAX: 50, QA_MAX_OUTPUT_TOKENS_MIN: 256, QA_MAX_OUTPUT_TOKENS_MAX: 1000, QA_DEFAULT_PAGE_CHARS: 3000, QA_DEFAULT_MAX_ROUNDS: 20, QA_DEFAULT_MAX_OUTPUT_TOKENS: 500,
        },
    });
    const draw = () => render({ onClose: () => { closed = true; }, onNotice: (m: string) => notices.push(m) });
    draw().filter(n => n.type === "input")[2].props.onChange({ target: { value: "1.9" } });
    const nodes = draw();
    nodes.find(n => n.props.children === "儲存")!.props.onClick();
    assert.deepEqual(saved, []);
    assert.equal(closed, false);
    assert.match(notices[0], /整數/);
    const [, fields, actions] = byLabel(nodes, "工坊設定").props.children as Array<{ props: any }>;
    assert.equal(fields.props.style.overflowY, "auto");
    assert.equal(actions.props.className, "qa-devnotice-actions is-row");
});

test("倉庫驗證回來前改了欄位：舊結果丟掉", async () => {
    let finish = () => { };
    const render = mount(APP, "QaRepoSheet", {
        "@/lib/qa-chat-store": { subscribeQaChat: () => () => { } },
        "@/lib/qa-github": { loadQaGithubConfig: () => ({ owner: "qa", repo: "old" }), validateQaGithubConfig: () => new Promise(r => { finish = () => r({ ok: true, fullName: "qa/old" }); }) },
    });
    const draw = () => render({ onClose: () => { }, onSaved: () => { } });
    draw().find(n => n.props.children === "驗證")!.props.onClick();
    draw().filter(n => n.type === "input")[1].props.onChange({ target: { value: "new" } });
    draw();
    finish();
    await tick();
    assert.equal(byClass(draw(), "qa-verify").length, 0);
});

test("檔案卡：讀檔還沒回來，連按不重讀", () => {
    let reads = 0;
    const render = mount("components/qa-file-card.tsx", "QaFileCard", {
        "@/lib/agent-computer": { agentComputerRequest: () => { reads += 1; return new Promise(() => { }); } },
    });
    const draw = () => render({ file: { name: "a.txt", path: "a.txt", workspace: "workshop" } });
    for (const label of ["檢視", "儲存"]) {
        const before = reads;
        byLabel(draw(), label).props.onClick();
        byLabel(draw(), label).props.onClick();
        assert.equal(reads, before + 1, label);
    }
});
