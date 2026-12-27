// 內建遊戲：真正送出去的內容（攔下模型呼叫），和寫進角色記憶的那段話
import "./helpers/env";
import "./helpers/fake-idb";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { installFakeNetwork } from "./helpers/her-setup";
import { DOUDIZHU_GAME_HTML, TRUTH_OR_DARE_GAME_HTML } from "../../lib/game-builtin-html";

type Msg = { role: string; content: string };
type Call = { messages: Msg[]; characterId?: string };

/** 什麼都點得到、什麼都不做的假畫面 */
const dom = (): unknown => {
    const el: unknown = new Proxy(function () { /* 空 */ }, {
        get: (_t, k) => k === Symbol.toPrimitive ? () => 0 : k === "forEach" ? () => undefined : k === "length" ? 0 : k === "value" ? "" : el,
        set: () => true,
        apply: () => el,
    });
    return el;
};

/** 跑遊戲自己的程式，記下它叫了什麼；start 是要換掉的開場那行 */
function boot(html: string, startLine: string, expose: string, replies: { char?: string; host?: string } = {}) {
    const calls: Call[] = [];
    const packs: unknown[][] = [];
    const reply = (text: string | undefined) => async (payload: Call) => { calls.push(JSON.parse(JSON.stringify(payload))); return { content: text ?? "好。" }; };
    const records: { summary: string }[] = [];
    const win = {
        addEventListener() { /* 空 */ },
        AiPhoneGame: {
            getRoleLightPackage: async (...args: unknown[]) => { packs.push(args); return { messages: [{ role: "system", content: "【角色包】" }] }; },
            callLLM: reply(replies.char), callGlobalLLM: reply(replies.host), saveGame: async () => undefined,
            recordGameEvent: async (r: { summary: string }) => { records.push(r); },
        },
    };
    const script = html.slice(html.lastIndexOf("<script>") + 8, html.lastIndexOf("</script>"));
    assert.ok(script.includes(startLine), "找不到開場那行");
    const at = script.lastIndexOf(startLine);
    const code = `${script.slice(0, at)}window.__t={${expose}};${script.slice(at + startLine.length)}`;
    new Function("window", "document", "requestAnimationFrame", "setTimeout", code)(win, dom(), () => 0, (f: () => void) => { queueMicrotask(f); return 0; });
    return { t: (win as unknown as { __t: Record<string, any> }).__t, calls, packs, records };
}
const textOf = (c: Call) => c.messages.map(m => `【${m.role}】\n${m.content}`).join("\n\n");

function truth(log: unknown[] = [], replies = {}) {
    const g = boot(TRUTH_OR_DARE_GAME_HTML, "init();", "S,runPrompt,charSpeak,charReact,buildSummary,getPkg,parseMatch,runMatch,skipTurn", replies);
    const chars = [{ id: "a", name: "阿澈", subtitle: "雲港守燈人，和{{user}}認識三年" }, { id: "b", name: "林澄", subtitle: "" }];
    Object.assign(g.t.S, { player: { name: "小禾" }, chosen: chars, seats: [{ type: "me", name: "小禾" }, ...chars.map(c => ({ type: "char", id: c.id, name: c.name }))], log, round: log.length + 1 });
    return g;
}
const round = (n: number) => ({ targetName: "林澄", type: "truth", prompt: `第${n}題`, answer: `第${n}個回答`, reactorName: "", reaction: "" });

test("HTML 和程式裡的內建遊戲是同一份", () => {
    assert.equal(DOUDIZHU_GAME_HTML, fs.readFileSync("public/game-builtins/doudizhu.html", "utf8"));
    assert.equal(TRUTH_OR_DARE_GAME_HTML, fs.readFileSync("public/game-builtins/truth-or-dare.html", "utf8"));
});

