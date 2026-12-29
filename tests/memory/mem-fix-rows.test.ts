// 記憶畫面的小元件：換角色、慢一步的回應、部分失敗（用最小的假 React 執行原元件，不開瀏覽器）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as importer from "../../lib/memory-import";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const tick = () => new Promise(resolve => setImmediate(resolve));
function mount(file: string, name: string, imports: Record<string, unknown>, env: Record<string, unknown> = {}) {
    const slots: Any[] = [], effects: Array<() => void> = [];
    let at = 0;
    const same = (a: Any[] | undefined, b: Any[]) => a?.length === b.length && b.every((x, i) => Object.is(x, a[i]));
    const react = {
        startTransition: (fn: Any) => fn(), useMemo: (fn: Any) => fn(),
        useRef: (initial: Any) => slots[at++] ??= { current: initial },
        useCallback(fn: Any, deps: Any[]) { const i = at++; if (!same(slots[i]?.deps, deps)) slots[i] = { fn, deps }; return slots[i].fn; },
        useState(initial: Any) { const i = at++; if (!(i in slots)) slots[i] = initial; return [slots[i], (next: Any) => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }]; },
        useEffect(fn: Any, deps: Any[]) { const i = at++, before = slots[i]; if (!same(before?.deps, deps)) effects.push(() => { before?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
    };
    const jsx = (type: Any, props: Any) => ({ type, props });
    const modules: Record<string, unknown> = { react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" }, "@/lib/ui-accent-colors": { BINDING_ACCENTS: {} }, ...imports };
    const js = ts.transpileModule(readFileSync(new URL(`../../components/${file}`, import.meta.url), "utf8"), { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const out: Record<string, Any> = {};
    Function("exports", "require", ...Object.keys(env), js)(out, (id: string) => modules[id] ?? {}, ...Object.values(env));
    return (props: Record<string, unknown>) => {
        at = 0;
        const root = out[name](props), nodes: Any[] = [];
        for (const run of effects.splice(0)) run();
        const walk = (node: Any): void => { if (Array.isArray(node)) node.forEach(walk); else if (node?.props) { nodes.push(node); walk(node.props.children); } };
        walk(root);
        return nodes;
    };
}

test("復原刪除：照確認框那一次放回去，不是別處後來刪的那次", async () => {
    let last = { id: "第一次", at: "2025-01-01T00:00:00.000Z", entries: [1] };
    const asked: unknown[] = [];
    const view = mount("memory/delete-restore-row.tsx", "DeleteRestoreRow", { "@/lib/memory-storage": {}, "@/lib/memory-delete-backup": { lastDeleteRecord: () => last, restoreDeleted: async (...args: unknown[]) => { asked.push(args[2]); return { restored: 1 }; } } });
    const show = () => view({ characterId: "a", onNotice: () => {} });
    show();
    show().find(node => node.type === "button").props.onClick();
    const dialog = show().find(node => node.props.onConfirm);
    last = { ...last, id: "第二次" };
    dialog.props.onConfirm();
    await tick();
    assert.deepEqual(asked, ["第一次"]);
});

test("刪角色的選項：換人後讀不到數量就不顯示，讀得到照常", async () => {
    const view = mount("character/delete-memories-option.tsx", "DeleteMemoriesOption", { "@/lib/dwelling-character-delete": { describeDwellingDelete: async () => [] }, "@/lib/cocreate-memory": { describeCoCreateDelete: () => [] }, "@/lib/vn-character-delete": { describeVnDelete: () => [] }, "@/lib/game-character-delete": { describeGameDelete: () => [] }, "@/lib/memory-storage": { getMemoryCount: async (id: string) => { if (id === "乙") throw new Error("讀不到"); return id === "丙" ? 0 : 39; } }, "@/lib/character-phone-data": { hasCharacterPhoneData: async (id: string) => id !== "甲" } });
    for (const [characterId, shown] of [["甲", true], ["乙", false], ["甲", true], ["丙", true]] as const) {
        view({ characterId });
        await tick();
        assert.equal(view({ characterId }).length > 0, shown);
    }
});

test("刪角色的選項：有查手機內容才寫，勾了講明刪了救不回來；兩樣都沒有就不顯示", async () => {
    const text = async (count: number, phone: boolean, checked = true) => {
        const view = mount("character/delete-memories-option.tsx", "DeleteMemoriesOption", { "@/lib/dwelling-character-delete": { describeDwellingDelete: async () => [] }, "@/lib/cocreate-memory": { describeCoCreateDelete: () => [] }, "@/lib/vn-character-delete": { describeVnDelete: () => [] }, "@/lib/game-character-delete": { describeGameDelete: () => [] }, "@/lib/memory-storage": { getMemoryCount: async () => count }, "@/lib/character-phone-data": { hasCharacterPhoneData: async () => phone } });
        view({ characterId: "甲", checked }); await tick();
        const words = (tree: any): string => Array.isArray(tree) ? tree.map(words).join("") : typeof tree === "object" && tree ? "" : String(tree ?? "");
        return view({ characterId: "甲", checked }).map((node: any) => words(node.props.children)).join(" ");
    };
    assert.match(await text(3, true), /3 條記憶和查手機內容.*記憶庫復原.*查手機內容刪了救不回來/);
    assert.doesNotMatch(await text(3, false), /查手機/);
    assert.match(await text(0, true), /一起刪除他的查手機內容/);
    assert.doesNotMatch(await text(3, true, false), /救不回來/);
    assert.equal(await text(0, false), "");
});

test("搬家：部分失敗只留沒成功的，全部成功清空，失敗留原文；草稿分角色", async () => {
    for (const [result, left] of [
        [{ success: true, added: 1, failedParts: 1, failedText: "第二批" }, "第二批"],
        [{ success: true, added: 1, failedParts: 0 }, ""],
        [{ success: false, added: 0, failedParts: 1 }, "甲的原文"],
    ] as const) {
        const view = mount("memory/memory-import-row.tsx", "MemoryImportRow", { "@/lib/memory-storage": { loadMemoryEntries: async () => [] }, "@/lib/memory-import": importer, "@/lib/memory-import-runner": { resolveImportApiConfig: () => ({}), startMemoryImport: async () => result } });
        const show = (id = "甲") => view({ characterId: id, characterName: id, onNotice: () => {} });
        const box = (id = "甲") => show(id).find(node => node.type === "textarea").props;
        show().find(node => node.type === "button").props.onClick();
        box().onChange({ target: { value: "甲的原文" } });
        assert.equal(box("乙").value, "");
        assert.equal(box().value, "甲的原文");
        show().find(node => node.props.children === "開始整理").props.onClick();
        show().find(node => node.props.confirmLabel === "開始").props.onConfirm();
        await tick();
        assert.equal(box().value, left);
    }
});

test("搜尋框：外面清空後還沒送出的舊字不再送；平常停手照送", () => {
    let job: (() => void) | null = null;
    const sent: string[] = [];
    const view = mount("memory/memory-search-input.tsx", "MemorySearchInput", {}, { setTimeout: (fn: () => void) => job = fn, clearTimeout: () => { job = null; } });
    const input = (value: string) => view({ value, onCommit: (next: string) => sent.push(next) }).find(node => node.type === "input").props;
    input("甲").onChange({ target: { value: "甲乙" } });
    input("");
    (job as (() => void) | null)?.();
    assert.deepEqual([sent, input("").value], [[], ""]);
    input("").onChange({ target: { value: "丙" } });
    job!();
    assert.deepEqual(sent, ["丙"]);
});
