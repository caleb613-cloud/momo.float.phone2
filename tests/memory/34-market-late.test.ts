// 應用市集：小應用頂端的顏色報得出來，狀態列跟著變，離開就恢復。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import { readTopSurfaces } from "../../lib/ios-status-bar-edge";

/* eslint-disable @typescript-eslint/no-explicit-any */
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

function open() {
    const win: any = new EventTarget();
    win.setTimeout = () => 0; win.clearTimeout = () => { };
    const app = { id: "a", name: "星海", version: "1", entryHtml: "<p>你好</p>", manifest: {}, assets: {}, permissions: [] };
    const ui = mountFile("components/app-market/custom-app-runner.tsx", "CustomAppRunner", { "@/lib/kv-db": { hydrateKvDb: async () => { } } }, { window: win, document: new EventTarget(), Audio: class { dataset = {}; setAttribute() { } play() { } pause() { } removeAttribute() { } load() { } } });
    let props: any = { app, onClose() { } };
    ui.render(props);
    const node = ui.render(props).find(n => n.type === "iframe")!;
    const style = new Map<string, string>(), marks = new Map<string, string>();
    const contentWindow = { postMessage() { } };
    const frame: any = { contentWindow, style: { setProperty: (k: string, v: string) => style.set(k, v), removeProperty: (k: string) => style.delete(k), getPropertyValue: (k: string) => style.get(k) ?? "" }, setAttribute: (k: string, v: string) => marks.set(k, v), removeAttribute: (k: string) => marks.delete(k), getAttribute: (k: string) => marks.get(k) ?? null };
    node.props.ref.current = frame;
    const say = (data: any) => win.dispatchEvent(Object.assign(new Event("message"), { source: contentWindow, data }));
    return { node, style, marks, frame, say, change: (patch: any) => { props = { app: { ...app, ...patch } , onClose() { } }; ui.render(props); return ui.render(props); } };
}

/** 真的跑注入的那段腳本；look 是小應用頂端的樣子 */
function inside(srcDoc: string, look: Record<string, string>, post: (data: any) => void) {
    const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec(srcDoc)![1];
    const body = { childNodes: [], querySelectorAll: () => [] }, page: any = new EventTarget();
    Object.assign(page, { body, documentElement: {}, readyState: "complete", visibilityState: "visible", elementsFromPoint: () => [body] });
    const win: any = Object.assign(new EventTarget(), { innerWidth: 390 });
    Function("window", "document", "parent", "getComputedStyle", "MutationObserver", "setTimeout", "Element", script)(win, page, { postMessage: post }, () => ({ backgroundColor: "rgba(0, 0, 0, 0)", backgroundImage: "none", ...look }), class { observe() { } }, () => 0, class { });
    return { again: (next: Record<string, string>) => { Object.assign(look, next); page.dispatchEvent(new Event("visibilitychange")); } };
}
const colorOf = (look: Record<string, string>) => { const sent: any[] = []; inside(open().node.props.srcDoc, look, data => sent.push(data)); return sent.find(data => data.type === "app.top-color")?.color; };

test("MK113、114 頂端的顏色報得出來：實色、半透明、漸層；沒底色的不報", () => {
    assert.equal(colorOf({ backgroundColor: "rgb(12, 34, 56)" }), "rgb(12, 34, 56)");
    assert.equal(colorOf({ backgroundColor: "rgba(0, 0, 0, 0.5)" }), "rgb(128, 128, 128)");
    assert.equal(colorOf({ backgroundImage: "linear-gradient(rgb(9, 19, 29), rgb(200, 200, 200))" }), "rgb(9, 19, 29)");
    assert.equal(colorOf({ backgroundImage: "linear-gradient(#123456, #fff)" }), "rgb(18, 52, 86)");
    assert.equal(colorOf({ backgroundImage: "url(a.png)" }), undefined);
    assert.equal(colorOf({}), undefined);
});

test("注入腳本裡沒有掉了反斜線的正則", () => {
    const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec(open().node.props.srcDoc)![1];
    assert.match(script, /replace\(\/\\s\+\/g/);
    assert.doesNotMatch(script, /\[da-f\]|rgba\?\(\[\^\)\]\+\)[/|]/);
});

test("宿主收到顏色只給狀態列用，不鋪在小應用底下；換了應用就清掉；沙盒不變", async () => {
    const x = open();
    const app = inside(x.node.props.srcDoc, { backgroundColor: "rgb(12, 34, 56)" }, x.say);
    assert.equal(x.marks.get("data-top-color-reported"), "true");
    assert.equal(x.style.get("--app-top-color"), "rgb(12, 34, 56)");
    assert.equal(x.style.has("background-color"), false, "頁面沒鋪底的小應用不會整頁變色");
    app.again({ backgroundColor: "rgb(200, 100, 50)" });
    assert.equal(x.style.get("--app-top-color"), "rgb(200, 100, 50)", "小應用換色跟著換");
    x.say({ source: "ai-phone-custom-app-frame", type: "app.top-color", frameId: /var frameId = "([^"]+)"/.exec(x.node.props.srcDoc)![1], color: "red;x" });
    assert.equal(x.style.get("--app-top-color"), "rgb(200, 100, 50)", "不是顏色的不收");
    const next = x.change({ entryHtml: "<p>別的</p>" }).find(n => n.type === "iframe")!;
    await tick();
    assert.equal(x.style.size, 0); assert.equal(x.marks.size, 0);
    assert.equal(next.props.sandbox, "allow-scripts allow-downloads");
});

test("狀態列取色：報過的小應用用它的顏色，沒報過和離開後用底下那頁的", () => {
    class Frame { style: any; children = []; parentElement = null; constructor(private x: any) { this.style = x.style; } getAttribute(k: string) { return this.x.getAttribute(k); } hasAttribute() { return false; } getBoundingClientRect() { return { top: 0, bottom: 800, width: 390, height: 800 }; } }
    const x = open(), frame: any = new Frame(x.frame);
    const page: any = { children: [], parentElement: null, hasAttribute: () => false, getBoundingClientRect: frame.getBoundingClientRect };
    let hits: any[] = [frame, page];
    const old = { document: globalThis.document, HTMLIFrameElement: globalThis.HTMLIFrameElement, getComputedStyle: globalThis.getComputedStyle, innerWidth: globalThis.innerWidth, innerHeight: globalThis.innerHeight };
    Object.assign(globalThis, {
        document: { elementsFromPoint: () => hits, body: page, documentElement: {} }, HTMLIFrameElement: Frame, innerWidth: 390, innerHeight: 800,
        getComputedStyle: (el: any, pseudo?: string) => pseudo ? { content: "none" } : { backgroundColor: el === frame ? "rgb(255, 255, 255)" : "rgb(240, 241, 242)", backgroundImage: "none", backgroundSize: "auto", opacity: "1" },
    });
    try {
        const top = () => readTopSurfaces(null)[0].color.slice(0, 3);
        assert.deepEqual(top(), [240, 241, 242]);
        inside(x.node.props.srcDoc, { backgroundColor: "rgb(12, 34, 56)" }, x.say);
        assert.deepEqual(top(), [12, 34, 56]);
        hits = [page];
        assert.deepEqual(top(), [240, 241, 242]);
    } finally { Object.assign(globalThis, old); }
});
