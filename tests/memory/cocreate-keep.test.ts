// 共創：重寫、改字重送沒寫成時，原本那段和後面的都還在；寫成才換掉；等的時候又寫的、換到別本的都不會被蓋掉。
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
    const env = { sent: [] as string[][], reply: async (_on: any, _signal: AbortSignal, _draft: any): Promise<string> => "門後是一條街。", working: null as null | ((draft: any) => any) };
    const made = store.createCoCreateSession("試寫", id);
    store.saveCoCreateSession({ ...made, messages: rows.map(([role, content], i) => ({ ...store.createCoCreateMessage(role as never, "write", content, "x", made.activeChapterId), createdAt: new Date(Date.now() - 60_000 + i * 1000).toISOString() })) } as never);
    const libs = await realLibs(APP, {
        "@/lib/cocreate-engine": {
            generateCoCreateReply: async (draft: any, _mode: string, on: any, options: any) => { env.sent.push(draft.messages.map((m: any) => m.content)); const content = await env.reply(on, options.signal, draft); return { content, updatedSession: env.working?.(draft) ?? draft }; },
            CoCreateCutError: class extends Error {}, generateCoCreateChapterAutoArchive: async () => null, generateCoCreateSessionMemory: async () => null,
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

test("重試以下：失敗時原本那段和後面的都還在，等的時候存檔也一直是原本的；只送一次", async () => {
    const x = await open(), w = wait(); x.env.reply = async on => { await on.onAssistantDelta("寫到一半"); await w.pending; throw Error("429 太多次"); };
    void x.pick(1, /重試以下/); await settle();
    assert.deepEqual(x.rows(), OLD, "還沒寫成，存檔不動");
    w.finish(); await settle(); x.draw();
    assert.deepEqual(x.rows(), OLD); assert.equal(x.shown(), 4); assert.match(x.wrong(), /429/);
    assert.deepEqual(x.env.sent, [["他推開門。"]]);
    assert.equal(x.stored().backendLogs.at(-1)?.error ?? x.stored().backendLogs[0].error, "429 太多次", "失敗紀錄照留");
});

test("重試以下：按停止、寫到一半離開頁面，原本的都還在", async () => {
    const x = await open(); x.env.reply = async (on, signal) => { await on.onAssistantDelta("寫到一半"); await new Promise((_, no) => signal.addEventListener("abort", () => no(new DOMException("停", "AbortError")))); return ""; };
    void x.pick(1, /重試以下/); await settle();
    x.button(/停止/)!.onClick(); await settle(); x.draw();
    assert.deepEqual(x.rows(), OLD); assert.equal(x.shown(), 4);
    const y = await open(), w = wait(); y.env.reply = async () => { await w.pending; throw Error("斷線"); };
    void y.pick(1, /重試以下/); await settle(); y.ui.leave(); assert.deepEqual(y.rows(), OLD, "這時關掉也在");
    w.finish(); await settle(); assert.deepEqual(y.rows(), OLD);
});

test("重試以下：寫成才換掉，前面照留、不多一段", async () => {
    const x = await open(); await x.pick(1, /重試以下/); await settle();
    assert.deepEqual(x.rows(), ["user:他推開門。", "assistant:門後是一條街。"]); assert.equal(x.shown(), 2);
});

test("等的時候離開又回來寫了新的：失敗不動它，寫成也不蓋掉它", async () => {
    for (const ok of [false, true]) {
        const x = await open(), w = wait(); x.env.reply = async () => { await w.pending; if (!ok) throw Error("斷線"); return "門後是一條街。"; };
        void x.pick(1, /重試以下/); await settle(); x.ui.leave();
        x.env.reply = async () => "潮水退了。";
        const again = x.mount(); await again.enter(); await again.send("天亮了。"); await settle();
        assert.deepEqual(x.rows(), [...OLD, "user:天亮了。", "assistant:潮水退了。"]);
        w.finish(); await settle();
        assert.deepEqual(x.rows(), ok ? ["user:他推開門。", "assistant:門後是一條街。", "user:天亮了。", "assistant:潮水退了。"] : [...OLD, "user:天亮了。", "assistant:潮水退了。"]);
    }
});

test("編輯並重回：沒寫成時原句和後面的都在，改好的字回到輸入框，再送一次就好；寫成才換掉", async () => {
    const x = await open(); x.env.reply = async () => { throw Error("斷線"); };
    x.pick(0, /編輯並重回/); await x.send("他踹開門。"); await settle(); x.draw();
    assert.deepEqual(x.rows(), OLD); assert.equal(x.box().value, "他踹開門。");
    x.env.reply = async () => "門板倒了。";
    await x.send("他踹開門。"); await settle();
    assert.deepEqual(x.rows(), ["user:他踹開門。", "assistant:門板倒了。"], "還是同一句，不會多一段");
    assert.deepEqual(x.env.sent, [["他踹開門。"], ["他踹開門。"]]);
});

test("等的時候換到別本作品：寫好的回到原本那本，不寫進正在看的那本，也不把人拉走", async () => {
    const x = await open(), w = wait(); x.env.reply = async on => { await on.onAssistantDelta("門後"); await w.pending; await on.onAssistantDelta("是一條街。"); return "門後是一條街。"; };
    const other = store.createCoCreateSession("另一本", x.id);
    x.ui.leave(); const y = x.mount(); await y.enter();
    void y.pick(1, /重試以下/); await settle();
    y.button(/返回/)!.onClick(); y.draw(); y.work("另一本").onClick(); await settle(); y.draw();
    w.finish(); await settle(); y.draw();
    assert.deepEqual(x.rows(), ["user:他推開門。", "assistant:門後是一條街。"]);
    assert.deepEqual(store.getStoredCoCreateSession(other.id)!.messages, []); assert.equal(y.shown(), 0);
    assert.equal(JSON.parse(kvGet(LIBRARY)!).activeSessionId, other.id);
});

test("等的時候把這本刪了：寫完不會再長回來", async () => {
    const x = await open(), w = wait(); x.env.reply = async () => { await w.pending; return "門後是一條街。"; };
    void x.pick(1, /重試以下/); await settle(); x.ui.leave(); store.deleteCoCreateSession(x.made.id);
    w.finish(); await settle(); assert.equal(store.getStoredCoCreateSession(x.made.id), null);
});

test("平常寫：她的那段先存好，失敗也在；寫成接在後面；存章節不會把重寫中的原文弄丟", async () => {
    const x = await open([]); x.env.reply = async () => { throw Error("斷線"); }; await x.send("他推開門。"); assert.deepEqual(x.rows(), ["user:他推開門。"]);
    x.env.reply = async () => "門後是海。"; await x.send("再試。"); assert.deepEqual(x.rows(), ["user:他推開門。", "user:再試。", "assistant:門後是海。"]);
    const y = await open(), w = wait(); y.env.reply = async () => { await w.pending; throw Error("斷線"); };
    void y.pick(1, /重試以下/); await settle();
    y.button(/^章節$/)!.onClick(); y.draw(); y.button(/新增/)!.onClick(); await settle(); y.draw();
    assert.deepEqual(y.rows(), OLD, "這時存的章節不會帶走訊息");
    const chapters = y.stored().chapters.length; w.finish(); await settle();
    assert.deepEqual(y.rows(), OLD); assert.equal(y.stored().chapters.length, chapters, "新增的章節也在");
});

test("沒寫成時最後寫著原因，按「重新生成」照那次的做法再送一次：自己那段、重寫、改字重送都一樣，不會多一段", async () => {
    const x = await open([]); x.env.reply = async on => { await on.onAssistantDelta("寫到一半"); throw Error("429 太多次"); };
    await x.send("他推開門。"); x.draw();
    assert.match(x.wrong(), /沒寫成：429 太多次/); assert.equal(x.again().length, 1);
    const w = wait(); x.env.reply = async () => { await w.pending; return "門後是海。"; };
    const press = x.again()[0].onClick; press(); await settle();
    assert.equal(x.again().length, 0, "寫的時候沒有這顆，不能連按"); w.finish(); await settle(); x.draw();
    assert.deepEqual(x.rows(), ["user:他推開門。", "assistant:門後是海。"]); assert.equal(x.wrong(), ""); assert.equal(x.env.sent.length, 2);
    // 重寫失敗：再按還是重寫同一段
    x.env.reply = async () => { throw Error("斷線"); }; await x.pick(1, /重試以下/); await settle();
    assert.match(x.wrong(), /斷線/); assert.deepEqual(x.rows(), ["user:他推開門。", "assistant:門後是海。"]);
    x.env.reply = async () => "門後是牆。"; x.again()[0].onClick(); await settle();
    assert.deepEqual(x.rows(), ["user:他推開門。", "assistant:門後是牆。"]); assert.deepEqual(x.env.sent.at(-1), ["他推開門。"]);
    // 改字重送失敗
    x.env.reply = async () => { throw Error("斷線"); }; x.pick(0, /編輯並重回/); await x.send("他踹開門。"); x.draw();
    x.env.reply = async () => "門板倒了。"; x.again()[0].onClick(); await settle();
    assert.deepEqual(x.rows(), ["user:他踹開門。", "assistant:門板倒了。"]);
});

test("停在自己那段還沒有回應：重開也按得到；寫好的作品沒有這一行", async () => {
    const x = await open([["user", "他推開門。"]]);
    assert.match(x.wrong(), /這段還沒有回應/); assert.equal(x.env.sent.length, 0, "不會自己送");
    x.again()[0].onClick(); await settle(); assert.deepEqual(x.rows(), ["user:他推開門。", "assistant:門後是一條街。"]);
    assert.equal((await open()).again().length, 0);
});

test("離開後才寫完：這次改到的章節寫進去，她另外改的留著", async () => {
    const { mergeCoCreateInBackground } = await import("../../lib/cocreate-keep");
    const chapter = (id: string, content: string) => ({ id, content }), base: any = { title: "舊", writerNotebook: "", chapters: [chapter("a", "甲"), chapter("b", "乙")], messages: [] };
    const written = { ...base, title: "模型改的", chapters: [chapter("a", "甲新"), chapter("b", "乙新"), chapter("c", "丙")] };
    const stored = { ...base, writerNotebook: "她記的", chapters: [chapter("a", "甲"), chapter("b", "她改的乙"), chapter("d", "她加的")] };
    const out = mergeCoCreateInBackground(stored, base, written);
    assert.deepEqual([out.title, out.writerNotebook, out.chapters.map(c => c.content)], ["模型改的", "她記的", ["甲新", "她改的乙", "她加的", "丙"]]);
});

test("存不進去：等的時候沒有寫過少一截的版本；寫成那一次存失敗，手機裡仍是完整的舊版，不是兩頭空", async () => {
    const x = await open(), w = wait(), tried: string[][] = [];
    idbFaults.kv = key => { if (key === LIBRARY) { tried.push(x.rows()); throw Object.assign(Error("已滿"), { name: "QuotaExceededError" }); } };
    try {
        x.env.reply = async () => { await w.pending; return "門後是一條街。"; };
        void x.pick(1, /重試以下/); await settle();
        assert.deepEqual(tried, [], "寫成之前不去存");
        w.finish(); await settle();
        assert.ok(tried.length > 0); for (const rows of tried) assert.deepEqual(rows, ["user:他推開門。", "assistant:門後是一條街。"], "只存完整的新版");
    } finally { idbFaults.kv = undefined; }
});
