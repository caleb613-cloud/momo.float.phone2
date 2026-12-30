// 夢境劇場：從舊畫面續寫不會讓刪掉的夢回來、不蓋掉改過的字和別頁寫好的；退稿回到原本那一場；別頁正在寫的底稿不拿不清。
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { mountFile } from "./helpers/mount-file";
import { readPageDraft, writePageDraft } from "../../lib/use-page-draft";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as styleTexts from "../../lib/style-texts";
import * as bridge from "../../lib/chat-offline-bridge";
import * as journal from "../../lib/generation-journal";
import * as runs from "../../lib/generation-runs";
import * as position from "../../lib/dream-read-position";
import * as dream from "../../lib/dream-story";
import { DREAMS_KEY, deleteDream, generateDream, loadDreams } from "../../lib/dream-theatre";
import { UNREADABLE_SAVES_KEY } from "../../lib/keep-unreadable";
import { kvGet, kvSet } from "../../lib/kv-db";

let last = "";
const kitFetch = globalThis.fetch;
globalThis.fetch = (async (url: string, init: { body: string }) => { last = init.body; return kitFetch(url, init as never); }) as never;
const sentAll = () => last;
const LONG = "窗外的雨停了，他把傘收好，回頭看了一眼那條空下來的街，才慢慢走進門裡。";
const turn = (text: string, role: "char" | "user" | "wake" = "char", over = {}) => ({ role, text, at: 1, ...over });
const sample = (characterId: string, id: string, turns = [turn("林中小屋")]): dream.DreamStory => ({ id, characterId, turns, style: "inner", seed: "", aware: false, createdAt: 1, updatedAt: 1 });
const stored = (id: string) => dream.loadDreamStories().find(item => item.id === id);
const texts = (id: string) => stored(id)!.turns.map(item => item.text);

test("DM15 別處刪掉的夢，用舊畫面續寫不會回來，也不送出", async () => {
    const { id } = newChar(), story = sample(id, "s15");
    dream.saveDreamStory(story); dream.deleteDreamStory("s15"); setModel(() => LONG);
    await assert.rejects(dream.generateDreamStoryTurn(story, { kind: "continue" }), /已經刪掉/);
    assert.equal(calls.length, 0); assert.equal(stored("s15"), undefined);
    // 全新的一場照常開始
    const fresh = dream.newDreamStory(id, "雨", "inner");
    assert.equal((await dream.generateDreamStoryTurn(fresh, { kind: "start" })).turns.length, 1);
});

test("DM16 改過的字：從舊畫面續寫照改過的，送出的也是改過的", async () => {
    const { id } = newChar(), story = sample(id, "s16");
    dream.saveDreamStory(story); dream.editDreamStoryTurn(story, 0, "海邊燈塔"); setModel(() => LONG);
    const next = await dream.generateDreamStoryTurn({ ...story, style: "action" }, { kind: "continue" });
    assert.deepEqual(texts("s16"), ["海邊燈塔", LONG]); assert.deepEqual(next.turns.map(item => item.text), texts("s16"));
    assert.equal(stored("s16")!.style, "action", "寫法照畫面選的");
    assert.ok(sentAll().includes("海邊燈塔") && !sentAll().includes("林中小屋"));
});

test("DM17 兩頁開著同一場：後送的接在後面，前一頁寫的都還在；接著寫只動斷掉的那段", async () => {
    const { id } = newChar(), story = sample(id, "s17");
    dream.saveDreamStory(story); setModel(() => LONG);
    await dream.generateDreamStoryTurn(story, { kind: "user", text: "我推開門" });
    await dream.generateDreamStoryTurn(story, { kind: "continue" });
    assert.deepEqual(texts("s17"), ["林中小屋", "我推開門", LONG, LONG]);
    const cut = sample(id, "s17b", [turn("他正要開口", "char", { cut: "length" })]);
    dream.saveDreamStory(cut);
    // 等的時候又多了一段：接在原本斷掉的那段，多的留著
    setModel(() => { dream.patchDreamStory("s17b", now => ({ ...now, turns: [...now.turns, turn("別頁寫的")] })); return "，雨就落下來。"; });
    await dream.generateDreamStoryTurn(cut, { kind: "resume" });
    assert.deepEqual(texts("s17b"), ["他正要開口，雨就落下來。", "別頁寫的"]);
});

test("DM31 偷看清單讀不懂：原文留一份，再偷看、再刪都不會弄丟", async () => {
    const { id } = newChar(), broken = '[{"id":"old","fragments":[';
    for (const raw of [broken, '{"id":"old"}']) {
        kvSet(DREAMS_KEY, raw); assert.deepEqual(loadDreams(), []);
        setModel(() => `[場景] 走廊盡頭有一扇門\n[字幕] 門沒有關\n[場景] 他伸手推開\n[字幕] 裡面是海\n[醒來] 平靜｜枕邊有鹽的味道\n[醒來後]\n${LONG}${LONG}`);
        await generateDream(id, "inner").catch(() => deleteDream("沒有這場"));
        assert.ok(Object.values(JSON.parse(kvGet(UNREADABLE_SAVES_KEY) ?? "{}")).includes(raw));
    }
});

