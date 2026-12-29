// 自製元件、使用者自訂 CSS、桌面外觀與取色的修正
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { extractCssImports, scopeSessionCSS } from "../../lib/css-scoper";
import * as examples from "../../lib/css-examples";
import * as widgetTypes from "../../lib/widget-types";
import { colorParts, numeric } from "../../lib/desktop-appearance";
import { gradientTopColor, parseAnyColor } from "../../lib/top-color";
import { fitWallpaper } from "../../lib/home-glass";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const later = () => {
    let done!: (value: any) => void;
    const promise = new Promise<any>((resolve) => { done = resolve; });
    return { done, promise };
};

/** 不開瀏覽器跑元件：只做這裡用到的 hooks */
function mount(file: string, name: string, imports: Record<string, unknown>, alerts: string[] = []) {
    const slots: any[] = [];
    let cursor = 0;
    const effects: (() => void)[] = [];
    const react = {
        useState(initial: any) {
            const i = cursor++;
            if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
            return [slots[i], (next: any) => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }];
        },
        useRef(initial: any) { return slots[cursor++] ??= { current: initial }; },
        useEffect(run: () => any, deps?: unknown[]) {
            const i = cursor++;
            const before = slots[i];
            if (before && deps && deps.length === before.deps.length && deps.every((dep, k) => Object.is(dep, before.deps[k]))) return;
            effects.push(() => { before?.cleanup?.(); slots[i] = { deps, cleanup: run() }; });
        },
    };
    const jsx = (type: unknown, props: any) => ({ type, props });
    const modules: Record<string, unknown> = { react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" }, ...imports };
    const js = ts.transpileModule(readFileSync(file, "utf8"), {
        fileName: file,
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const out: Record<string, any> = {};
    Function("exports", "require", "window", `${js}\nexports.__target = ${name};`)(
        out, (id: string) => modules[id] ?? {}, { alert: (text: string) => alerts.push(text) });
    return (props: Record<string, unknown>) => {
        cursor = 0;
        const root = out.__target(props);
        for (const effect of effects.splice(0)) effect();
        const nodes: any[] = [];
        const walk = (node: any) => {
            if (Array.isArray(node)) return node.forEach(walk);
            if (!node?.props) return;
            nodes.push(node);
            walk(node.props.children);
        };
        walk(root);
        return nodes;
    };
}

const slot = { id: "s", top: 10, bottom: 10, left: 10, right: 10 };
const template = { id: "diy-1", mode: "image", size: "2x2", name: "元件", slots: [slot] };

function editor(storage: Record<string, unknown> = {}) {
    const saved: any[] = [];
    const alerts: string[] = [];
    const run = mount("components/widgets/diy-widget-editor.tsx", "DIYWidgetEditor",
        { "@/lib/widget-types": widgetTypes, "@/lib/theme-storage": { getThemeAssetMap: async () => ({}), ...storage } }, alerts);
    const render = () => run({ onSave: (value: unknown) => saved.push(value), template });
    const button = (label: string) => render().find((node) => node.type === "button"
        && [node.props.children].flat().some((child) => typeof child === "string" && child.trim() === label))!.props;
    const find = (match: (node: any) => boolean) => render().find(match)!.props;
    return {
        render, button, find, saved, alerts,
        upload: (file: unknown) => find((node) => node.props.type === "file").onChange({ target: { files: [file] } }),
        save: () => { button("儲存").onClick(); return saved.at(-1); },
    };
}

test("TH62、TH63 空白的名稱或程式碼不存，並提示", () => {
    const view = editor();
    view.find((node) => node.props.type === "text").onChange({ target: { value: "　 " } });
    assert.equal(view.save(), undefined);
    view.find((node) => node.props.type === "text").onChange({ target: { value: "時鐘" } });
    view.button("程式碼沙盒").onClick();
    view.find((node) => node.type === "textarea").onChange({ target: { value: " \n " } });
    assert.equal(view.save(), undefined);
    assert.deepEqual(view.alerts, ["請先填元件名稱", "請先填入程式碼"]);
    view.find((node) => node.type === "textarea").onChange({ target: { value: "<p>內容</p>" } });
    assert.equal(view.save().htmlString, "<p>內容</p>");
});

test("TH64、TH65 槽位的上下、左右拉到底仍有寬高", () => {
    const view = editor();
    view.find((node) => node.props.style?.top === "10%").onClick();
    const range = (i: number) => view.render().filter((node) => node.props.type === "range")[i].props;
    range(0).onChange({ target: { value: "90" } });
    range(2).onChange({ target: { value: "95.5" } });
    const [saved] = view.save().slots;
    assert.deepEqual([saved.top, saved.left], [85, 85]);
    range(0).onChange({ target: { value: "20" } });
    assert.equal(view.save().slots[0].top, 20);
});

test("TH66 底圖讀完之前不能儲存，讀完存到新圖", async () => {
    const pending = later();
    const view = editor({ saveThemeAssetFromBlob: () => pending.promise });
    const job = view.upload({});
    assert.equal(view.button("儲存").disabled, true);
    assert.equal(view.save(), undefined);
    pending.done("新圖");
    await job;
    assert.equal(view.button("儲存").disabled, false);
    assert.equal(view.save().bgAssetId, "新圖");
});

test("TH67 較早選的圖晚讀完，不蓋掉後選的；失敗也不跳提示", async () => {
    const slow = later();
    const view = editor({ saveThemeAssetFromBlob: (file: unknown) => file });
    const first = view.upload(slow.promise);
    await view.upload("乙");
    slow.done("甲");
    await first;
    assert.equal(view.save().bgAssetId, "乙");
    let fail!: (error: unknown) => void;
    const broken = view.upload(new Promise((_, reject) => { fail = reject; }));
    await view.upload("丙");
    fail(new Error("x"));
    await broken;
    assert.deepEqual(view.alerts, []);
    assert.equal(view.save().bgAssetId, "丙");
});

test("TH68 同一毫秒連加槽位，編號不重複", () => {
    const view = editor();
    const now = Date.now;
    Date.now = () => 12345;
    try {
        for (let i = 0; i < 3; i++) view.button("新增槽位").onClick();
    } finally {
        Date.now = now;
    }
    assert.equal(new Set(view.save().slots.map((item: any) => item.id)).size, 4);
});

test("TH69～71 換底圖、移除、讀不到時不留舊圖，晚到的不蓋回", async () => {
    const slow = later();
    const run = mount("components/widgets/diy-widget-renderer.tsx", "DIYImageWidgetFrame", {
        "@/lib/theme-storage": { getThemeAssetMap: ([id]: string[]) => id === "慢" ? slow.promise : Promise.resolve({ 甲: "A", 乙: "B" }) },
    });
    const background = async (bgAssetId?: string) => {
        const read = () => run({ template: { ...template, bgAssetId }, widget: { id: "w" } })
            .find((node) => node.props.style?.backgroundSize === "cover")!.props.style.backgroundImage;
        read();
        await tick();
        return read();
    };
    assert.equal(await background("甲"), "url('A')");
    assert.equal(await background(), "none");
    await background("慢");
    assert.equal(await background("乙"), "url('B')");
    slow.done({ 慢: "慢圖" });
    await tick();
    assert.equal(await background("乙"), "url('B')");
    assert.equal(await background("不存在"), "none");
});

test("TH72、TH73 註解和引號裡的匯入字樣是文字", () => {
    for (const css of ['/* @import "off.css"; */', '.a::before{content:\'@import "word.css";\'}', "/* it's */ .a{content:\"@import 'x';\"}"]) {
        assert.deepEqual(extractCssImports(css), { imports: [], css });
    }
});

test("匯入網址：引號裡的分號、大小寫、條件", () => {
    assert.deepEqual(extractCssImports('/* @import "a.css"; */@import url("https://example.invalid/f?w=4;7");.b{}'),
        { imports: ["https://example.invalid/f?w=4;7"], css: '/* @import "a.css"; */.b{}' });
    assert.deepEqual(extractCssImports('@IMPORT "x.css";').imports, ["x.css"]);
    assert.deepEqual(extractCssImports('@import "p.css" print;.a{}'), { imports: [], css: ".a{}" });
    assert.deepEqual(extractCssImports('@import "s.css" screen, print;').imports, ["s.css"]);
});

test("TH77 屬性字串裡的逗號不拆", () => {
    assert.equal(scopeSessionCSS('[title="a,b"], .c{color:red}', ".chat"), '.chat [title="a,b"], .chat .c {color:red}');
});

test("TH78 文字和註解裡的大括號不影響後面的範圍", () => {
    assert.equal(scopeSessionCSS('.a{content:"{"}.b{color:blue}', ".chat"), '.chat .a {content:"{"}.chat .b {color:blue}');
    assert.equal(scopeSessionCSS(".a{/* } */color:red}.b{}", ".chat"), ".chat .a {/* } */color:red}.chat .b {}");
});

test("TH79 只用註解隔開的兩段是同一個節點，有空格的照舊", () => {
    const boost = (css: string) => scopeSessionCSS(css, ".chat", { boost: true });
    assert.equal(boost(".a/**/.b{color:red}"), ".chat:not(#_) .a.b{color:red!important;}");
    for (const css of [".a /**/.b{color:red}", ".a/**/ .b{color:red}"]) assert.equal(boost(css), boost(".a  .b{color:red}"));
});

// 雜湊由修改前的 lib/css-scoper.ts、lib/css-boost.ts 產生：一般寫法的輸出要逐字相同
test("內建範例的輸出跟改前一字不差", () => {
    const hash = createHash("sha256");
    for (const [name, css] of Object.entries(examples).sort(([a], [b]) => a.localeCompare(b))) {
        if (typeof css !== "string") continue;
        hash.update(JSON.stringify([name,
            scopeSessionCSS(css, ".session-a"),
            scopeSessionCSS(css, ".session-a", { boost: true }),
            scopeSessionCSS(css, ".session-a", { boost: true, within: true })]));
    }
    assert.equal(hash.digest("hex"), "49c0934f3b8508d4ffdaeb8b85d460f9bb3d11ae38240c4e540aad2370a90d0e");
});

test("內建範例裡註解掉的字型匯入不會載入，內容原樣保留", () => {
    for (const css of Object.values(examples)) {
        if (typeof css !== "string") continue;
        assert.deepEqual(extractCssImports(css), { imports: [], css });
        assert.deepEqual(extractCssImports(`@import url("https://example.invalid/f?w=4;7");\n${css}`),
            { imports: ["https://example.invalid/f?w=4;7"], css: `\n${css}` });
    }
});

test("TH84～86 透明色、大寫顏色、帶逗號的數字", () => {
    assert.equal(colorParts("transparent").alpha, 0);
    assert.deepEqual(colorParts("RGB(20 40 60)"), colorParts("rgb(20 40 60)"));
    assert.equal(numeric("1,000", 20, 36), 20);
    assert.equal(numeric("12px", 20, 36), 12);
});

test("TH87～89 漸層角度單位、圓形最近邊、寫錯的色值", () => {
    const top = (layer: string, height = 100, y = 0) => gradientTopColor(layer, 100, height, y)![0];
    const stops = "rgb(0 0 0),rgb(255 255 255)";
    for (const angle of ["90deg", "0.25turn", "100grad", "1.5707963rad"]) assert.ok(Math.abs(top(`linear-gradient(${angle},${stops})`) - 127.5) < 1);
    assert.equal(top(`radial-gradient(circle closest-side,${stops})`, 300, 100), 255);
    assert.equal(parseAnyColor("rgb(1a 0 0)"), null);
    assert.deepEqual(parseAnyColor("rgb(1e2 0% 0 / 50%)"), [100, 0, 0, 0.5]);
});

test("TH83 一格的取樣也能配色", () => {
    assert.doesNotThrow(() => fitWallpaper([0, 0, 0, 255], { tone: "dark", veil: 0 }));
});
