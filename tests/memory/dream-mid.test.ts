// 夢境劇場：沒聊過不幫他開空聊天室；工具紀錄不算聊過；世界書「看最近幾則」只看那幾段；補寫醒來帶性格和世界書；
// 沒收尾的思考不當正文；時間不當成名字；壞掉的一筆不擋其他；筆法兩頁一致；晚到的夢不蓋掉眼前的；退回來的字不弄丟。
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { mountFile } from "./helpers/mount-file";
import test from "node:test";
import assert from "node:assert/strict";
import * as bridge from "../../lib/chat-offline-bridge";
import * as chat from "../../lib/chat-storage";
import * as journal from "../../lib/generation-journal";
import * as runs from "../../lib/generation-runs";
import * as position from "../../lib/dream-read-position";
import * as dream from "../../lib/dream-story";
import * as theatre from "../../lib/dream-theatre";
import { recentPrivateChat } from "../../lib/app-character-context";
import { kvGet, kvSet } from "../../lib/kv-db";
import { loadBindingConfig, saveBindingConfig, saveWorldBooks } from "../../lib/settings-storage";

const LONG = "窗外的雨停了，他把傘收好，回頭看了一眼那條空下來的街，才慢慢走進門裡。";
const turn = (text: string, role: "char" | "user" | "wake" = "char", over = {}) => ({ role, text, at: 1, ...over });
const sample = (characterId: string, id: string, turns = [turn("林中小屋")], over = {}): dream.DreamStory => ({ id, characterId, turns, style: "inner", seed: "", aware: false, createdAt: 1, updatedAt: 1, ...over });
const PARTS = "【字幕】門開了。\n【記憶】有座橋。\n【字幕】走到港口。";
const MOOD = "【醒來】輕快｜窗邊有風。";
const books = (entries: object[]) => {
    saveWorldBooks([{ id: "wb", name: "書", createdAt: "", updatedAt: "", entries: entries.map((over, i) => ({ uid: `e${i}`, key: "", content: "", comment: "", use_regex: false, disable: false, constant: false, position: 1, depth: 4, probability: 100, useProbability: false, role: 0, insertion_order: i, ...over })) }] as never);
    const cfg = loadBindingConfig(); cfg.globalDefaults = { ...cfg.globalDefaults, worldBookIds: ["wb"] }; saveBindingConfig(cfg);
};

test("還沒聊過的角色：讀私聊不會多出一個空的聊天室", () => {
    const { id } = newChar(); chat.saveChatSessions([]);
    assert.deepEqual(recentPrivateChat(id, { char: "阿澈", user: "小滿" }, 5), []);
    assert.equal(chat.loadChatSessions().length, 0);
});

test("只剩工具紀錄或收回的話不算聊過，有真的說過話才算", () => {
    const { id, sid } = newChar();
    chat.pushChatMessage({ sessionId: sid, role: "assistant", content: "查天氣", mediaType: "tool_call" } as never);
    assert.equal(theatre.hasRecentPrivateChat(id), false);
    chat.pushChatMessage({ sessionId: sid, role: "user", content: "早安" } as never);
    assert.equal(theatre.hasRecentPrivateChat(id), true);
});

test("世界書條目設了看最近一則：只比對她這一步，舊段落裡的字不算", async () => {
    const { id } = newChar(); books([{ key: "檸檬茶", content: "黃茶杯在窗邊", scanDepth: 1 }, { key: "檸檬茶", content: "檸檬是自己種的" }]);
    const story = sample(id, "depth", [turn("桌上有檸檬茶"), turn("走出門", "user"), turn("路很長")]);
    dream.saveDreamStory(story); setModel(() => LONG);
    const next = await dream.generateDreamStoryTurn(story, { kind: "user", text: "我們回家" });
    assert.ok(!calls[0].includes("黃茶杯在窗邊")); assert.ok(calls[0].includes("檸檬是自己種的"));
    await dream.generateDreamStoryTurn(next, { kind: "user", text: "再倒一杯檸檬茶" });
    assert.ok(calls[1].includes("黃茶杯在窗邊"));
});

