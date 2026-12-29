// 桌面與共用畫面：分頁提示、帳號閘門、樣式匯入、月曆與相片元件、毛玻璃圖示。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { mount, tick, type Node } from "./helpers/mini-mount";

/* eslint-disable @typescript-eslint/no-explicit-any */
function load(file: string, imports: Record<string, any> = {}, globals: Record<string, any> = {}): any {
    const js = ts.transpileModule(readFileSync(file, "utf8"), { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const out: any = {};
    Function("exports", "require", ...Object.keys(globals), js)(out, (id: string) => imports[id] ?? {}, ...Object.values(globals));
    return out;
}
const deferred = () => { let done!: (v?: any) => void; const promise = new Promise<any>(r => { done = r; }); return { promise, done }; };

function withGlobals(t: any, values: Record<string, unknown>) {
    const g = globalThis as any;
    for (const [key, value] of Object.entries(values)) {
        const had = Object.getOwnPropertyDescriptor(g, key);
        Object.defineProperty(g, key, { value, configurable: true, writable: true });
        t.after(() => { if (had) Object.defineProperty(g, key, had); else delete g[key]; });
    }
}

/* ── 另一個分頁正在寫 ── */
// 需要能卸載，所以這裡自己做一個有清理的最小 React
function prompt(t: any) {
    const slots: any[] = [];
    let cursor = 0, effects: Array<() => void> = [];
    const react = {
        useState: (initial: any) => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], (next: any) => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }]; },
        useRef: (current: any) => slots[cursor++] ??= { current },
        useEffect: (fn: any, deps: any[]) => {
            const i = cursor++, prev = slots[i];
            if (prev && prev.deps.length === deps.length && deps.every((v, k) => v === prev.deps[k])) return;
            effects.push(() => { prev?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
        },
    };
    let ask: any, check: () => void = () => { };
    const slow = deferred();
    withGlobals(t, { window: { setInterval: (f: () => void) => { check = f; return 1; }, clearInterval: () => { } } });
    const jsx = (type: any, props: any) => ({ type, props });
    const host = load("components/other-tab-prompt.tsx", {
        react, "react/jsx-runtime": { jsx, jsxs: jsx }, "@/components/ui/modal": { ConfirmDialog: "dialog" },
        "@/lib/generation-runs": { setOtherTabPrompt: (f: any) => { ask = f; }, isOtherTabWriting: (key: string) => key === "A" ? slow.promise : Promise.resolve(true) },
    }).OtherTabPromptHost;
    const render = () => { cursor = 0; const root = host(); for (const run of effects.splice(0)) run(); return root?.props; };
    render();
    const a: Promise<boolean> = ask("A"), b: Promise<boolean> = ask("B");
    const first = render();
    return { a, b, first, render, slow, check: () => check(), unmount: () => slots.forEach(s => s?.cleanup?.()) };
}

test("上一題晚回來的檢查結果不改下一題", async t => {
    const p = prompt(t);
    p.check();
    p.first.onConfirm();
    p.render();
    p.slow.done(false);
    await tick();
    assert.equal(p.render().title, "另一個分頁正在寫");
});

test("同一題連按兩次只收掉一題", async t => {
    const p = prompt(t);
    p.first.onConfirm();
    p.first.onConfirm();
    assert.equal(p.render()?.title, "另一個分頁正在寫");
    assert.equal(await p.a, false);
});

test("提示收掉時，還沒回答的都當作不再送一次", async t => {
    const p = prompt(t);
    p.unmount();
    assert.deepEqual(await Promise.all([p.a, p.b]), [false, false]);
});

/* ── 帳號閘門 ── */
const userB = { id: "testB", username: "userB", displayName: "B", status: "active" };
const reply = (account: unknown) => Response.json({ ok: true, account });
function gate(t: any, fetcher: (path: string) => Promise<Response>) {
    const kv = new Map<string, string>();
    const win = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
    withGlobals(t, { window: win, fetch: fetcher });
    const client = load("lib/account-client.ts", { "./kv-db": { registerKvMigration: () => { }, kvGet: (k: string) => kv.get(k), kvSet: (k: string, v: string) => kv.set(k, v), kvRemove: (k: string) => kv.delete(k) } });
    const render = mount("components/auth/account-gate.tsx", "AccountGate", { "@/lib/account-client": client, "@/lib/self-hosting": { isSelfHostedModeEnabled: () => false }, "@/lib/account-context": { AccountProvider: "provider" } });
    const draw = () => render({});
    draw();
    return { draw, client, win };
}
async function signIn(ui: ReturnType<typeof gate>) {
    ui.draw().filter(n => n.type === "input").forEach((n, i) => n.props.onChange({ target: { value: ["userB", "not-a-real-password", ""][i] } }));
    await ui.draw().find(n => n.type === "form")!.props.onSubmit({ preventDefault: () => { } });
    return ui.draw();
}

