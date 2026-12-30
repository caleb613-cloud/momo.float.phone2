// 小助手帶上「編輯中還沒儲存的角色內容」：按了才帶、只帶按的當下那份、只跟著接下來那一則。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { loadBindingConfig, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import * as store from "../../lib/character-storage";
import type { Character } from "../../lib/character-types";
import * as time from "../../lib/character-time";
import * as chat from "../../lib/mascot-chat-store";
import * as context from "../../lib/mascot-context";
import * as events from "../../lib/mascot-events";
import * as state from "../../lib/mascot-state";
import { executeMascotToolCall } from "../../lib/mascot-tools";
import * as realWorld from "../../lib/real-world/types";
import { mountFile } from "./helpers/mount-file";

type Rec = Record<string, any>;
const sent: { messages: { role: string; content: unknown }[] }[] = [];
const replies: (string | Error)[] = [];
globalThis.requestAnimationFrame = ((fn: FrameRequestCallback) => { setImmediate(() => fn(0)); return 0; }) as never;
globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    const next = replies.shift() ?? "好";
    if (next instanceof Error) throw next;
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: next } }] })}\n\n`);
}) as never;
const body = (i: number) => JSON.stringify(sent[i]);

const card = (over: Partial<Character> = {}): Character => ({ ...createCharacter({ name: "小晴", persona: "存檔人設", avatar: null }), id: "one", personality: "開朗", ...over });

/** 角色編輯畫面：真的頁面狀態，畫面以外的模組都是空的 */
function editor(char = card(), existing = true) {
    const screen = mountFile("components/phone-character-app.tsx", "CharArchiveView", {
        "@/lib/real-world/types": realWorld, "@/lib/character-storage": store, "@/lib/character-time": time, "@/lib/mascot-events": events, "@/lib/mascot-context": context,
        "@/components/character/signature-field": { useSignatureDraft: () => ({ dirty: false, value: {} }) },
        "@/components/character/character-home": { usePortraitFly: () => null, portraitStyle: () => ({}), Portrait: "Portrait" },
    }, { window: Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 840 }) });
    const show = (isEditing = true, next = char) => { char = next; const props = { char, isEditing, isExisting: existing, onSave() {}, onCancelEdit() {} }; screen.render(props); return screen.render(props); };
    const type = (label: string, value: string) => { const box = show().find((node) => node.props.label === label || node.props.placeholder === label)!.props; box.onChange(box.placeholder === label ? { target: { value } } : value); show(); };
    show();
    return { show, type, leave: screen.leave };
}

/** 小助手面板；送出走真的對話和引擎 */
async function panel() {
    const app = mountFile("components/mascot/mascot-float.tsx", "MascotFloat", {
        "@/lib/mascot-state": state, "@/lib/mascot-context": context, "@/lib/mascot-events": events, "@/lib/mascot-chat-store": chat,
        "@/lib/css-asset-tools": { NINE_SLICE_CALIBRATION_EVENT: "x" },
        "@/lib/mascot-settings": { getMascotSettingsSnapshot: () => ({ nickname: "夥伴", avatarImage: "" }), resolveMascotImageRef: async () => "", subscribeMascotSettings: () => () => {} },
    }, { window: Object.assign(new EventTarget(), { confirm: () => true }), document: { querySelector: () => null }, requestAnimationFrame: () => 0 });
    if (state.getMascotState() !== "floating") {
        state.activateMascot({ left: 0, top: 0, width: 60, height: 60 } as DOMRect);
        await new Promise((resolve) => setTimeout(resolve, state.MASCOT_TRANSITION_MS + 20));
    }
    if (!state.isMascotPanelOpen()) state.toggleMascotPanel();
    const draw = () => { app.render(); return app.render(); };
    const button = (): Rec | undefined => draw().find((node) => node.props["aria-pressed"] !== undefined)?.props;
    const label = () => [button()?.children].flat().filter((part) => typeof part === "string").join("");
    const send = async (text: string) => {
        draw().find((node) => node.props.className === "mascot-chat-input")!.props.onChange({ target: { value: text } });
        await draw().find((node) => node.props["aria-label"] === "傳送")!.props.onClick();
    };
    return { draw, button, label, send };
}

async function start(native = true) {
    saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k-secret", defaultModel: "m", enableNativeTools: native } as never]);
    const binding = loadBindingConfig();
    saveBindingConfig({ ...binding, mascotApiConfigId: "api1", globalDefaults: { ...binding.globalDefaults, apiConfigId: "api1" } });
    saveCharacters([card()]);
    await chat.hydrateMascotChat();
    chat.resetMascotConversation();
    sent.length = replies.length = 0;
}

test("沒有未儲存的改動就沒有按鈕；改了才有，改回去就收掉", async () => {
    await start();
    const page = editor(), ui = await panel();
    assert.equal(ui.button(), undefined);
    page.type("人設", "新寫的");
    assert.equal(ui.button()!["aria-pressed"], false);
    page.type("人設", "存檔人設");
    assert.equal(ui.button(), undefined);
    page.leave();
});

test("沒按就送出：請求裡沒有任何未儲存的字，也沒有說有草稿", async () => {
    for (const native of [true, false]) {
        await start(native);
        const page = editor(), ui = await panel();
        await ui.send("沒改時");
        chat.resetMascotConversation();
        page.type("名字或代號", "改名中");
        page.type("人設", "祕密草稿");
        page.type("性格", "祕密性格");
        await ui.send("沒改時");
        assert.equal(sent.length, 2);
        assert.equal(body(1), body(0));
        assert.doesNotMatch(body(1), /改名中|祕密/);
        page.leave();
    }
});

test("按了只帶按的當下那份、只跟著接下來那一則；同一則的工具輪照帶，不多打", async () => {
    for (const native of [true, false]) {
        await start(native);
        const page = editor(), ui = await panel();
        page.type("人設", "當下草稿");
        const off = ui.label();
        ui.button()!.onClick();
        assert.equal(ui.button()!["aria-pressed"], true);
        assert.notEqual(ui.label(), off);
        assert.equal(sent.length, 0, "按了不自動送");
        page.type("人設", "後來又改");
        replies.push('[執行動作:讀取角色({"name":"小晴"})]');
        await ui.send("看一下");
        assert.equal(sent.length, 2);
        for (const i of [0, 1]) {
            const last = sent[i].messages.filter((m) => m.role === "user" && String(m.content).startsWith("看一下"));
            assert.equal(last.length, 1);
            assert.match(String(last[0].content), /還沒儲存[\s\S]*persona:\n當下草稿/);
            assert.doesNotMatch(body(i), /後來又改|k-secret|你讀不到/);
        }
        assert.equal(ui.button()!["aria-pressed"], false);
        await ui.send("下一則");
        assert.doesNotMatch(body(2), /當下草稿/);
        assert.match(body(2), /看一下/);
        page.leave();
    }
});

test("欄位和「讀取角色」一樣；存檔不受影響", async () => {
    await start();
    const page = editor(), ui = await panel();
    page.type("人設", "當下草稿");
    ui.button()!.onClick();
    await ui.send("看");
    const read = await executeMascotToolCall({ name: "讀取角色", args: { name: "one" } } as never, { pageContext: context.getMascotContext(), history: [] } as never);
    assert.ok(String(sent[0].messages.at(-1)!.content).includes(read.data!.replace("存檔人設", "當下草稿")));
    assert.equal(loadCharacters()[0].persona, "存檔人設");
    page.leave();
});

test("送出前可以取消；儲存、關掉編輯、換角色、離開、開新對話都作廢", async () => {
    await start();
    const ui = await panel();
    const drop: Record<string, (page: ReturnType<typeof editor>) => void> = {
        取消: () => ui.button()!.onClick(),
        儲存: (page) => { page.show(false, card({ persona: "舊草稿" })); page.show(true); page.type("人設", "再改"); },
        關掉編輯: (page) => { page.show(false); page.show(true); page.type("人設", "再改"); },
        換角色: (page) => page.show(true, card({ id: "two", name: "小雨" })),
        離開: (page) => page.leave(),
        新對話: () => {
            ui.draw().find((node) => /^(展開|收起)$/.test(node.props["aria-label"] ?? ""))!.props.onClick();
            ui.draw().find((node) => node.props.className === "mascot-grid-btn" && [node.props.children].flat().includes("新對話"))!.props.onClick();
        },
    };
    for (const [name, act] of Object.entries(drop)) {
        await start();
        const page = editor();
        page.type("人設", "舊草稿");
        ui.button()!.onClick();
        assert.equal(ui.button()!["aria-pressed"], true, name);
        act(page);
        assert.notEqual(ui.button()?.["aria-pressed"], true, name);
        await ui.send("說說看");
        assert.doesNotMatch(body(0), /舊草稿/, name);
        page.leave();
    }
});

test("送出失敗後重新產生，帶的是同一份", async () => {
    await start();
    const page = editor(), ui = await panel();
    page.type("人設", "當下草稿");
    ui.button()!.onClick();
    replies.push(new Error("斷線"));
    await ui.send("看一下");
    page.type("人設", "後來又改");
    const { messages } = chat.getMascotChatSnapshot();
    assert.match(messages.at(-1)!.text, /出錯了/);
    chat.setMascotMessages(messages.slice(0, -1));
    await chat.generateMascotReply();
    assert.equal(sent.length, 2);
    assert.match(body(1), /當下草稿/);
    assert.doesNotMatch(body(1), /後來又改/);
    page.leave();
});

test("打字不會一直通知小助手，工具寫檔也不動表單", async () => {
    await start();
    const page = editor();
    let told = 0;
    const off = context.subscribeMascotContext(() => { told += 1; });
    page.type("人設", "一"); // 從沒改到有改
    const first = told;
    page.type("人設", "一二");
    page.type("性格", "一二三");
    assert.equal(told, first);
    off();
    await executeMascotToolCall({ name: "更新角色欄位", args: { name: "one", field: "persona", value: "工具寫的" } } as never, { pageContext: context.getMascotContext(), history: [] } as never);
    assert.equal(page.show().find((node) => node.props.label === "人設")!.props.value, "一二");
    page.leave();
});