test("補寫醒來：帶著他的性格和常駐世界書，還是只多送一次", async () => {
    const { id } = newChar({ personality: "慢熟但健談" }); books([{ constant: true, content: "這裡的人都穿格子襯衫" }]);
    setModel(() => calls.length === 1 ? `${PARTS}\n${MOOD}` : LONG);
    const made = await theatre.generateDream(id);
    assert.equal(calls.length, 2); assert.equal(made.wakeStory, LONG);
    assert.ok(calls[1].includes("慢熟但健談")); assert.ok(calls[1].includes("這裡的人都穿格子襯衫"));
});

test("還在思考就被切斷：不存成夢，也不當成醒來那段；寫完整的照收", async () => {
    const { id } = newChar(), story = sample(id, "think"); dream.saveDreamStory(story);
    setModel(() => ({ truncated: "<think>先想想他會怎麼反應，也許從雨開始寫。" }));
    await assert.rejects(dream.generateDreamStoryTurn(story, { kind: "continue" }));
    assert.equal(dream.loadDreamStories().find(s => s.id === "think")!.turns.length, 1);
    assert.equal(dream.cleanDreamStoryOutput(`<think>想\n<content>${LONG}</content>`), LONG);
    assert.equal(dream.cleanDreamStoryOutput(`<think>想</think>${LONG}`), LONG);
    assert.equal(theatre.cleanWakeStory(`<thinking>${LONG}${LONG}`, true), "");
    assert.equal(theatre.cleanWakeStory(`<think>想\n【醒來後】\n${LONG}`), LONG);
});

test("字幕寫時間不會變成名字，真的對白照樣有名字", () => {
    const { fragments } = theatre.parseDreamOutput(`【字幕】12:30，門開了。\n【字幕】早上7：05的車開走了。\n【字幕】林澄：3點再走。\n${MOOD}\n【醒來後】${LONG}`);
    assert.deepEqual(fragments.map(f => [f.speaker, f.lines[0]]), [[undefined, "12:30，門開了。"], [undefined, "早上7：05的車開走了。"], ["林澄", "3點再走。"]]);
});

test("清單裡壞掉的一筆不擋別的：偷看照刪、寫的夢照讀、位置照記，壞的那筆原樣留著", () => {
    const { id } = newChar(), good = { id: "g", characterId: id, createdAt: 1, fragments: [], wake: { label: "靜", line: "風" } };
    kvSet(theatre.DREAMS_KEY, JSON.stringify([null, good, { ...good, id: "h" }]));
    theatre.deleteDream("g");
    assert.deepEqual(theatre.loadDreams().map(d => d.id), ["h"]); assert.equal(JSON.parse(kvGet(theatre.DREAMS_KEY)!).length, 2);
    kvSet(dream.DREAM_STORIES_KEY, JSON.stringify([{ ...sample(id, "hole"), turns: [null, turn("還在", "wake")] }]));
    assert.equal(dream.isDreamStoryEnded(dream.loadDreamStories()[0]), true);
    localStorage.setItem(position.DREAM_READ_POSITION_KEY, JSON.stringify({ bad: null }));
    position.saveDreamReadPosition("ok", { turn: 1, ratio: 0.7 });
    assert.deepEqual(position.resolveDreamReadPosition("ok", 3), { turn: 1, ratio: 0.7 });
});