test("登入成功當下就寫下本機帳號編號", async t => {
    const ui = gate(t, async path => reply(path.endsWith("/me") ? null : userB));
    await tick();
    const nodes = await signIn(ui);
    assert.equal(nodes[0].props.account.id, userB.id);
    assert.equal(ui.client.loadActiveAccountId(), userB.id);
});

test("登入時斷線：顯示提示、欄位保留、可以再按", async t => {
    const ui = gate(t, async path => { if (path.endsWith("/me")) return reply(null); throw new Error("offline"); });
    await tick();
    const nodes = await signIn(ui);
    assert.equal(nodes.find(n => n.props.role === "alert")?.props.children, "網路異常，請稍後再試。");
    assert.deepEqual(nodes.filter(n => n.type === "input").map(n => n.props.value), ["userB", "not-a-real-password", ""]);
    assert.equal(nodes.find(n => n.type === "button")!.props.disabled, false);
});

for (const [name, late] of [
    ["空帳號", () => reply(null)],
    ["被拒絕", () => Response.json({ error: "登入已過期" }, { status: 401 })],
    ["斷線", () => null],
] as const) test(`較早的校驗晚回來是${name}：不登出、不清本機帳號`, async t => {
    const first = deferred();
    let count = 0;
    const ui = gate(t, async () => ++count === 1 ? first.promise : reply(userB));
    ui.win.dispatchEvent(new Event("online"));
    await tick();
    ui.draw();
    const response = late();
    first.done(response ?? Promise.reject(new Error("offline")));
    await tick();
    assert.equal(ui.draw()[0].props.account?.id, userB.id);
    assert.equal(ui.client.loadActiveAccountId(), userB.id);
});

test("只有一趟校驗又斷線：停在重試，本機帳號不動", async t => {
    const ui = gate(t, async () => { throw new Error("offline"); });
    ui.client.saveActiveAccountId(userB.id);
    await tick();
    assert.ok(ui.draw().some(n => n.props.children === "重試"));
    assert.equal(ui.client.loadActiveAccountId(), userB.id);
});

