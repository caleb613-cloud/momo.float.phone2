// PDF 畫面：雙指放大後重畫清楚的；關掉預先載入就只畫看得到的頁。
import "./helpers/env";
import { mountFile } from "./helpers/mount-file";
import test from "node:test";
import assert from "node:assert/strict";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const tick = () => new Promise<void>(done => setImmediate(done));

/** 夠用的元素：記得子元素、樣式、canvas 的像素 */
class El extends EventTarget {
    children: El[] = []; style: Any = {}; dataset: Any = {}; clientWidth = 350; clientHeight = 600; scrollLeft = 0; scrollTop = 0; width = 0; height = 0; root?: El;
    constructor(readonly tag = "div") { super(); }
    private flat(list: El[]) { return list.flatMap(el => el.tag === "frag" ? el.children : [el]); }
    append(...list: El[]) { this.children.push(...this.flat(list)); }
    appendChild(el: El) { this.append(el); return el; }
    replaceChildren(...list: El[]) { this.children = this.flat(list); }
    querySelector(q: string): El | null { return q.startsWith("canvas") ? this.children.find(el => el.tag === "canvas") ?? null : null; }
    querySelectorAll() { return []; }
    closest() { return this.root ?? null; }
    getContext() { return {}; }
    getBoundingClientRect() { return { top: 0, bottom: 600, left: 0 }; }
    remove() {}
}

async function pdf(props: Any = {}) {
    const wrapper = new El(), root = new El(), container = new El(), drawn: number[] = [], watch: Any[] = [];
    container.root = root;
    const doc = { numPages: 3, destroy() {}, getPage: async (n: number) => ({ getViewport: ({ scale }: Any) => ({ width: 350 * scale, height: 700 * scale }), render: () => { drawn.push(n); return { promise: Promise.resolve() }; } }) };
    const jsx = (type: unknown, p: Any) => { if (p.ref && !p.ref.current) p.ref.current = p.className === "w-full" ? wrapper : container; return { type, props: p }; };
    const window = Object.assign(new EventTarget(), { devicePixelRatio: 1, pdfjsLib: { getDocument: () => ({ promise: Promise.resolve(doc) }) } });
    const view = mountFile("components/reading/reading-pdf-viewer.tsx", "PdfPageRenderer", { "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "f" }, "@/lib/reading-storage": { loadRawFileBlob: async () => new Blob(["x"]) } }, {
        window, requestAnimationFrame: setImmediate, cancelAnimationFrame: clearImmediate, document: { createElement: (tag: string) => new El(tag), createDocumentFragment: () => new El("frag") },
        IntersectionObserver: class { constructor(_: unknown, options: Any) { watch.push(options); } observe() {} disconnect() {} },
    });
    const all = { bookId: "b1", preloadEnabled: false, ...props }, settle = async () => { for (let i = 0; i < 6; i++) { view.render(all); await tick(); } };
    const pinch = async (to: number, end = "touchend") => {
        const touch = (type: string, x: number) => Object.assign(new Event(type), { touches: [{ clientX: 0, clientY: 0 }, { clientX: x, clientY: 0 }], preventDefault() {} });
        for (const [type, x] of [["touchstart", 50], ["touchmove", 50 * to], [end, 0]] as const) wrapper.dispatchEvent(touch(type, x));
        await settle();
    };
    await settle(); return { container, drawn, watch, pinch, leave: view.leave };
}
const canvas = (el: El) => el.children[0].children[0];

test("RE152 雙指放大後照倍率重畫，畫好前先留著原本的；同樣大小不重畫；最多 3 倍", async () => {
    const page = await pdf(); assert.equal(canvas(page.container).width, 350); assert.deepEqual(page.drawn, [1]);
    await page.pinch(2); assert.equal(canvas(page.container).width, 700); assert.equal(canvas(page.container).style.width, "350px"); assert.deepEqual(page.drawn, [1, 1]);
    await page.pinch(0.1); assert.equal(canvas(page.container).width, 700, "縮回來用清楚的那張"); assert.equal(page.drawn.length, 2);
    await page.pinch(9); assert.equal(canvas(page.container).width, 1050); page.leave();
});

test("RE153 雙指放大到一半被系統打斷：照放到的大小算，也按得到恢復", async () => {
    const page = await pdf(); await page.pinch(2, "touchcancel"); assert.equal(canvas(page.container).width, 700); page.leave();
});

test("RE145、RE146 關掉預先載入：只看有沒有進到畫面；開著照舊提早畫", async () => {
    const off = await pdf(); assert.equal(off.watch.at(-1).rootMargin, "0px"); off.leave();
    const on = await pdf({ preloadEnabled: true }); assert.equal(on.watch.at(-1).rootMargin, "1800px 0px"); assert.deepEqual([...on.drawn].sort(), [1, 2, 3]); on.leave();
});
