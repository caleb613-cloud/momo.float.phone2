// 內建小遊戲：出牌只算一次、提示的牌出得去、換局重讀角色、答過的不能改、讀失敗能再試
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DOUDIZHU_GAME_HTML, TRUTH_OR_DARE_GAME_HTML } from "../../lib/game-builtin-html";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** 夠用的假畫面：同一個 id 或選擇器永遠拿到同一個元素 */
function fakeDom() {
    const found = new Map<string, Any>();
    const element = (): Any => {
        const classes = new Set<string>();
        const inner = new Map<string, Any>();
        const on: Record<string, (e?: unknown) => unknown> = {};
        const el: Any = {
            textContent: "", innerHTML: "", value: "", disabled: false, readOnly: false, clientWidth: 320, style: {}, dataset: {},
            classList: {
                add: (...c: string[]) => c.forEach(x => classes.add(x)), remove: (...c: string[]) => c.forEach(x => classes.delete(x)),
                contains: (c: string) => classes.has(c), toggle: (c: string, v?: boolean) => { if (v ?? !classes.has(c)) classes.add(c); else classes.delete(c); },
            },
            addEventListener: (type: string, fn: () => unknown) => { on[type] = fn; },
            fire: (type: string) => on[type]?.(),
            appendChild: () => undefined, remove: () => undefined, setAttribute: () => undefined, animate: () => undefined,
            querySelector: (s: string) => { if (!inner.has(s)) inner.set(s, element()); return inner.get(s); },
            querySelectorAll: () => [],
        };
        return el;
    };
    const get = (key: string) => { if (!found.has(key)) found.set(key, element()); return found.get(key); };
    return { $: get, document: { getElementById: get, querySelector: get, querySelectorAll: () => [], createElement: element, body: element() } };
}

/** 跑遊戲自己的程式；開場那行換成把要測的東西交出來 */
function boot(html: string, expose: string, host: Record<string, Any> = {}) {
    const calls: Any[] = [], saves: Any[] = [], records: Any[] = [], packs: string[] = [];
    const win: Any = {
        addEventListener() { /* 空 */ },
        AiPhoneGame: {
            listAvailableCharacters: async () => [{ id: "a", name: "甲", subtitle: "舊簡介" }],
            getPlayerProfile: async () => ({ name: "小滿" }),
            getRoleLightPackage: async (id: string) => { packs.push(id); return { messages: [{ role: "system", content: "人設" + packs.length }] }; },
            callLLM: async (o: Any) => { calls.push(o); return { content: "好。" }; },
            callGlobalLLM: async (o: Any) => { calls.push(o); return { content: "題目" }; },
            saveGame: async (s: Any) => { saves.push(structuredClone(s)); },
            recordGameEvent: async (r: Any) => { records.push(r); return { ok: true, recorded: 1 }; },
            loadGame: async () => null, setTitleBar: async () => undefined, closeGame: async () => undefined,
            ...host,
        },
    };
    const script = html.slice(html.lastIndexOf("<script>") + 8, html.lastIndexOf("</script>"));
    const at = script.lastIndexOf("init();");
    const code = `${script.slice(0, at)}window.__t={${expose}};${script.slice(at + 7)}`;
    const dom = fakeDom();
    new Function("window", "document", "requestAnimationFrame", "setTimeout", code)(win, dom.document, () => 0, (f: () => void, ms = 0) => { if (ms < 5000) setImmediate(f); return 1; });
    return { t: win.__t, host: win.AiPhoneGame, $: dom.$, calls, saves, records, packs };
}
const settle = () => new Promise(r => setTimeout(r, 20));

const card = (rank: number, i: number) => ({ id: 100 + i, rank, suit: "♠" });
const hand = (...ranks: number[]) => ranks.map(card);
const DDZ = "G,generateAllMoves,parseSelection,onPlay,onPass,toggleCard,selectedCards,aiTurn,tryResume,serialize,restart,renderSeats,readPlay,toggleChar,setupNewGame,Host";
function ddz(host: Record<string, Any> = {}) {
    const g = boot(DOUDIZHU_GAME_HTML, DDZ, host);
    Object.assign(g.t.G, {
        players: [
            { idx: 0, name: "小滿", isHuman: true, role: "地主", hand: hand(5, 6, 9) },
            { idx: 1, name: "甲", charId: "a", pkg: { messages: [] }, role: "農民", hand: [card(4, 20), card(5, 21)] },
            { idx: 2, name: "乙", charId: null, npcPersona: "話少", role: "農民", hand: [card(7, 30), card(8, 31)] },
        ], landlord: 0, turn: 0, lastPlayer: 0, lastMove: null, baseScore: 1, multiplier: 1, over: false, phase: "playing", bottomCards: [], acted: false,
    });
    return g;
}

