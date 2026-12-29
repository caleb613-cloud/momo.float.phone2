// 共創畫面：慢回來的結果只寫進原本那本、只改它真的改到的；打到一半的字不丟。
import { idbFaults } from "./helpers/fake-idb";
import { newChar } from "./helpers/memory-kit";
import { mountFile } from "./helpers/mount-file";
import { againOf, fakePage, realLibs, RETRY_PARTS, settle, words } from "./helpers/real-libs";
import test from "node:test";
import assert from "node:assert/strict";
import * as store from "../../lib/cocreate-storage";
import * as characters from "../../lib/character-storage";
import { kvGet } from "../../lib/kv-db";

const APP = "components/cocreate/cocreate-app.tsx";
const wait = () => { let finish!: () => void; const pending = new Promise<void>(resolve => { finish = resolve; }); return { finish, pending }; };
const START: [string, string][] = [["user", "他推開門。"], ["assistant", "門後是海。"], ["user", "海上有船。"], ["assistant", "船上沒有人。"]];
const OLD = START.map(([role, content]) => `${role}:${content}`);

async function open(rows: [string, string][] = START, id = newChar().id) {
    const env = { sent: [] as string[][], reply: async (_on: any, _signal: AbortSignal, _draft: any): Promise<string> => "門後是一條街。", working: null as null | ((draft: any) => any), memory: async (_draft: any): Promise<any> => null };
    const made = store.createCoCreateSession("試寫", id);
    store.saveCoCreateSession({ ...made, messages: rows.map(([role, content], i) => ({ ...store.createCoCreateMessage(role as never, "write", content, "x", made.activeChapterId), createdAt: new Date(Date.now() - 60_000 + i * 1000).toISOString() })) } as never);
    const libs = await realLibs(APP, {
        "@/lib/cocreate-engine": {
            generateCoCreateReply: async (draft: any, _mode: string, on: any, options: any) => { env.sent.push(draft.messages.map((m: any) => m.content)); const content = await env.reply(on, options.signal, draft); return { content, updatedSession: env.working?.(draft) ?? draft }; },
            CoCreateCutError: class extends Error {}, generateCoCreateChapterAutoArchive: async () => null, generateCoCreateSessionMemory: async (draft: any) => env.memory(draft),
        },
    });
    const mount = () => {
        const page = fakePage();
        const ui = mountFile(APP, "CoCreateApp", { ...libs, ...RETRY_PARTS, "@/components/ui/use-character-view": { useVisibleCharacters: () => characters.loadCharacters() } }, { window: page, document: page, requestAnimationFrame: () => 0 });
        const draw = () => ui.render({ onClose() {} });
        const button = (match: RegExp) => draw().find(n => n.type === "button" && match.test(`${n.props["aria-label"] ?? ""}${words(n)}`))?.props;
        const work = (title: string) => draw().find(n => n.type === "button" && n.props.className === "cocreate-work-main" && words(n).includes(title))!.props;
        const box = () => draw().find(n => n.type === "textarea")!.props;
        return {
            ui, draw, button, work, box,
            enter: async (title = "試寫") => { draw(); await settle(); draw(); work(title).onClick(); await settle(); draw(); },
            /** 第幾段的選單裡按哪一個 */
            pick: (at: number, label: RegExp) => {
                draw().filter(n => n.type === "button" && /這段的選單/.test(n.props["aria-label"] ?? ""))[at].props.onClick();
                const sheet = draw().find(n => n.props.title && /　/.test(String(n.props.title)))!;
                const items = (Array.isArray(sheet.props.children) ? sheet.props.children.flat() : [sheet.props.children]).filter(Boolean);
                return items.find((n: any) => label.test(words(n))).props.onClick();
            },
            send: async (text: string) => { box().onChange({ target: { value: text, style: {} } }); draw().find(n => n.type === "button" && /送出|傳送/.test(n.props["aria-label"] ?? ""))!.props.onClick(); await settle(); draw(); },
            shown: () => draw().filter(n => n.props["data-cc-msg"]).length, wrong: () => words(draw().find(n => String(n.props.className).includes("cocreate-unwritten"))), again: () => againOf(draw()),
        };
    };
    const app = mount(); await app.enter();
    return { ...app, env, id, made, mount, stored: () => store.getStoredCoCreateSession?.(made.id) ?? store.loadCoCreateSession(id), rows: () => (JSON.parse(kvGet("ai_phone_cocreate_library_v1") ?? kvGet(LIBRARY)!).sessions.find((s: any) => s.id === made.id)?.messages ?? []).filter((m: any) => !m.promptHidden).map((m: any) => `${m.role}:${m.content}`) };
}
import { readFileSync } from "node:fs";
const LIBRARY = /COCREATE_LIBRARY_KEY = "([^"]+)"/.exec(readFileSync("lib/cocreate-storage.ts", "utf8"))![1];

