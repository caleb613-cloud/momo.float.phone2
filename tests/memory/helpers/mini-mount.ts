// 不開瀏覽器也能按按鈕：用最小的 React 替身跑一個元件，回傳畫面上的節點。沒給替身的模組一律當成空函式。
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as firstCharModule from "../../../lib/first-char";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Node = { type: any; props: Record<string, any> };
export const tick = () => new Promise<void>(resolve => setImmediate(resolve));

export function mount(file: string, name: string, imports: Record<string, any>) {
    const slots: any[] = [];
    const effects: Array<() => void> = [];
    let cursor = 0;
    const same = (a?: any[], b?: any[]) => Boolean(a && b && a.length === b.length && a.every((x, i) => Object.is(x, b[i])));
    const useEffect = (fn: any, deps?: any[]) => {
        const i = cursor++, prev = slots[i];
        if (prev && same(prev.deps, deps)) return;
        effects.push(() => { prev?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
    };
    const react = {
        useState: (initial: any) => { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial; return [slots[i], (next: any) => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }]; },
        useRef: (initial: any) => slots[cursor++] ??= { current: initial },
        useCallback: (fn: any, deps: any[]) => { const i = cursor++; if (!slots[i] || !same(slots[i].deps, deps)) slots[i] = { fn, deps }; return slots[i].fn; },
        useMemo: (fn: any) => fn(), memo: (fn: any) => fn, useEffect, useLayoutEffect: useEffect, Component: class { }, startTransition: (fn: any) => fn(), useDeferredValue: (v: any) => v,
    };
    const jsx = (type: any, props: any) => ({ type, props });
    const modules: Record<string, any> = { react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" }, ...imports };
    const nothing = new Proxy({}, { get: () => () => { } });
    const js = ts.transpileModule(readFileSync(file, "utf8"), { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const out: Record<string, any> = {};
    Function("exports", "require", `${js}\nif (!exports.${name}) exports.${name} = ${name};`)(out, (id: string) => modules[id] ?? (id === "@/lib/first-char" ? firstCharModule : nothing));
    return (props: Record<string, any>): Node[] => {
        cursor = 0;
        const nodes: Node[] = [];
        // 只展開這個元件自己的節點；子元件留著，看它收到什麼
        const walk = (node: any): void => {
            if (Array.isArray(node)) { node.forEach(walk); return; }
            if (!node?.props) return;
            nodes.push(node);
            walk(node.props.children);
        };
        walk(out[name](props));
        for (const fn of effects.splice(0)) fn();
        return nodes;
    };
}