const later = <T,>() => { let done!: (v: T) => void; const wait = new Promise<T>(resolve => { done = resolve; }); return { wait, done }; };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function writer(characterId: string, story: dream.DreamStory | null, write: () => Promise<dream.DreamStory> = async () => { throw Error("不該送"); }) {
    const drafts: Record<string, string> = {};
    const ui = mountFile("components/dreams/dream-writer.tsx", "DreamWriter", {
        "@/lib/chat-offline-bridge": bridge, "@/lib/generation-runs": runs, "@/lib/generation-journal": journal, "@/lib/dream-read-position": position,
        "@/lib/dream-story": { ...dream, generateDreamStoryTurn: write },
        "@/lib/use-page-draft": { usePageDraft: (key: string, empty: string) => [drafts[key] ?? empty, (next: string) => { drafts[key] = next; }] },
        "@/lib/use-generation-running": { useGenerationRunning: (key: string) => runs.isGenerationRunning(key) },
    }, { document: new EventTarget() });
    const draw = () => { ui.render({ characterId, characterName: "阿澈", story, onClose() {} }); return ui.render({ characterId, characterName: "阿澈", story, onClose() {} }); };
    const label = (text: string) => draw().find(el => el.type === "button" && [el.props.children].flat().includes(text))!.props;
    return { draw, label, leave: ui.leave, field: () => draw().find(el => /dream-(turn|seed)-input/.test(String(el.props.className)))!.props };
}

test("已經在打新的：退回來的那份先留著，不會兩邊都沒有", () => {
    const { id } = newChar(), story = sample(id, "keep"); dream.saveDreamStory(story);
    const x = writer(id, story); x.field().onChange({ target: { value: "新寫的" } }); x.draw();
    journal.giveBackInput("dream:keep", "收好門票"); assert.equal(x.field().value, "新寫的"); x.leave();
    const y = writer(id, story); y.draw(); assert.equal(y.field().value, "收好門票"); y.leave();
    const z = writer(id, null); z.field().onChange({ target: { value: "新主題" } }); z.draw();
    journal.giveBackInput(`dream:${id}`, "舊主題"); assert.equal(z.field().value, "新主題"); z.leave();
    assert.equal(journal.takeRecoveredInput(`dream:${id}`), "舊主題");
});

test("接回背景寫完的那一場：筆法照那一場", async () => {
    const { id } = newChar(), story = sample(id, "style", undefined, { style: "action" }), w = later<void>();
    dream.saveDreamStory(story); dream.saveDreamStyle("inner");
    const x = writer(id, story, async () => { await w.wait; return story; }), sent = x.label("繼續").onClick(); await tick(); x.leave();
    const y = writer(id, null); y.draw(); w.done(); await sent;
    y.draw(); assert.equal(y.label("動作")["aria-checked"], true); y.leave();
});

test("偷看的夢晚到：正在寫別場或看別場就不換掉，沒開別的照常播；寫夢改了筆法，回來首頁一樣", async () => {
    const { id } = newChar(); let reply = later<object>();
    const made = { id: "late", characterId: id, createdAt: 1, fragments: [], wake: { label: "靜", line: "風" } };
    dream.saveDreamStory(sample(id, "other")); dream.saveDreamStyle("inner");
    const ui = mountFile("components/dreams/dream-theatre.tsx", "DreamTheatre", {
        "@/lib/chat-offline-bridge": bridge, "@/lib/generation-runs": runs, "@/lib/dream-story": dream, "@/lib/dream-theatre": { ...theatre, generateDream: () => reply.wait },
        "@/lib/use-generation-running": { useGenerationRunning: () => false }, "./dream-writer": { DreamWriter: "writer" },
    }, { document: new EventTarget() });
    const draw = () => { ui.render({ characterId: id, characterName: "阿澈" }); return ui.render({ characterId: id, characterName: "阿澈" }); };
    const peek = () => draw().find(el => el.props["aria-label"] === "偷看一場夢")!.props.onClick();
    const stage = () => draw().filter(el => el.props.dream).length, writing = () => draw().find(el => el.type === "writer");
    const first = peek(); draw().filter(el => el.props.className === "dream-item-play").at(-1)!.props.onClick(); assert.ok(writing());
    reply.done(made); await first; assert.equal(stage(), 0); assert.ok(writing());
    dream.saveDreamStyle("action"); writing()!.props.onClose();
    assert.equal(draw().find(el => el.props.role === "radio" && el.props.children === bridge.OFFLINE_STYLE_LABELS.action)!.props["aria-checked"], true);
    reply = later(); const second = peek(); reply.done(made); await second; assert.equal(stage(), 1); ui.leave();
});