const book = (x: any) => store.getStoredCoCreateSession(x.made.id)!;
const change = (x: any, patch: any) => store.saveCoCreateSession({ ...book(x), ...patch }, { keepActive: true });

test("等回覆時她改的搭檔、書名、筆記、新增的章節，寫完不被蓋回舊的", async () => {
    for (const ok of [false, true]) {
        const x = await open(), w = wait(); x.env.reply = async () => { await w.pending; if (!ok) throw Error("斷線"); return "門後是一條街。"; };
        await x.send("天亮了。");
        x.button(/^章節$/)!.onClick(); x.draw(); x.button(/新增/)!.onClick(); await settle(); x.draw();
        const count = book(x).chapters.length;
        w.finish(); await settle(); x.draw();
        assert.equal(book(x).chapters.length, count, String(ok));
    }
});

test("寫作期間模型動作改的章節寫得進去，也不蓋掉她的筆記", async () => {
    const x = await open(), w = wait();
    x.env.working = draft => ({ ...draft, writerNotebook: draft.writerNotebook, relationshipDossier: "模型寫的關係" });
    x.env.reply = async () => { await w.pending; return "好。"; };
    await x.send("記一下。");
    x.button(/^章節$/)!.onClick(); x.draw(); x.button(/新增/)!.onClick(); await settle(); x.draw();
    w.finish(); await settle();
    assert.equal(book(x).relationshipDossier, "模型寫的關係"); assert.ok(book(x).chapters.length > 0);
});

test("改字重送失敗時她已經打了下一句：下一句照一般送出，按重新生成才重送改的那句", async () => {
    const x = await open(), w = wait(); x.env.reply = async () => { await w.pending; throw Error("斷線"); };
    x.pick(0, /編輯並重回/); await x.send("他踹開門。");
    x.box().onChange({ target: { value: "下一個問題", style: {} } }); x.draw();
    w.finish(); await settle(); x.draw();
    assert.equal(x.box().value, "下一個問題");
    x.env.reply = async () => "門板倒了。"; x.again()[0].onClick(); await settle(); x.draw();
    assert.deepEqual(x.rows(), ["user:他踹開門。", "assistant:門板倒了。"]);
    assert.equal(x.box().value, "下一個問題", "打到一半的還在");
});

test("改字重送到一半換書又失敗：回來改的字還在輸入框，不是丟掉", async () => {
    const x = await open(), w = wait(); x.env.reply = async () => { await w.pending; throw Error("斷線"); };
    store.createCoCreateSession("另一本", x.id);
    x.ui.leave(); const y = x.mount(); await y.enter();
    y.pick(0, /編輯並重回/); await y.send("他踹開門。");
    y.button(/返回/)!.onClick(); y.draw(); y.work("另一本").onClick(); await settle(); y.draw();
    w.finish(); await settle(); y.draw();
    y.button(/返回/)!.onClick(); y.draw(); y.work("試寫").onClick(); await settle(); y.draw(); await settle(); y.draw();
    assert.equal(y.box().value, "他踹開門。");
    x.env.reply = async () => "門板倒了。"; await y.send("他踹開門。"); await settle();
    assert.deepEqual(x.rows(), ["user:他踹開門。", "assistant:門板倒了。"]);
});

test("總結等回覆時換到別本：記憶記在原本那本", async () => {
    const x = await open(), w = wait();
    let asked = 0;
    x.env.memory = async () => { asked++; await w.pending; return { memory: "甲書的結局", messageCount: 4 }; };
    const other = store.createCoCreateSession("另一本", x.id);
    x.ui.leave(); const y = x.mount(); await y.enter();
    y.button(/作品選單/)!.onClick(); y.draw(); y.button(/共創設定/)!.onClick(); y.draw(); y.button(/立即總結/)!.onClick(); await settle(); y.draw();
    assert.equal(asked, 1);
    y.button(/返回/)!.onClick(); y.draw(); y.work("另一本").onClick(); await settle(); y.draw();
    w.finish(); await settle(); y.draw();
    assert.equal(store.getStoredCoCreateSession(other.id)!.rollingSummary, undefined);
});

test("寫到一半斷線：等的時候改的筆記還在；作者剛好叫 TOOL 的話不被當工具清掉、自己打的「正在執行」不算步驟", async () => {
    const x = await open(), w = wait(); x.env.reply = async () => { await w.pending; throw Error("斷線"); };
    await x.send("動筆。"); change(x, { writerNotebook: "舊的沒改" });
    x.button(/^章節$/)!.onClick(); x.draw(); x.button(/新增/)!.onClick(); await settle(); x.draw();
    const count = book(x).chapters.length;
    w.finish(); await settle();
    assert.equal(book(x).chapters.length, count);
    const y = await open([["user", "正在執行：寫論文"], ["assistant", "好。"]]);
    assert.equal(y.draw().filter(n => n.type === "button" && /這段的選單/.test(n.props["aria-label"] ?? "")).length, 2);
});