test("真心話主持人：知道在場的人是誰、不重複最近五題、台灣繁體、不猜性別；只叫一次", async () => {
    const g = truth([1, 2, 3, 4, 5, 6].map(round), { host: "新題目" });
    await g.t.runPrompt(g.t.S.seats[0], "truth");
    assert.equal(g.calls.length, 1);
    const sent = textOf(g.calls[0]);
    assert.match(sent, /在場的人有：小禾、阿澈（雲港守燈人，和小禾認識三年）、林澄。/);
    assert.ok(sent.includes("「第2題」、「第3題」、「第4題」、「第5題」、「第6題」") && !sent.includes("第1題"));
    assert.ok(sent.includes("台灣繁體中文") && sent.includes("直接叫名字"));
    const first = truth([], { host: "新題目" });
    await first.t.runPrompt(first.t.S.seats[0], "dare");
    assert.ok(!textOf(first.calls[0]).includes("已經出過"));
});

test("真心話角色：看得到在場的人和前三輪，動作寫法只有一種說法；起鬨的人看得到題目", async () => {
    const g = truth([1, 2, 3, 4].map(round));
    await g.t.charSpeak(g.t.S.seats[1], "truth", "最近最想念什麼？");
    await g.t.charSpeak(g.t.S.seats[1], "dare", "學一個動作");
    await g.t.charReact(g.t.S.seats[2], g.t.S.seats[1], "truth", "最近最想念什麼？", "海邊的燈。");
    assert.equal(g.calls.length, 3);
    for (const c of g.calls) {
        const sent = textOf(c);
        assert.ok(sent.includes("在場的人：小禾、阿澈、林澄。"));
        assert.ok(sent.includes("第2題") && sent.includes("第4個回答") && !sent.includes("第1題"));
        assert.doesNotMatch(sent, /旁白|undefined|\$\{/);
    }
    assert.ok(textOf(g.calls[0]).includes("動作最多一小段，寫在（）裡，其他都是你說的話"));
    assert.ok(textOf(g.calls[2]).includes("真心話的題目是：「最近最想念什麼？」。阿澈的回答是：「海邊的燈。」。"));
    assert.deepEqual(g.packs[0], ["a", { recent: true }]);
    const empty = truth();
    await empty.t.charSpeak(empty.t.S.seats[1], "truth", "題");
    assert.ok(!textOf(empty.calls[0]).includes("前面幾輪"));
});

test("默契題：題目和蓋著的答案一次生好；少一行就不算，不拿內建題目頂替；跳過不叫模型", async () => {
    const full = "題目：下雨的週末，阿澈會選哪一個？\n選項一：看電影\n選項二：出去走走\n答案：2";
    const g = truth([1].map(round), { char: full });
    await g.t.runMatch(g.t.S.seats[0], g.t.S.seats[1]);
    assert.equal(g.calls.length, 1);
    const sent = textOf(g.calls[0]);
    assert.equal(g.calls[0].characterId, "a");
    assert.ok(sent.includes("這題問的是你自己會選哪一個，由小禾來猜") && sent.includes("禁止在題目或選項裡透露答案") && sent.includes("「第1題」"));
    assert.deepEqual(g.t.S.pending.match, { partnerId: "a", partnerName: "阿澈", iGuess: true, options: ["看電影", "出去走走"], his: 1, mine: null, open: false });
    g.t.skipTurn();
    assert.equal(g.calls.length, 1);
    assert.equal(g.t.S.pending, null); assert.equal(g.t.S.log.length, 1);
    await g.t.runMatch(g.t.S.seats[1], g.t.S.seats[1]);
    assert.ok(textOf(g.calls[1]).includes("這題問的是小禾會選哪一個，由你來猜"));
    for (const bad of ["題目：只有一半", full.replace("答案：2", ""), full.replace("出去走走", "看電影"), "好。"]) {
        const h = truth([], { char: bad });
        await h.t.runMatch(h.t.S.seats[0], h.t.S.seats[1]);
        assert.equal(h.t.S.pending, null, bad); assert.equal(h.calls.length, 1);
    }
    assert.deepEqual(g.t.parseMatch("<think>答案：1</think>**題目**：早上會喝什麼？\n選項1：茶\n選項2：咖啡\n答案：咖啡"), { question: "早上會喝什麼？", options: ["茶", "咖啡"], his: 1 });
});

test("默契題記憶：寫清楚誰選、誰猜、有沒有中", () => {
    const match = { partnerId: "a", partnerName: "阿澈", iGuess: false, options: ["泡麵", "忍到早上"], his: 1, mine: 0, open: true };
    const g = truth([{ targetName: "阿澈", isPlayer: false, type: "match", prompt: "半夜餓了，你會選哪一個？", answer: "", reactorName: "", reaction: "", match }]);
    assert.equal(g.t.buildSummary(), "今晚小禾、阿澈、林澄一起玩了真心話大冒險，一共 1 個回合。玩默契題「半夜餓了，小禾會選哪一個？」，小禾選「泡麵」，阿澈猜「忍到早上」，沒猜中。");
});

test("真心話記憶：題目和回答都在，不寫沒發生的事，不切斷句子", () => {
    const g = truth([{ ...round(1), targetName: "小禾", isPlayer: true }, round(2)]);
    assert.equal(g.t.buildSummary(), "今晚小禾、阿澈、林澄一起玩了真心話大冒險，一共 2 個回合。小禾被問到「第1題」時說「第1個回答」；林澄被問到「第2題」時說「第2個回答」。");
    const long = truth([1, 2, 3].map(n => ({ ...round(n), prompt: "很長的題目".repeat(9), answer: "很長的回答".repeat(9) })));
    const s = long.t.buildSummary() as string;
    assert.ok(s.length <= 220 && s.endsWith("」。"));
});

function ddz(replies = {}) {
    const g = boot(DOUDIZHU_GAME_HTML, "init();", "G,aiTurn,endGame", replies);
    const card = (id: number, rank: number) => ({ id, rank, suit: "♠" });
    Object.assign(g.t.G, {
        players: [
            { idx: 0, name: "小禾", isHuman: true, role: "農民", hand: [card(1, 5), card(2, 6)] },
            { idx: 1, name: "阿澈", charId: "a", pkg: { messages: [{ role: "system", content: "【角色包】" }] }, role: "農民", hand: [card(3, 7), card(4, 9)] },
            { idx: 2, name: "K哥", charId: null, npcPersona: "沉默冷酷型", role: "地主", hand: [card(5, 8), card(6, 10)] },
        ], landlord: 2, turn: 1, lastPlayer: 0, lastMove: { type: "single", value: 4, len: 1, cards: [card(9, 4)] }, baseScore: 2, multiplier: 2, over: false,
    });
    return g;
}

test("鬥地主：先選牌再說話，分得出隊友和對手；系統牌友要台灣繁體", async () => {
    const g = ddz({ char: '{"choice":0,"say":"讓你。"}', host: '{"choice":0,"say":"過。"}' });
    await g.t.aiTurn(g.t.G.players[1]);
    await g.t.aiTurn(g.t.G.players[2]);
    assert.equal(g.calls.length, 2);
    const [mate, npc] = g.calls.map(textOf);
    assert.ok(mate.includes("上一手是你的隊友 小禾 打出的"));
    assert.ok(npc.includes("上一手是你的對手 小禾 打出的") && npc.includes("台灣繁體中文"));
    assert.ok(mate.includes("先選好一個出牌編號，再配合這一手說") && !mate.includes("再選一個出牌編號"));
});

test("鬥地主：會拆三張、對子的選項有標，選了照樣出得去；不會拆的不標", async () => {
    const g = ddz({ host: '{"choice":2,"say":"收下。"}' });
    const card = (id: number, rank: number) => ({ id, rank, suit: "♠" });
    g.t.G.players[2].hand = [card(11, 6), card(12, 7), card(13, 7), card(14, 7), card(15, 9), card(16, 9), card(17, 16), card(18, 17)];
    await g.t.aiTurn(g.t.G.players[2]);
    assert.equal(g.calls.length, 1);
    const lines = textOf(g.calls[0]).split("\n").filter(l => /^\d+\. /.test(l));
    assert.ok(lines.includes("1. 單[6]") && lines.includes("2. 單[7]（會拆三張）") && lines.includes("3. 單[9]（會拆對子）"), lines.join("|"));
    assert.ok(lines.some(l => /王炸\[[^\]]+\]$/.test(l)), "整副王炸不標");
    assert.equal(g.t.G.players[2].hand.filter((c: { rank: number }) => c.rank === 7).length, 2);
});