// ── 畫面 ──
const nodeOf = (list: any[], match: (node: any) => boolean) => list.find(match)?.props;
const drafts = new Map<string, string>();
function page(characterId: string, story: dream.DreamStory | null, write: () => Promise<dream.DreamStory>, tab: { runs: typeof runs; journal: typeof journal } = { runs, journal }) {
    const view = mountFile("components/dreams/dream-writer.tsx", "DreamWriter", {
        "@/lib/style-texts": styleTexts, "@/lib/dream-read-position": position, "@/lib/generation-runs": tab.runs, "@/lib/generation-journal": tab.journal,
        "@/lib/dream-story": { ...dream, generateDreamStoryTurn: write }, "@/lib/use-generation-running": { useGenerationRunning: (key: string) => tab.runs.isGenerationRunning(key) },
        "@/lib/use-page-draft": { usePageDraft: (key: string, empty: string) => [drafts.get(key) ?? empty, (next: any) => { drafts.set(key, typeof next === "function" ? next(drafts.get(key) ?? empty) : next); }], readPageDraft, writePageDraft, useDraftOnHide: () => {} },
    }, { document: new EventTarget() });
    const draw = (): any[] => { view.render({ characterId, characterName: "阿澈", story, onClose() {} }); return view.render({ characterId, characterName: "阿澈", story, onClose() {} }); };
    return {
        draw, leave: () => view.leave(),
        input: () => nodeOf(draw(), node => node.props.className === "dream-input dream-turn-input"),
        seed: () => nodeOf(draw(), node => node.props.className === "dream-input dream-seed-input"),
        press: (label: string) => nodeOf(draw(), node => node.type === "button" && node.props.children?.[1] === label).onClick() as Promise<void>,
    };
}
const tick = async () => { for (let i = 0; i < 4; i++) await new Promise<void>(resolve => setImmediate(resolve)); };
const wait = () => { let finish!: () => void; const pending = new Promise<void>(resolve => { finish = resolve; }); return { finish, pending }; };

for (const [name, other] of [["DM39 另一場", "story"], ["DM40 新的一場", "new"], ["DM41 已經醒的那場", "ended"]] as const) test(`${name}：等的時候離開去開它，退稿不會跑過去，回原本那場才看得到`, async () => {
    const c = `role-${other}`, a = sample(c, `a-${other}`), w = wait();
    const x = page(c, a, async () => { await w.pending; throw Error("斷線"); });
    x.input().onChange({ target: { value: "收好門票" } });
    const sent = x.press("送出"); await tick(); x.leave();
    const y = page(c, other === "new" ? null : sample(c, `b-${other}`, other === "ended" ? [turn("夢"), turn("醒了", "wake")] : undefined), async () => { throw Error("不該送"); });
    y.draw(); w.finish(); await sent;
    if (other === "story") assert.equal(y.input().value, "");
    if (other === "new") assert.equal(y.seed().value, "");
    y.draw(); y.leave();
    const z = page(c, a, async () => { throw Error("不該送"); });
    z.draw(); assert.equal(z.input().value, "收好門票"); z.leave();
});

test("開場的主題沒寫成，還是回到新的一場；重新整理後接回來的續寫回到那一場", () => {
    journal.giveBackInput("dream:role-seed", "一片海");
    const x = page("role-seed", null, async () => { throw Error(); }); x.draw(); assert.equal(x.seed().value, "一片海"); x.leave();
    journal.giveBackInput("dream:s-back", "我往前走");
    const y = page("role-seed", sample("role-seed", "s-back"), async () => { throw Error(); }); y.draw(); assert.equal(y.input().value, "我往前走"); y.leave();
});

/** 兩個分頁：各有自己的記憶體，共用 localStorage 和瀏覽器的鎖 */
function tabs() {
    const locks = new Set<string>();
    const navigator = { locks: { request: async (key: string, _: unknown, run: (lock: unknown) => unknown) => { if (locks.has(key)) return run(null); locks.add(key); try { await run({}); } finally { locks.delete(key); } } } };
    const load = (file: string, need: Record<string, unknown>, names: Record<string, unknown> = {}) => {
        const out: any = {};
        Function("exports", "require", ...Object.keys(names), ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText)(out, (id: string) => need[id], ...Object.values(names));
        return out;
    };
    const tab = () => { const own = load("lib/generation-runs.ts", {}, { navigator }); return { runs: own as typeof runs, journal: load("lib/generation-journal.ts", { "./generation-runs": own }) as typeof journal }; };
    return [tab(), tab()];
}
const PREFIX = "float_generation_journal_v1:";
const drafted = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter(key => key.startsWith(`${PREFIX}dream:`)).map(key => JSON.parse(localStorage.getItem(key)!).input);

test("DM51、DM52 第一頁正在寫：第二頁重開不會拿走底稿，沒輪到就送出也不會蓋掉或清掉；寫完自己清", async () => {
    const [one, two] = tabs(), w = wait(), story = sample("role-tabs", "s-tabs");
    const x = page("role-tabs", story, async () => { await w.pending; return story; }, one);
    x.input().onChange({ target: { value: "第一頁寫的" } });
    const sent = x.press("送出"); await tick();
    assert.deepEqual(drafted(), ["第一頁寫的"]);
    assert.deepEqual(await two.journal.takeInterruptedGenerations(), []);
    let called = 0;
    const y = page("role-tabs", story, async () => { called++; return story; }, two);
    y.input().onChange({ target: { value: "第二頁寫的" } });
    await y.press("送出"); await tick();
    assert.equal(called, 0); assert.equal(y.input().value, "第二頁寫的", "沒送成，字還在");
    assert.deepEqual(drafted(), ["第一頁寫的"]);
    w.finish(); await sent; await tick();
    assert.deepEqual(drafted(), []);
    // 真的被關掉的底稿照樣接得回來，而且記得是哪一場
    one.journal.beginGenerationJournal("dream", "s-tabs", "關掉前寫的");
    assert.deepEqual((await two.journal.takeInterruptedGenerations()).map(item => [item.key, item.input]), [["dream:s-tabs", "關掉前寫的"]]);
    x.leave(); y.leave();
});
