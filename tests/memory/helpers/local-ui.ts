// 真的跑畫面檔裡的元件：小小的 state 替身，可以重畫、找按鈕按、讀出畫面上的字（沒有 DOM）。
import { localFn } from "./local-fn";

type Node = { type: unknown; props: Record<string, any> };
export function localUi(file: string, name: string, bindings: Record<string, unknown> = {}) {
    const slots: unknown[] = [];
    let at = 0;
    const slot = (init: () => unknown) => { const i = at++; if (!(i in slots)) slots[i] = init(); return i; };
    const jsx = (type: unknown, props: Record<string, any>) => ({ type, props });
    const fn = localFn(file, name, {
        useState: (init: unknown) => { const i = slot(() => typeof init === "function" ? (init as () => unknown)() : init); return [slots[i], (v: unknown) => { slots[i] = typeof v === "function" ? (v as (x: unknown) => unknown)(slots[i]) : v; }]; },
        useRef: (current: unknown) => slots[slot(() => ({ current }))],
        exports: {}, require: () => ({ jsx, jsxs: jsx, Fragment: "fragment" }),
        ...bindings,
    });
    const nodes = (tree: unknown): (Node | string)[] => Array.isArray(tree) ? tree.flatMap(nodes) : typeof tree === "string" || typeof tree === "number" ? [String(tree)]
        : tree && typeof tree === "object" && "props" in tree ? [tree as Node, ...nodes((tree as Node).props.children)] : [];
    return (props: Record<string, unknown>) => {
        at = 0;
        const all = nodes(fn(props)), els = all.filter((n): n is Node => typeof n !== "string");
        return {
            text: all.filter(n => typeof n === "string").join(""),
            find: (match: (n: Node) => boolean) => els.find(match),
            press: (label: string) => {
                const button = els.find(n => n.type === "button" && n.props.children === label);
                if (!button) throw new Error(`沒有「${label}」`);
                if (!button.props.disabled) button.props.onClick({ stopPropagation() {} });
            },
        };
    };
}