test("鬥地主收尾：寫明兩人的身份與輸贏；記憶只寫真的發生的事", async () => {
    const g = ddz({ char: "走吧，下一局。" });
    await g.t.endGame(1);
    assert.equal(g.calls.length, 1);
    assert.ok(textOf(g.calls[0]).includes("農民贏了。你是「阿澈」，這局當農民，贏了；小禾當農民，跟你同一邊，也贏了。"));
    assert.equal(g.records[0].summary, "小禾和阿澈(農民)、K哥(地主)玩了一局鬥地主，小禾當農民，最後農民勝，贏的是小禾、阿澈（底分2×倍數2=4分）。打完阿澈說「走吧，下一局。」。");
    const lost = ddz();
    await lost.t.endGame(2);
    assert.equal(lost.calls.length, 0);
    assert.equal(lost.records[0].summary, "小禾和阿澈(農民)、K哥(地主)玩了一局鬥地主，小禾當農民，最後地主勝，贏的是K哥（底分2×倍數2=4分）。");
});

test("角色包：最近對話和現在時間有上限；沒有資料不留空框；自製遊戲的輕量包不多帶", async () => {
    let requests = 0;
    installFakeNetwork([] as never);
    const inner = globalThis.fetch;
    globalThis.fetch = ((...a: Parameters<typeof fetch>) => { requests++; return inner(...a); }) as typeof fetch;
    const { saveCharacters, createCharacter } = await import("../../lib/character-storage");
    const { saveApiConfigs, saveBindingConfig, loadBindingConfig, saveUserIdentities } = await import("../../lib/settings-storage");
    const { saveChatSessions, pushChatMessage, loadChatAppSettings, saveChatAppSettings } = await import("../../lib/chat-storage");
    const { buildGameRolePackage } = await import("../../lib/game-engine");
    saveCharacters([{ ...createCharacter({ name: "阿澈", persona: "守燈人。", avatar: null, tags: [] } as never), id: "a" }]);
    saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m" } as never]);
    const b = loadBindingConfig();
    saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, apiConfigId: "api1" } });
    saveUserIdentities([{ id: "u1", name: "小禾" } as never]);
    const pack = async (recent: boolean) => (await buildGameRolePackage({ characterId: "a", mode: "light", recent })).messages.map(m => String(m.content)).join("\n");

    const none = await pack(true);
    assert.ok(!none.includes("shortTermMemory"));
    assert.match(none, /現在：\d+年\d+月\d+日/);
    assert.ok(none.includes("小禾的性別：上面的資料有寫就照著，沒寫就叫名字或用「你」，不要猜。"));

    saveChatSessions([{ id: "s1", contactId: "a", unreadCount: 0, updatedAt: new Date().toISOString() } as never]);
    for (let i = 0; i < 40; i++) pushChatMessage({ sessionId: "s1", role: i % 2 ? "assistant" : "user", content: `第${i}句${"很長的話".repeat(100)}` } as never);
    const some = await pack(true);
    const frame = /<shortTermMemory>([\s\S]*)<\/shortTermMemory>/.exec(some)?.[1] ?? "";
    assert.ok(frame.includes("第39句") && !frame.includes("第20句"));
    assert.ok(frame.length < 1700, `最近對話 ${frame.length} 字`);

    const before = requests;
    const plain = await pack(false);
    const plainRequests = requests - before;
    assert.ok(!plain.includes("第39句") && !plain.includes("現在：") && !plain.includes("shortTermMemory"));
    await pack(true);
    assert.equal(requests - before - plainRequests, plainRequests, "多帶資料不能多打請求");

    saveUserIdentities([{ id: "u1", name: "小禾", gender: "女" } as never]);
    saveChatAppSettings({ ...loadChatAppSettings(), timeAware: false });
    const off = await pack(true);
    assert.ok(!off.includes("現在：") && !off.includes("不要猜"));
    if (process.env.DUMP_GAME) fs.writeFileSync(process.env.DUMP_GAME, some);
});