test("HTML 和程式裡的內建遊戲是同一份", () => {
    // Windows 取出來的檔案是 CRLF，只比內容
    const page = (name: string) => fs.readFileSync(`public/game-builtins/${name}.html`, "utf8").replace(/\r\n/g, "\n");
    assert.equal(DOUDIZHU_GAME_HTML, page("doudizhu"));
    assert.equal(TRUTH_OR_DARE_GAME_HTML, page("truth-or-dare"));
});

test("鬥地主：列出來的每一手，自己驗牌都認得", () => {
    const { t } = ddz();
    for (const ranks of [[3, 3, 3, 3, 5], [3, 3, 3, 4, 4, 4, 5, 5, 6], [3, 3, 3, 3, 4, 4, 4, 6, 7], [5, 5, 5, 6, 6, 6, 7, 7, 8], [3, 3, 3, 4, 4, 9, 9, 9]]) {
        for (const move of t.generateAllMoves(hand(...ranks))) {
            const parsed = t.parseSelection(move.cards);
            assert.deepEqual([parsed?.type, parsed?.value, parsed?.len], [move.type, move.value, move.len], `${ranks}：${move.cards.map((c: Any) => c.rank)}`);
        }
    }
    // 平常的三帶一、飛機帶單照舊列得出來
    const types = t.generateAllMoves(hand(3, 3, 3, 4, 4, 4, 6, 7)).map((m: Any) => m.type);
    assert.ok(types.includes("triple_one") && types.includes("airplane_single"));
});

test("鬥地主：出牌或不出連按，只算一次", async () => {
    for (const act of ["play", "pass"]) {
        const g = ddz({ saveGame: async (s: unknown) => { g.saves.push(s); await new Promise(() => { /* 一直沒回來 */ }); } });
        if (act === "pass") Object.assign(g.t.G, { lastPlayer: 2, lastMove: { type: "single", len: 1, value: 10, cards: [] } });
        const press = () => { if (act === "pass") g.t.onPass(); else { g.t.toggleCard(g.t.G.players[0].hand.at(-1).id, g.$("card")); g.t.onPlay(); } };
        press(); press();
        await settle();
        assert.equal(g.saves.length, 1, act);
        assert.equal(g.t.G.players[0].hand.length, act === "play" ? 2 : 3);
    }
});

test("鬥地主：讀不到角色資料不改用系統牌友；讀得到就照常請角色出牌", async () => {
    const broken = ddz({ getRoleLightPackage: async () => { throw new Error("斷線"); } });
    broken.t.G.players[1].pkg = null; broken.t.G.turn = 1;
    await broken.t.aiTurn(broken.t.G.players[1]);
    assert.equal(broken.calls.length, 0);
    assert.match(broken.$("toast").textContent, /讀不到甲的角色資料/);
    assert.equal(broken.t.G.players[1].hand.length, 1);

    const back = ddz();
    back.t.G.players[1].pkg = null; back.t.G.turn = 1;
    await back.t.aiTurn(back.t.G.players[1]);
    assert.equal(back.calls[0].characterId, "a");
});

test("鬥地主：選的編號不能出時，原本那句話不貼上去；能出就照說", async () => {
    for (const [choice, shown] of [[8, false], [1, true]] as const) {
        const g = ddz({ callLLM: async () => ({ content: JSON.stringify({ choice, say: "我出大王" }) }) });
        g.t.G.turn = 1;
        await g.t.aiTurn(g.t.G.players[1]);
        assert.equal(g.$("bub-1").innerHTML.includes("大王"), shown, String(choice));
    }
});

test("鬥地主：同一局重讀只記一次的編號、續玩後再一局還是同一批人", async () => {
    const g = ddz();
    g.t.G.eventId = "ddz_x";
    g.t.G.players[1].hand = [];
    const save = g.t.serialize();
    await g.t.tryResume(structuredClone(save));
    await g.t.tryResume(structuredClone(save));
    // 沒有局號的舊存檔照樣能讀，而且兩次算出同一個
    const old = structuredClone(save); delete old.eventId;
    await g.t.tryResume(structuredClone(old));
    await g.t.tryResume(structuredClone(old));
    const ids = g.records.map(r => r.eventId);
    assert.deepEqual([ids[0], ids[1]], ["ddz_x", "ddz_x"]);
    assert.ok(ids[2] && ids[2] === ids[3]);
    assert.deepEqual(g.t.G.selectedChars.map((c: Any) => c.id), ["a"]);
});

