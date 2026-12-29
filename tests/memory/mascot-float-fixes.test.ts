// 桌面小助手的懸浮球與面板：草稿跟著對話走、收起時的彈窗、附圖、換書確認、拖曳與長按選單。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import * as state from "../../lib/mascot-state";
import * as context from "../../lib/mascot-context";
import * as events from "../../lib/mascot-events";

const FILE = "components/mascot/mascot-float.tsx";
const CALIBRATE = "mascot:nine-slice-calibration";
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function setup() {
    const chat = { messages: [], sessions: [], activeSessionId: "甲", hydrated: true, isThinking: false };
    const sent: { text: string; images: string[] }[] = [], notices: string[] = [], readers: (() => void)[] = [], observers: (() => void)[] = [];
    const slow = { on: false };
    const win = Object.assign(new EventTarget(), { confirm: () => true });
    win.addEventListener("global-notice", (event) => notices.push((event as CustomEvent<string>).detail));
    class Reader {
        result = "data:image/gif;base64,YQ=="; onload = () => {}; onerror = () => {};
        readAsDataURL(file: { type: string }) { const done = () => (file.type === "text/plain" ? this.onerror() : this.onload()); if (slow.on) readers.push(done); else queueMicrotask(done); }
    }
    class Observer { constructor(private run: () => void) {} observe() { observers.push(this.run); } disconnect() {} }
    const globals = { window: win, document: { querySelector: () => null }, FileReader: Reader, ResizeObserver: Observer, requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0) };
    const app = mountFile(FILE, "MascotFloat", {
        "@/lib/mascot-state": state, "@/lib/mascot-context": context, "@/lib/mascot-events": events,
        "@/lib/css-asset-tools": { NINE_SLICE_CALIBRATION_EVENT: CALIBRATE },
        "@/lib/mascot-settings": { getMascotSettingsSnapshot: () => ({ nickname: "夥伴", avatarImage: "" }), resolveMascotImageRef: async () => "", subscribeMascotSettings: () => () => {} },
        "@/lib/mascot-chat-store": {
            getMascotChatSnapshot: () => chat, subscribeMascotChat: () => () => {}, hydrateMascotChat: async () => {},
            hasMascotToolHistoryMessages: () => false, resetMascotConversation: () => {}, stopMascotGeneration: () => {},
            sendMascotMessage: async (message: { text: string; images: string[] }) => { sent.push(message); },
        },
    }, globals);
    // requestDiyWidgetPreview 用的是全域的 window
    Object.assign(globalThis, { window: win });
    const draw = () => { app.render(); return app.render(); };
    const find = (match: (node: ReturnType<typeof draw>[number]) => boolean) => draw().find(match);
    const input = () => find((node) => node.props.className === "mascot-chat-input")!;
    const type = (text: string) => input().props.onChange({ target: { value: text } });
    const images = () => draw().filter((node) => node.props.className === "mascot-pending-image-item").length;
    const file = (mime = "image/gif") => ({ name: mime === "text/plain" ? "文字.txt" : "圖.gif", type: mime });
    const pick = async (files: { name: string; type: string }[]) => {
        find((node) => node.props.type === "file")!.props.onChange({ currentTarget: { files, value: "" } });
        await tick();
    };
    const send = () => find((node) => node.props["aria-label"] === "傳送")!.props.onClick();
    const newChat = () => {
        find((node) => node.props["aria-label"] === "展開" || node.props["aria-label"] === "收起")!.props.onClick();
        find((node) => node.props.className === "mascot-grid-btn" && [node.props.children].flat().includes("新對話"))!.props.onClick();
    };
    const dialog = (name: string) => find((node) => typeof node.type === "function" && node.type.name === name);
    return { app, chat, sent, notices, readers, observers, slow, win, draw, find, input, type, images, file, pick, send, newChat, dialog };
}

async function open() {
    const ui = setup();
    context.setMascotContext({ page: "desktop", mode: "idle", label: "桌面", fields: {} });
    state.activateMascot({ left: 0, top: 0, width: 60, height: 60 } as DOMRect);
    await wait(state.MASCOT_TRANSITION_MS + 20);
    if (!state.isMascotPanelOpen()) state.toggleMascotPanel();
    ui.draw();
    return ui;
}

test("還沒送出的字和圖跟著對話走；新對話不帶過去", async () => {
    const ui = await open();
    ui.type("甲的草稿");
    await ui.pick([ui.file()]);
    ui.chat.activeSessionId = "乙";
    assert.equal(ui.input().props.value, "");
    assert.equal(ui.images(), 0);
    ui.chat.activeSessionId = "甲";
    assert.equal(ui.input().props.value, "甲的草稿");
    assert.equal(ui.images(), 1);
    ui.newChat();
    assert.equal(ui.input().props.value, "");
    assert.equal(ui.images(), 0);
});