/* ── 匯入樣式 ── */
test("先選的樣式檔讀得慢，也不蓋掉後選的", async t => {
    let result = "";
    withGlobals(t, { window: { dispatchEvent: () => true }, document: { body: {} } });
    // 外框的 ref 要在效果跑之前掛上，確認視窗才畫得出來
    const jsx = (type: any, props: any) => {
        if (type === "span" && props.ref) props.ref.current ??= { closest: () => null };
        return { type, props };
    };
    const render = mount("components/ui/css-import-button.tsx", "CSSImportButton", { "react-dom": { createPortal: (v: unknown) => v }, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" } });
    const draw = () => render({ onImport: (css: string) => { result = css; } });
    draw();
    const pick = (name: string, text: () => Promise<string>) => draw().find(n => n.type === "input")!.props.onChange({ target: { files: [{ name, text, size: 6 }] } });
    const slow = deferred();
    const a = pick("a.css", () => slow.promise);
    await pick("b.css", async () => ".b{}");
    slow.done(".a{}");
    await a;
    draw().find(n => n.props.onConfirm)!.props.onConfirm();
    assert.equal(result, ".b{}");
});

/* ── 桌面元件 ── */
const WIDGETS = "components/widgets/widget-renderer.tsx";
const textOf = (node: any): string => Array.isArray(node) ? node.map(textOf).join("")
    : typeof node === "string" || typeof node === "number" ? String(node) : textOf(node?.props?.children ?? []);

test("月曆跟著時鐘換日、跨月、跨年", () => {
    let now = new Date(2024, 1, 28, 23, 59);
    const outer = mount(WIDGETS, "CalendarWidget", { "@/lib/use-visible-timer": { useMinuteClock: () => now } });
    const month = mount(WIDGETS, "CalendarMonth", {});
    const show = () => {
        const nodes = month(outer({})[0].props);
        const pick = (cls: string) => textOf(nodes.find(n => String(n.props.className).split(" ").includes(cls))?.props.children);
        return [pick("wg-calendar-ym"), pick("wg-cal-today"), pick("wg-calendar-eng")];
    };
    assert.deepEqual(show(), ["2024年2月", "28", "today is Wed"]);
    now = new Date(2024, 1, 29, 0, 0);
    assert.deepEqual(show(), ["2024年2月", "29", "today is Thu"]);
    now = new Date(2024, 2, 1, 0, 0);
    assert.deepEqual(show(), ["2024年3月", "1", "today is Fri"]);
    now = new Date(2025, 0, 1, 0, 0);
    assert.deepEqual(show(), ["2025年1月", "1", "today is Wed"]);
    // 同一天的下一分鐘：傳下去的值一樣，memo 就不重畫
    const before = outer({})[0].props;
    now = new Date(2025, 0, 1, 0, 1);
    assert.deepEqual(outer({})[0].props, before);
});

function photo(config: Record<string, unknown>, preview = false) {
    const saved: unknown[] = [];
    const nodes = mount(WIDGETS, "PhotoWidget", {})({ config, widgetId: "p", preview, onConfigChange: (_id: string, next: unknown) => saved.push(next) });
    return { nodes, saved };
}
const hook = (width: number, height: number, output?: string) => {
    const saved: any[] = [];
    const sizes: number[][] = [];
    const notices: string[] = [];
    const globals = {
        window: { dispatchEvent: (e: any) => notices.push(e.detail) },
        FileReader: class { result = "data:image/png;base64,AA"; onload = () => { }; readAsDataURL() { this.onload(); } },
        Image: class { width = width; height = height; onload = () => { }; set src(_: string) { this.onload(); } },
        document: { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => { } }), toDataURL() { sizes.push([this.width, this.height]); return output ?? (this.width && this.height ? "data:image/jpeg;base64,BB" : "data:,"); } }) },
    };
    const run = (t: any) => {
        withGlobals(t, globals);
        const nodes = mount(WIDGETS, "PhotoWidget", {})({ config: {}, widgetId: "p", onConfigChange: (_id: string, next: unknown) => saved.push(next) });
        nodes.find(n => n.type === "input")!.props.onChange({ target: { files: [{}], value: "x" } });
    };
    return { run, saved, sizes, notices };
};

test("很細長的圖短邊至少 1 像素", t => {
    const h = hook(1, 2000);
    h.run(t);
    assert.deepEqual(h.sizes, [[1, 800]]);
    assert.deepEqual(h.saved, [{ imageDataUrl: "data:image/jpeg;base64,BB" }]);
});

test("轉出空圖：不寫進設定，跟使用者說一聲", t => {
    const h = hook(10, 10, "data:,");
    h.run(t);
    assert.deepEqual(h.saved, []);
    assert.equal(h.notices.length, 1);
});

test("以前存下的空圖顯示成還沒放照片，不改寫設定", () => {
    const { nodes, saved } = photo({ imageDataUrl: "data:," });
    assert.ok(!nodes.some(n => n.type === "img"));
    assert.ok(nodes.some(n => n.props.children === "點選換圖"));
    assert.deepEqual(saved, []);
});

test("相片鍵：Enter 和空白鍵開選檔，其他鍵和預覽不開", () => {
    const { nodes } = photo({});
    let opened = 0;
    nodes.find(n => n.type === "input")!.props.ref.current = { click: () => { opened++; } };
    const box = nodes.find(n => n.props.className === "wg-photo") as Node;
    for (const key of ["Enter", " ", "Tab", "a"]) box.props.onKeyDown({ key, preventDefault: () => { } });
    assert.equal(opened, 2);
    assert.equal(photo({}, true).nodes.find(n => n.props.className === "wg-photo")!.props.onKeyDown, undefined);
});

/* ── 毛玻璃圖示 ── */
test("每個圖示引用的漸層和遮罩都有定義", () => {
    const icons: Record<string, string> = load("components/ui/glass-icon-data.ts").GLASS_ICONS;
    const missing = Object.entries(icons).flatMap(([key, svg]) =>
        [...svg.matchAll(/url\(#([^)]+)\)/g)].filter(hit => !svg.includes(`id="${hit[1]}"`)).map(hit => `${key} ${hit[1]}`));
    assert.deepEqual(missing, []);
});