test("鬥地主：存不進去會說；存得進去不出聲", async () => {
    const bad = ddz({ saveGame: async () => { throw new Error("滿了"); } });
    await bad.t.Host.save({});
    assert.match(bad.$("toast").textContent, /儲存失敗/);
    const good = ddz();
    await good.t.Host.save({});
    assert.equal(good.$("toast").textContent, "");
});

test("鬥地主：表情符號不切半、上一局身份清掉、牌友不撞名、選人頁看得到提示", async () => {
    const g = ddz();
    assert.ok(g.t.readPlay(JSON.stringify({ choice: 1, say: "文".repeat(39) + "🦊" })).say.endsWith("🦊"));
    g.t.G.players[1].name = "🦊"; g.t.renderSeats();
    assert.equal(g.$("av-1").innerHTML, "🦊");
    assert.equal(g.$("rb-1").textContent, "農民");
    g.t.G.players.forEach((p: Any) => { p.role = null; }); g.t.renderSeats();
    assert.equal(g.$("rb-1").textContent, "");
    assert.ok(DOUDIZHU_GAME_HTML.indexOf('id="toast"') > DOUDIZHU_GAME_HTML.lastIndexOf("</section>"));

    const n = ddz({ getPlayerProfile: async () => ({ name: "小雨" }) });
    n.t.G.selectedChars = [{ id: "b", name: "老張" }];
    const random = Math.random; Math.random = () => 0.99;
    try { void n.t.setupNewGame(); await settle(); } finally { Math.random = random; }
    assert.equal(new Set(n.t.G.players.map((p: Any) => p.name)).size, 3);
});

const TOD = "S,init,getPkg,parseMatch,matchQuestion,buildSummary,runPrompt,renderPlayerAnswer,showPrompt,resumeGame,resetForReplay,writeMemory,plainLine,charReact,spin,renderIdle";
function tod(host: Record<string, Any> = {}) {
    const g = boot(TRUTH_OR_DARE_GAME_HTML, TOD, host);
    const chars = [{ id: "a", name: "甲", subtitle: "舊簡介" }];
    Object.assign(g.t.S, { player: { name: "小滿" }, all: chars, chosen: structuredClone(chars), seats: [{ type: "me", id: "__me__", name: "小滿", angle: 180 }, { type: "char", id: "a", name: "甲", angle: 0 }] });
    return g;
}

test("真心話：再玩一局重新讀角色包和簡介，不多叫模型", async () => {
    let subtitle = "舊簡介";
    const g = tod({ listAvailableCharacters: async () => [{ id: "a", name: "甲", subtitle }] });
    await g.t.getPkg("a"); await g.t.getPkg("a");
    assert.equal(g.packs.length, 1); // 同一局只讀一次
    subtitle = "新簡介";
    g.t.resetForReplay();
    assert.equal(g.calls.length, 0);
    await g.t.runPrompt(g.t.S.seats[0], "truth");
    assert.ok(JSON.stringify(g.calls[0]).includes("新簡介"));
    assert.equal((await g.t.getPkg("a")).messages[0].content, "人設2");
});

test("真心話：角色包讀失敗不記住，下次再讀", async () => {
    let down = true;
    const g = tod({ getRoleLightPackage: async () => { if (down) throw new Error("斷線"); return { messages: ["回來了"] }; } });
    assert.deepEqual(await g.t.getPkg("a"), { messages: [] });
    down = false;
    assert.deepEqual(await g.t.getPkg("a"), { messages: ["回來了"] });
});

test("真心話：打到一半的字接得回來，送出後鎖住、續玩不能換題", async () => {
    const g = tod();
    await g.t.runPrompt(g.t.S.seats[0], "truth");
    g.$("ans").value = " 原稿\n🍐 "; g.$("ans").fire("input");
    const draft = g.saves.at(-1);
    g.$("ans").value = "";
    g.t.resumeGame(structuredClone(draft));
    assert.equal(g.$("ans").value, " 原稿\n🍐 ");

    assert.equal(g.$("ans").readOnly, false);
    let quiet = true;
    g.$(".card-top .quiet").remove = () => { quiet = false; };
    await g.$("submitAns").fire("click");
    assert.equal(g.$("ans").readOnly, true);
    quiet = true;
    g.t.resumeGame(structuredClone(g.saves.at(-1)));
    assert.equal(quiet, false);
});

