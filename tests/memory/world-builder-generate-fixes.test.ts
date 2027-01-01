// 築境生成、匯入、素材庫與 Tripo 路由的修正（全部用假網址和替身，不打真服務）
import * as firstCharModule from "../../lib/first-char";
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as flow from "../../components/world-builder/generate-flow";
import * as store from "../../components/world-builder/scene-store";
import { getAllModels, getUserCategories, saveModel } from "../../components/world-builder/model-db";
import "./helpers/fake-idb";

const dir = "components/world-builder/";

function load(file: string, imports: Record<string, unknown>, env: Record<string, unknown> = {}) {
    const js = ts.transpileModule(readFileSync(file, "utf8"), {
        fileName: file,
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const out: Record<string, any> = {};
    Function("exports", "require", ...Object.keys(env), js)(out, (id: string) => imports[id] ?? (id === "@/lib/first-char" ? firstCharModule : {}), ...Object.values(env));
    return out;
}

/** 最小的 React 替身：狀態放陣列，事件後自己再 render 一次 */
function mount(file: string, imports: Record<string, unknown>, env: Record<string, unknown> = {}) {
    const slots: any[] = [];
    let cursor = 0;
    const effects: (() => void)[] = [];
    const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
    const react = {
        useState(initial: unknown) {
            const i = cursor++;
            if (!(i in slots)) slots[i] = initial;
            return [slots[i], (next: any) => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }];
        },
        useRef(initial: unknown) { return slots[cursor++] ??= { current: initial }; },
        useCallback(fn: unknown) { cursor++; return fn; },
        useMemo(fn: () => unknown, deps: unknown[]) {
            const i = cursor++;
            if (!same(slots[i]?.deps, deps)) slots[i] = { value: fn(), deps };
            return slots[i].value;
        },
        useEffect(fn: () => any, deps: unknown[]) {
            const i = cursor++, prev = slots[i];
            if (same(prev?.deps, deps)) return;
            effects.push(() => { prev?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
        },
    };
    const jsx = (type: unknown, props: any) => ({ type, props });
    const Component = load(file, { react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" }, ...imports }, env).default;
    return (props: Record<string, unknown>) => {
        cursor = 0;
        const root = Component(props);
        for (const run of effects.splice(0)) run();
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

const button = (nodes: any[], text: string) => nodes.find((n) => n.type === "button" && n.props.children === text)?.props;
const byClass = (nodes: any[], name: string) => nodes.find((n) => n.props.className === name)?.props;
const links = (nodes: any[]) => nodes.filter((n) => n.type === "a").map((n) => [n.props.href, n.props.children]);
const json = (x: unknown) => Response.json(x);

function generate(opts: { fetch?: (url: string, body: any) => Response | undefined; save?: () => void } = {}) {
    const saved: any[] = [];
    const waits: number[] = [];
    const posts: string[] = [];
    let open = true;
    const render = mount(dir + "GenerateModal.tsx", {
        "./generate-flow": flow,
        "./WbConfirm": { default: "confirm" },
        "@/lib/kv-db": { kvGet: () => "test-key", kvSet() {} },
        "./model-db": { saveModel: async (m: unknown) => { opts.save?.(); saved.push(m); } },
        "./model-optimize": { optimizeModelBlob: async (b: Blob) => b },
    }, {
        setTimeout: (done: () => void, ms: number) => { waits.push(ms); done(); },
        document: { hidden: false },
        fetch: async (url: string, init?: { body?: unknown }) => {
            if (/\/(generate|animate)$/.test(url)) posts.push(url.split("/").at(-1)!);
            const custom = opts.fetch?.(url, init?.body);
            if (custom) return custom;
            if (url.includes("/status/")) return json({ status: "success", modelUrl: "https://example.test/a.glb" });
            if (url.startsWith("https://")) return new Response("data");
            return json({ taskId: "task" });
        },
    });
    const draw = () => render({
        open, categories: ["匯入"], characters: [{ id: "a", name: "甲" }],
        onClose() { open = false; }, onModelAdded() {},
    });
    draw();
    const press = (text: string) => button(draw(), text).onClick();
    const describe = (value: string) => draw().find((n) => n.props.placeholder?.includes("描述")).props.onChange({ target: { value } });
    const resume = () => draw().find((n) => n.type === "button" && [n.props.children].flat().join("").startsWith("接著查"))?.props;
    return { draw, press, describe, saved, waits, posts, resume, reopen() { open = true; }, isOpen: () => open, progress: () => byClass(draw(), "wb-modal-progress")?.children };
}

test("沒下載成功的成品：之後再生成、收下別的，取回連結都還在，丟棄才清掉", async () => {
    let n = 0;
    const g = generate({
        fetch: (url) => {
            if (url.endsWith("/generate")) n++;
            if (url.includes("/status/")) return json({ status: "success", modelUrl: `https://example.test/${n}.glb` });
            if (url.endsWith("/1.glb")) return new Response("", { status: 403 });
            return undefined;
        },
    });
    g.describe("第一件");
    await g.press("開始生成");
    assert.deepEqual(links(g.draw()), [["https://example.test/1.glb", "手動下載模型"]]);
    g.describe("第二件");
    await g.press("重新生成");
    assert.deepEqual(links(g.draw()), [["https://example.test/1.glb", "手動下載先前的「第一件」（文字生成）"]]);
    await g.press("新增到庫");
    assert.equal(g.saved.length, 1);
    assert.equal(g.isOpen(), false);
    g.reopen();
    assert.equal(links(g.draw()).length, 1);
    g.press("✕");
    g.draw().find((x) => x.type === "confirm").props.onConfirm();
    g.reopen();
    assert.equal(links(g.draw()).length, 0);
});

test("綁骨失敗：已經做好的基礎模型還拿得回來", async () => {
    const g = generate({ fetch: (url, body) => (url.endsWith("/animate") && String(body).includes('"rig"') ? json({ error: "動畫任務建立失敗" }) : undefined) });
    g.press("角色化身");
    g.draw().find((n) => n.type === "select").props.onChange({ target: { value: "a" } });
    g.draw().find((n) => n.props.type === "file").props.onChange({ target: { files: [new File(["x"], "甲.png", { type: "image/png" })] } });
    await g.press("開始生成");
    assert.match(g.progress(), /動畫任務建立失敗.*基礎模型/);
    assert.deepEqual(links(g.draw()), [["https://example.test/a.glb", "手動下載模型"]]);
});

test("任務結束狀態用中文說明", async () => {
    for (const [status, words] of [["expired", "任務已過期"], ["banned", "禁止"], ["failed", "生成失敗"], ["cancelled", "已取消"]]) {
        const g = generate({ fetch: (url) => (url.includes("/status/") ? json({ status, error: status }) : undefined) });
        g.describe("小屋");
        await g.press("開始生成");
        assert.ok(g.progress().includes(words), `${status}: ${g.progress()}`);
    }
});

test("新增到庫失敗留著成品可再按；自訂分類不能空白或叫全部", async () => {
    let fail = true;
    const g = generate({ save: () => { if (fail) throw new Error("quota"); } });
    g.describe("小屋");
    await g.press("開始生成");
    await g.press("新增到庫");
    assert.match(g.progress(), /失敗/);
    assert.ok(button(g.draw(), "新增到庫"));
    fail = false;
    g.press("自訂");
    await g.press("新增到庫");
    assert.match(g.progress(), /分類名/);
    g.draw().find((n) => n.props.placeholder === "輸入新分類名").props.onChange({ target: { value: " 全部 " } });
    await g.press("新增到庫");
    assert.match(g.progress(), /保留字/);
    assert.equal(g.saved.length, 0);
});

test("匯入：空檔、保留字都擋下並提示；沒擋的名稱會修剪", async () => {
    const writes: any[] = [];
    const run = async (file: File, custom?: string) => {
        const render = mount(dir + "ImportModal.tsx", { "./model-db": { saveModel: async (m: unknown) => { writes.push(m); } } });
        const draw = () => render({ open: true, categories: [], onClose() {}, onModelAdded() {} });
        draw().find((n) => n.props.type === "file").props.onChange({ target: { files: [file] } });
        if (custom !== undefined) {
            button(draw(), "自定義").onClick();
            draw().find((n) => n.props.placeholder === "輸入新分類名").props.onChange({ target: { value: custom } });
        }
        await button(draw(), "新增到庫").onClick();
        return byClass(draw(), "wb-modal-progress")?.children;
    };
    assert.match(await run(new File([], "空.glb")), /空的/);
    assert.match(await run(new File(["x"], "屋.glb"), "全部"), /保留字/);
    assert.equal(writes.length, 0);
    await run(new File(["x"], " 屋 .glb"), " 家具 ");
    assert.deepEqual([writes[0].name, writes[0].category], ["屋", "家具"]);
});

test("素材庫：舊資料裡叫「全部」的分類可以單獨看", () => {
    const render = mount(dir + "ModelPalette.tsx", { "./scene-store": store, "./thumbnail-generator": { getThumbnail: async () => "" } });
    const draw = () => render({ userModels: [{ id: "q", name: "桌", category: "全部" }], onPlace() {} });
    const items = () => draw().filter((n) => n.props.className === "wb-model-item").length;
    const tabs = () => draw().filter((n) => n.type === "button" && n.props.children === "全部");
    const total = items();
    tabs()[1].props.onClick();
    assert.equal(items(), 1);
    tabs()[0].props.onClick();
    assert.equal(items(), total);
});

test("只列分類不建立臨時網址，讀模型照樣有", async () => {
    await saveModel({ name: "樣品", category: "匯入", blob: new Blob(["m"]) });
    const make = URL.createObjectURL;
    let made = 0;
    URL.createObjectURL = (b) => { made++; return make(b); };
    try {
        assert.deepEqual(await getUserCategories(), ["匯入"]);
        assert.equal(made, 0);
        assert.match((await getAllModels())[0].blobUrl!, /^blob:/);
    } finally {
        URL.createObjectURL = make;
    }
});

function route(name: string, reply: unknown = { data: { task_id: "t", image_token: "u" } }) {
    const calls: any[] = [];
    const tripo = { tripoFetch: async (_url: string, init: unknown) => { calls.push(init); return json(reply); } };
    const module = load(`app/api/tripo/${name}/route.ts`, {
        "next/server": { NextResponse: { json: (x: unknown, init?: ResponseInit) => Response.json(x, init) } },
        "../proxy-fetch": tripo, "../../proxy-fetch": tripo,
    });
    const post = (body: unknown) => module.POST(
        new Request("http://localhost", { method: "POST", body: body instanceof FormData ? body : JSON.stringify(body) }),
        { params: Promise.resolve({ taskId: "t" }) },
    );
    return { calls, post };
}

test("路由：金鑰去空白、圖種照實際、看不懂的面數不送單", async () => {
    for (const name of ["verify", "animate", "generate"]) {
        const r = route(name, { code: 0, data: { task_id: "t" } });
        await r.post({ apiKey: "  test  ", mode: "rig", taskId: "x", prompt: "屋" });
        assert.equal(r.calls[0].headers.Authorization, "Bearer test", name);
    }
    const r = route("generate");
    const form = new FormData();
    form.set("apiKey", "test");
    form.append("files", new File(["x"], "a.webp", { type: "image/webp" }));
    form.append("files", new File(["x"], "b.JPEG"));
    await r.post(form);
    assert.deepEqual(JSON.parse(r.calls.at(-1).body).files.map((f: { type: string }) => f.type), ["webp", "jpg"]);
    const bad = route("generate");
    form.set("faceLimit", "1,000");
    assert.equal((await bad.post(form)).status, 400);
    assert.equal(bad.calls.length, 0);
});

test("路由：金鑰不對講金鑰不對，其他查不到仍是任務不存在，訊息不帶金鑰", async () => {
    const denied = await route("status/[taskId]", { code: 1002, message: "auth" }).post({ apiKey: "secret-test" });
    assert.equal(denied.status, 401);
    const text = await denied.text();
    assert.match(text, /API Key/);
    assert.doesNotMatch(text, /secret-test/);
    const missing = await route("status/[taskId]", { code: 2001 }).post({ apiKey: "test" });
    assert.equal((await missing.json()).error, "任務不存在");
});

const busy = () => Response.json({ error: "Tripo 暫時沒有回應" }, { status: 429 });
const total = (waits: number[]) => waits.reduce((a, b) => a + b, 0);

test("查進度遇到暫時的錯誤：拉長間隔多等，恢復後照樣收下，只建一次任務", async () => {
    let n = 0;
    const g = generate({
        fetch: (url) => {
            if (!url.includes("/status/")) return undefined;
            n++;
            if (n === 1) throw new TypeError("network");
            if (n === 2) return new Response("<html>", { status: 502 });
            return n <= 9 ? busy() : undefined;
        },
    });
    g.describe("小屋");
    await g.press("開始生成");
    assert.ok(button(g.draw(), "新增到庫"), g.progress());
    assert.deepEqual(g.posts, ["generate"]);
    assert.equal(g.waits[0], 8000);
    assert.equal(Math.max(...g.waits), 60000);
    assert.ok(g.waits.every((ms, i) => i === 0 || ms >= g.waits[i - 1]), String(g.waits));
    assert.equal(g.resume(), undefined);
});

test("一直查不到：放棄但任務編號留著，關掉再開也能接著查，不重新建立", async () => {
    let down = true;
    const g = generate({ fetch: (url) => (down && url.includes("/status/") ? busy() : undefined) });
    g.describe("小屋");
    await g.press("開始生成");
    assert.match(g.draw().filter((n) => n.props.className === "wb-modal-hint").map((n) => [n.props.children].flat().join("")).join(), /任務編號 task/);
    const spent = total(g.waits);
    assert.ok(spent >= 10 * 60_000 && spent <= 15 * 60_000, String(spent));
    assert.ok(g.waits.length <= 20, String(g.waits.length));
    g.press("✕");
    g.draw().find((n) => n.type === "confirm")?.props.onConfirm();
    g.reopen();
    // 還是連不上：按了接著查也不會弄丟
    await g.resume().onClick();
    assert.ok(g.resume());
    down = false;
    await g.resume().onClick();
    assert.equal(g.resume(), undefined);
    await g.press("新增到庫");
    assert.equal(g.saved[0].name, "小屋");
    assert.deepEqual(g.posts, ["generate"]);
});

test("等到超時也留著任務編號；金鑰不對時換好再接著查", async () => {
    let reply: unknown = { status: "running", progress: 1 };
    let code = 200;
    const g = generate({ fetch: (url) => (reply && url.includes("/status/") ? Response.json(reply, { status: code }) : undefined) });
    g.describe("小屋");
    await g.press("開始生成");
    assert.match(g.progress(), /超時/);
    reply = { error: "API Key 驗證失敗，請檢查 Key" };
    code = 401;
    await g.resume().onClick();
    assert.match(g.progress(), /API Key/);
    reply = null;
    await g.resume().onClick();
    assert.ok(button(g.draw(), "新增到庫"));
    assert.deepEqual(g.posts, ["generate"]);
});

test("任務真的不存在就停下，不留接著查", async () => {
    let n = 0;
    const g = generate({ fetch: (url) => (url.includes("/status/") ? (n++, Response.json({ error: "任務不存在" }, { status: 404 })) : undefined) });
    g.describe("小屋");
    await g.press("開始生成");
    assert.match(g.progress(), /任務不存在/);
    assert.equal(n, 3);
    assert.equal(g.resume(), undefined);
});

test("綁骨查不到：基礎模型可下載，接著查會走完動畫，每個任務只建一次", async () => {
    let down = true;
    let polls = 0;
    const g = generate({ fetch: (url) => (url.includes("/status/") && ++polls > 1 && down ? busy() : undefined) });
    g.press("角色化身");
    g.draw().find((n) => n.type === "select").props.onChange({ target: { value: "a" } });
    g.draw().find((n) => n.props.type === "file").props.onChange({ target: { files: [new File(["x"], "甲.png", { type: "image/png" })] } });
    await g.press("開始生成");
    assert.match(g.progress(), /基礎模型可以手動下載/);
    assert.equal(links(g.draw()).length, 1);
    down = false;
    await g.resume().onClick();
    assert.deepEqual(g.posts, ["generate", "animate", "animate"]);
    await g.press("新增到庫");
    assert.equal(g.saved[0].characterId, "a");
    assert.equal(g.saved[0].name, "甲·化身");
});

test("路由：上游忙碌或故障和任務不存在分開回報，訊息不帶金鑰", async () => {
    const status = (upstream: () => Response) => {
        const module = load("app/api/tripo/status/[taskId]/route.ts", {
            "next/server": { NextResponse: { json: (x: unknown, init?: ResponseInit) => Response.json(x, init) } },
            "../../proxy-fetch": { tripoFetch: async () => upstream() },
        });
        return module.POST(
            new Request("http://localhost", { method: "POST", body: JSON.stringify({ apiKey: "secret-test" }) }),
            { params: Promise.resolve({ taskId: "t" }) },
        ) as Promise<Response>;
    };
    const cases: [() => Response, number][] = [
        [() => Response.json({ code: 2000 }, { status: 429 }), 429],
        [() => Response.json({ code: 1000 }, { status: 500 }), 503],
        [() => new Response("<html>", { status: 502 }), 503],
        [() => new Response("<html>"), 503],
        [() => { throw new TypeError('Headers.append: "Bearer secret-test" is an invalid header value.'); }, 503],
        [() => Response.json({ code: 2001 }, { status: 404 }), 404],
    ];
    for (const [upstream, expected] of cases) {
        const res = await status(upstream);
        assert.equal(res.status, expected);
        const text = await res.text();
        assert.doesNotMatch(text, /secret-test/);
        assert.equal(text.includes("任務不存在"), expected === 404, text);
    }
});

test("名牌：別的視窗刪掉角色後不再顯示簡介", async () => {
    const stored = { list: [{ id: "a", name: "甲", briefPersona: "甲的簡介" }] };
    let cache = stored.list;
    const render = mount(dir + "WorldBuilder.tsx", {
        "./scene-store": store,
        "./SettingsModal": { useSceneSettings: () => ({ settings: {} }), isLightTheme: () => false },
        "./model-db": { getAllModels: async () => [] },
        "next/dynamic": { default: () => "viewport" },
        "@/lib/kv-db": { hydrateKvDb: async () => {} },
        "@/lib/desktop-config": { APP_PLAIN_DESCRIPTIONS: {} },
        "@/lib/character-storage": { loadCharacters: () => cache, reloadCharacters: async () => (cache = stored.list) },
        "@/components/ui/use-character-view": { useVisibleCharacters: () => [] },
        "@/lib/ios-standalone": { isIOSStandaloneWebApp: () => false, readSafeAreaInsets: () => ({}) },
    }, {
        window: { addEventListener() {}, removeEventListener() {}, setTimeout() {}, requestAnimationFrame() {} },
        document: { addEventListener() {}, removeEventListener() {} },
    });
    const tick = () => new Promise((r) => setImmediate(r));
    render({});
    await tick();
    const brief = async () => {
        render({}).find((n) => n.props.onCharacterTap).props.onCharacterTap("a");
        await tick();
        const text = byClass(render({}), "wb-avatar-card-brief")?.children;
        render({}).find((n) => n.props.children === "關閉")?.props.onClick();
        return text;
    };
    assert.equal(await brief(), "甲的簡介");
    stored.list = [];
    assert.equal(await brief(), "該角色檔案已不存在。");
});

test("角色清單可以重讀別的視窗改過的內容", async () => {
    const { loadCharacters, reloadCharacters, saveCharacters } = await import("../../lib/character-storage");
    const { kvSet } = await import("../../lib/kv-db");
    saveCharacters([{ id: "a", name: "甲", wechatID: "w" } as never]);
    assert.equal(loadCharacters().length, 1);
    kvSet("ai_phone_characters_v1", "[]");
    assert.equal(loadCharacters().length, 1);
    assert.equal((await reloadCharacters()).length, 0);
});