test("圖還沒讀完就送出：這批取消並提示，不掛到下一則", async () => {
    const ui = await open();
    ui.slow.on = true;
    await ui.pick([ui.file()]);
    ui.type("看這張");
    ui.send();
    ui.readers.forEach((finish) => finish());
    await tick();
    assert.deepEqual(ui.sent.map((m) => [m.text, m.images.length]), [["看這張", 0]]);
    assert.equal(ui.images(), 0);
    assert.match(ui.notices.join(), /圖片還沒讀完/);
});

test("超過四張、不是圖片都會說", async () => {
    const ui = await open();
    await ui.pick(Array.from({ length: 5 }, () => ui.file()));
    assert.equal(ui.images(), 4);
    assert.match(ui.notices.join(), /有 1 張沒有加入/);
    ui.newChat();
    await ui.pick([ui.file("text/plain")]);
    assert.equal(ui.images(), 0);
    assert.match(ui.notices.join(), /只能附上圖片/);
});

test("收成小元件時預覽和校準視窗一樣出得來，換頁收掉上一頁的預覽", async () => {
    const ui = setup();
    state.deactivateMascot();
    await wait(state.MASCOT_TRANSITION_MS + 20);
    context.setMascotContext({ page: "desktop", mode: "idle", label: "桌面", fields: {} });
    ui.draw();
    assert.equal(events.requestDiyWidgetPreview({ templateId: "t", name: "示例", size: "1x1", htmlString: "" }), true);
    assert.ok(ui.dialog("DiyWidgetPreviewDialog"));
    context.setMascotContext({ page: "worldbook", mode: "viewing", label: "世界書列表", fields: {} });
    assert.equal(ui.dialog("DiyWidgetPreviewDialog"), undefined);
    ui.win.dispatchEvent(new CustomEvent(CALIBRATE, { detail: { request: {}, resolve() {}, reject() {} } }));
    assert.ok(ui.dialog("NineSliceCalibrationDialog"));
    assert.equal(state.isMascotPanelOpen(), false);
});

test("換一本世界書要重新確認", async () => {
    const ui = await open();
    const book = (name: string) => context.setMascotContext({ page: "worldbook", mode: "editing", label: name, fields: { worldbookName: name } });
    const asking = () => !!ui.find((node) => node.props.className === "mascot-confirm");
    book("甲書"); ui.draw();
    ui.find((node) => node.props["data-primary"] === "true")!.props.onClick();
    assert.equal(asking(), false);
    context.setMascotContext({ page: "worldbook", mode: "viewing", label: "世界書列表", fields: {} }); ui.draw();
    book("乙書");
    assert.equal(asking(), true);
});

test("手勢被取消不收回；畫面變小把球挪回來", async () => {
    const ui = await open();
    const ball = () => ui.find((node) => node.props.className === "mascot-float")!;
    const shell = { clientWidth: 360, clientHeight: 660, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
    const ref = ball().props.ref as { current: unknown };
    ref.current = { getBoundingClientRect: () => ({ left: 298, top: 484, width: 56, height: 64 }), closest: () => shell, setPointerCapture() {} };
    ball().props.onPointerDown({ clientX: 0, clientY: 0, pointerId: 1 });
    ball().props.onPointerCancel();
    await wait(640);
    assert.equal(state.getMascotState(), "floating");
    ball().props.onPointerDown({ clientX: 0, clientY: 0, pointerId: 1 });
    ball().props.onPointerMove({ clientX: -200, clientY: 100 });
    ui.draw();
    Object.assign(shell, { clientWidth: 660, clientHeight: 360 });
    ui.observers.forEach((run) => run());
    assert.equal(ball().props.style.top, 360 - 64 - 34);
});

test("長按選單超出可見範圍就挪進來", () => {
    const keep = mountFile(FILE, "keepMenuVisible").out.keepMenuVisible as (el: unknown) => void;
    const box = (rect: object) => ({ getBoundingClientRect: () => rect });
    const list = { ...box({ top: 100, left: 20, right: 300 }), closest: () => box({ top: 60 }) };
    const menu = { ...box({ top: 70, left: 10, right: 110 }), offsetTop: -34, style: {} as Record<string, string>, closest: () => list };
    keep(menu);
    assert.deepEqual(menu.style, { top: "-4px", marginLeft: "10px" });
});

test("讀不到圖就不能確認校準", () => {
    const dialog = mountFile(FILE, "NineSliceCalibrationDialog");
    let resolved = false;
    const initial = { sliceTop: 8, sliceRight: 8, sliceBottom: 8, sliceLeft: 8, displayTop: 4, displayRight: 4, displayBottom: 4, displayLeft: 4, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 };
    const props = { detail: { request: { initial, width: 80, height: 80, label: "示例", mediaRef: "ref" }, resolve: () => { resolved = true; }, reject() {} }, onClose() {} };
    const next = () => dialog.render(props).find((node) => node.props.className === "mascot-nine-btn mascot-nine-btn-primary")!.props.onClick();
    next(); next(); next();
    assert.equal(resolved, false);
});