test("真心話：續玩保留上次轉到誰；人不在名單上就不接著玩", async () => {
    const g = tod();
    g.t.S.lastTargetIdx = 1;
    await g.t.runPrompt(g.t.S.seats[0], "truth");
    const save = g.saves.at(-1);
    g.t.S.lastTargetIdx = -1;
    g.t.resumeGame(structuredClone(save));
    assert.equal(g.t.S.lastTargetIdx, 1);
    // 舊存檔沒有這一欄照樣讀得到
    const old = structuredClone(save); delete old.lastTargetIdx;
    g.t.resumeGame(old);
    assert.equal(g.t.S.lastTargetIdx, -1);
    g.t.S.all = []; g.t.S.round = 99;
    g.t.resumeGame(structuredClone(save));
    assert.equal(g.t.S.round, 99);
    assert.match(g.$("pickHint").textContent, /不在名單/);
});

test("真心話：默契答案整句優先，亂寫的編號不算", () => {
    const { t } = tod();
    const his = (ans: string, a = "白水", b = "一杯茶") => t.parseMatch(`題目：喝什麼\n選項一：${a}\n選項二：${b}\n答案：${ans}`)?.his ?? null;
    assert.equal(his("一杯茶"), 1);
    assert.equal(his("一杯茶。"), 1);
    assert.equal(his("10點", "早上", "10點"), 1);
    assert.equal(his("２"), 1);
    for (const bad of ["10", "1.5", "2,000"]) assert.equal(his(bad), null, bad);
    for (const [ans, want] of [["1", 0], ["2", 1], ["選項一", 0], ["2. 一杯茶喔", 1], ["白水", 0]] as const) assert.equal(his(ans), want, ans);
    assert.equal(t.matchQuestion({ match: { iGuess: false }, prompt: "你想要迷你版嗎" }), "小滿想要迷你版嗎");
});

test("真心話：摘要留住更正，同分先記新的，照先後寫", () => {
    const g = tod();
    const e = (prompt: string, answer: string) => ({ isPlayer: true, targetName: "小滿", type: "truth", prompt, answer, reactorName: "", reaction: "" });
    g.t.S.log = [e("第1題", "我只是在開玩笑。不是，我是認真的。")];
    assert.ok(g.t.buildSummary().includes("不是，我是認真的"));
    g.t.S.log = [1, 2, 3, 4].map(n => e(`第${n}題`, `答${n}`));
    const s = g.t.buildSummary();
    assert.ok(!s.includes("第1題"));
    assert.ok(s.indexOf("第2題") < s.indexOf("第4題"));
});

test("真心話：試玩不說寫進記憶；真的寫進去照舊", async () => {
    for (const [preview, want] of [[true, /試玩/], [false, /已把今晚寫進/]] as const) {
        const g = tod({ recordGameEvent: async () => ({ ok: true, recorded: preview ? 0 : 1, preview }) });
        g.t.S.log = [{ targetName: "小滿", type: "truth", prompt: "題", answer: "答" }];
        await g.t.writeMemory();
        assert.match(g.$("memoNote").textContent, want);
    }
});

test("角色的思考欄位不當成他說的話，其他包法照舊", () => {
    for (const line of [tod().t.plainLine]) {
        assert.equal(line('{"reasoning":"留在心裡"}'), "");
        assert.equal(line('{"reasoning":"留在心裡","回答":"好啊"}'), "好啊");
        assert.equal(line('{"mood":"壞","say":"再來一局'), "再來一局");
    }
    assert.equal(ddz().t.readPlay('{"choice":1,"say":"{\\"thinking\\":\\"算牌\\"}"}').say, "");
});

test("真心話接話：大冒險要照實際回答判斷有沒有做到；真心話不加這句", async () => {
    const g = tod();
    const reactor = { id: "a", name: "甲" };
    await g.t.charReact(reactor, { name: "小滿" }, "dare", "任務", "我沒做");
    await g.t.charReact(reactor, { name: "小滿" }, "truth", "問題", "回答");
    assert.ok(JSON.stringify(g.calls[0]).includes("有沒有做到，一律依小滿實際的回答判斷"));
    assert.ok(!JSON.stringify(g.calls[0]).includes("完成了"), "沒做也不能先說他完成了");
    assert.ok(!JSON.stringify(g.calls[1]).includes("有沒有做到"));
});

test("真心話：轉瓶子時結束鍵先停用", () => {
    const g = tod();
    g.t.S.log = [{ targetName: "小滿", type: "truth", prompt: "題", answer: "答" }];
    g.t.renderIdle();
    assert.equal(g.$("endBtn").disabled, false);
    void g.t.spin();
    assert.equal(g.$("endBtn").disabled, true);
});
