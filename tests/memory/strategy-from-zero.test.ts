// 攻略本從零開始追：送出的內容不帶私聊、記憶、她的資料；選項各種寫法、漏寫、被截斷；舊局照舊（假 API）
import { newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import {
    STRATEGY_KEY, answerStrategyScene, courtshipStage, finishStrategyGame, loadStrategyGames, maxGainOf, parseSceneOutput, pickMeet,
    rerollStrategyScene, retryStrategyOptions, sceneCutMidway, sceneUnfinished, startStrategyGame, strategyTranscript, usedMoves,
    type StrategyGame, type StrategyRound,
} from "../../lib/strategy-book";
import { pushChatMessage } from "../../lib/chat-storage";
import { kvSet } from "../../lib/kv-db";
import { loadUserIdentities, saveUserIdentities } from "../../lib/settings-storage";

const SCENE = "阿澈把掉在地上的登山扣撿起來，放在兩人中間的長椅上，沒有往前遞。「妳的？」他問。";
const OPTS = "【選項】\nA. 小晴接過來。「謝謝。」\nB. 小晴看了一眼。「不是我的。」\nC. 小晴退開半步。「放著就好。」";
const scene = (delta = 5, move = "撿起東西等她開口", text = SCENE) => `【心動】${delta < 0 ? delta : `+${delta}`}\n【招】${move}\n【劇情】\n${text}\n${OPTS}`;

/** 連系統段和使用者段一起記下來 */
type Sent = { system: string; user: string; max: number };
const sent: Sent[] = [];
const inner = globalThis.fetch;
globalThis.fetch = (async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    if (Array.isArray(body.messages)) sent.push({ system: body.messages[0].content, user: body.messages[1]?.content ?? "", max: body.max_tokens });
    return (inner as unknown as (u: string, i: unknown) => Promise<Response>)(url, init);
}) as never;
const model = (fn: Parameters<typeof setModel>[0]) => { sent.length = 0; setModel(fn); };
const last = () => { const m = sent[sent.length - 1]; return `${m.system}\n\n${m.user}`; };

const PRIVATE = ["私聊暗號貓頭鷹", "核心記憶暗號鯨魚", "相關記憶暗號燈塔", "資料暗號豆漿"];
async function setup() {
    const { id, sid } = newChar({ persona: "阿澈，二十九歲，登山嚮導。話少，先做再說。他是{{user}}的青梅竹馬，從小叫她小不點。", personality: "沉穩、有分寸" });
    saveUserIdentities([{ ...(loadUserIdentities()[0] ?? {}), id: "u1", name: "小晴", gender: "女", bio: PRIVATE[3], isDefault: true } as never]);
    pushChatMessage({ sessionId: sid, role: "user", content: PRIVATE[0] } as never);
    await put(id, `core-${id}`, PRIVATE[1], { type: "core", importance: 1 } as never);
    await put(id, `long-${id}`, `${PRIVATE[2]} 攻略 約會 心動 登山扣`, { importance: 0.9 });
    return id;
}
const dumpDir = process.env.STRATEGY_DUMP;
const dump = (name: string) => {
    if (!dumpDir) return;
    mkdirSync(dumpDir, { recursive: true });
    const m = sent[sent.length - 1];
    writeFileSync(`${dumpDir}/${name}.txt`, `=== system ===\n${m.system}\n\n=== user ===\n${m.user}\n`);
};

test("從零開始：開場、中段、最後一回、結局都不帶私聊、記憶、她的資料，每一步只送一次", async () => {
    const id = await setup();
    for (const mode of ["novel", "world"] as const) {
        model(() => scene());
        let game = await startStrategyGame({ characterId: id, mode, world: "古風", totalRounds: 5 });
        const check = () => { const all = last(); for (const p of PRIVATE) assert.ok(!all.includes(p), p); assert.ok(!/現實世界|私聊】|記憶】/.test(all)); return all; };
        const label = mode === "novel" ? "小說" : "遊戲世界";
        let all = check(); dump(`${label}-1-第1回`);
        assert.equal(sent.length, 1);
        assert.equal(game.affection, 0);
        assert.equal(game.rounds[0].affectionAfter, 0);
        assert.match(all, /第一次遇見，兩個人都在現場、面對面。禁止寫成打電話、傳訊息、視訊、投影/);
        assert.match(all, /話少，先做再說/);
        assert.match(all, /沉穩、有分寸/);
        assert.match(all, /舊稱呼、約定、共同回憶，這一局全部不存在/);
        assert.match(all, /禁止阿澈叫出來/);
        assert.match(all, /選項的對白禁止叫他的名字/);
        assert.match(all, /階段：認識/);
        assert.match(all, /第三人稱敘事/);
        assert.match(all, /不替小晴說話/);
        assert.ok(game.meet && all.includes(game.meet.split("・")[0]));
        for (let i = 2; i <= 5; i++) {
            model(() => scene(5, `第${i}招`, `${SCENE}第${i}段的結尾停在這裡。`));
            game = await answerStrategyScene(game, `小晴的第${i - 1}次回應`);
            all = check();
            assert.equal(sent.length, 1);
            assert.equal(game.affection, (i - 1) * 5);
            assert.match(all, new RegExp(`第 ${i}/5 段，階段：${["", "", "試探", "靠近", "心動", "心動"][i]}`));
            assert.match(all, /用過的招，禁止重複】\n- 撿起東西等她開口/);
            assert.equal(/這是最後一段/.test(all), i === 5);
            if (i === 3) dump(`${label}-2-中段第3回`);
            if (i === 5) dump(`${label}-3-最後一回`);
        }
        // 整局的前情都在，每段到結尾完整
        for (let i = 2; i <= 4; i++) assert.ok(all.includes(`第${i}段的結尾停在這裡。`));
        model(() => `【心動】-3\n【結局】山腳下\n【正文】${SCENE}${SCENE}\n【評語】路上小心。`);
        game = await answerStrategyScene(game, "小晴搖搖頭。「先這樣吧。」");
        all = check(); dump(`${label}-4-結局`);
        assert.equal(sent.length, 1);
        assert.equal(game.status, "ended");
        assert.equal(game.affection, 17);
        assert.match(all, /19 以下：沒追到/);
        assert.match(all, /結局只看最後的心動值/);
    }
});

test("心動最低 0：扣到底不會變負的，重寫這段也算得回原本的值", async () => {
    const id = await setup();
    model(() => scene());
    let game = await startStrategyGame({ characterId: id, mode: "novel", totalRounds: 8 });
    model(() => scene(-10));
    game = await answerStrategyScene(game, "小晴轉身走開");
    assert.equal(game.affection, 0);
    model(() => scene(4));
    game = await rerollStrategyScene(game);
    assert.equal(game.affection, 4);
    assert.equal(game.rounds.length, 2);
    assert.equal(maxGainOf({ fromZero: true, totalRounds: 5 }) * 5 >= 100, true);
    assert.equal(maxGainOf({ totalRounds: 5 }), 15);
});

test("階段照總回合數分配；相遇每局不同、避開最近用過的；沒標招就從前文整理", () => {
    const names = (n: number) => Array.from({ length: n }, (_, i) => courtshipStage(i + 1, n)).join("");
    assert.equal(names(5), "01233");
    assert.equal(names(8), "00112233");
    assert.equal(names(12), "000111222333");
    const meets: string[] = [];
    for (let i = 0; i < 6; i++) meets.unshift(pickMeet("novel", meets, () => 0));
    assert.equal(new Set(meets.map(m => m.split("・")[0])).size, 6);
    assert.equal(new Set(meets.map(m => m.split("・")[2])).size, 6);
    assert.deepEqual(usedMoves([{ scene: "風很大。阿澈把外套掛在椅背上。她沒說話。", affectionAfter: 0 }], "阿澈"), ["阿澈把外套掛在椅背上。"]);
});

test("選項的各種寫法都認得", () => {
    const want = ["靠過去一點。「好。」", "把傘推回去。「不用。」", "假裝沒看見。"];
    const [a, b, c] = want;
    const forms: Record<string, string> = {
        標準: `【選項】\nA. ${a}\nB. ${b}\nC. ${c}`,
        全形: `【選項】\nＡ．${a}\nＢ．${b}\nＣ．${c}`,
        數字: `【選項】\n1. ${a}\n2. ${b}\n3. ${c}`,
        圈號: `【選項】\n①${a}\n②${b}\n③${c}`,
        國字: `【選項】\n一、${a}\n二、${b}\n三、${c}`,
        括號: `【選項】\n（A）${a}\n（B）${b}\n（C）${c}`,
        粗體: `**【選項】**\n**A.** ${a}\n**B.** ${b}\n**C.** ${c}`,
        粗體全包: `【選項】\n**A. ${a}**\n**B. ${b}**\n**C. ${c}**`,
        各自標籤: `【選項A】${a}\n【選項B】${b}\n【選項C】${c}`,
        只有字母標籤: `【選項】\n【A】${a}\n【B】${b}\n【C】${c}`,
        簡體: `【选项】\nA. ${a}\nB. ${b}\nC. ${c}`,
        選擇: `【選擇】\nA. ${a}\nB. ${b}\nC. ${c}`,
        半形括號: `[選項]\nA) ${a}\nB) ${b}\nC) ${c}`,
        標題: `### 選項\nA. ${a}\nB. ${b}\nC. ${c}`,
        冒號: `選項：\n- A：${a}\n- B：${b}\n- C：${c}`,
        同一行: `【選項】A. ${a} B. ${b} C. ${c}`,
        同一行沒空格: `【選項】A.${a}B.${b}C.${c}`,
        沒標籤: `A. ${a}\nB. ${b}\nC. ${c}`,
        項目符號: `【選項】\n- ${a}\n- ${b}\n- ${c}`,
        空行分開: `【選項】\n\nA. ${a}\n\nB. ${b}\n\nC. ${c}\n\n（請選擇）`,
        話換一行: `【選項】\nA. 靠過去一點。\n「好。」\nB. 把傘推回去。\n「不用。」\nC. ${c}`,
        沒有標點: `【選項】\nA ${a}\nB ${b}\nC ${c}`,
    };
    for (const [name, text] of Object.entries(forms)) {
        for (const head of ["【劇情】\n", "**【剧情】**\n", "## 劇情\n"]) {
            const out = parseSceneOutput(`${head}${SCENE}\n${text}`);
            assert.deepEqual(out?.options, want, name);
            assert.equal(out?.scene, SCENE, name);
        }
    }
    assert.equal(parseSceneOutput(`【心动】+7\n【招】等她\n${SCENE}\n${OPTS}`)?.delta, 7);
    assert.equal(parseSceneOutput(`【心動：-4】\n【劇情】${SCENE}${OPTS}`)?.delta, -4);
    // 劇情自己的【】和條列不會被當成標籤或選項
    const world = `${SCENE}\n【系統提示】第一關開始。\n${SCENE}`;
    assert.equal(parseSceneOutput(`【劇情】\n${world}\n${OPTS}`)?.scene, world);
    assert.deepEqual(parseSceneOutput(`【劇情】\n${SCENE}\n【選`), { delta: undefined, scene: SCENE, options: [] });
});

test("選項漏寫、被截斷：正文留著、看得出沒寫完、不自動再送；按重試只補選項", async () => {
    const id = await setup();
    model(() => ({ truncated: `【招】撿東西\n【劇情】\n${SCENE}` }));
    let game = await startStrategyGame({ characterId: id, mode: "novel", totalRounds: 5 });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].max, 8192);
    assert.equal(game.rounds[0].cut, "length");
    assert.ok(sceneUnfinished(game.rounds[0]) && !sceneCutMidway(game.rounds[0]));
    // 又沒寫出來：說一聲，什麼都不動
    for (const bad of ["好的，我知道了。", { status: 500 }] as const) {
        model(() => bad);
        await assert.rejects(retryStrategyOptions(game), (e: Error) => /再試|等/.test(e.message));
        assert.equal(sent.length, 1);
        assert.equal(loadStrategyGames()[0].rounds[0].scene, SCENE);
    }
    model(() => OPTS);
    game = await retryStrategyOptions(game);
    assert.equal(sent.length, 1);
    assert.match(sent[0].user, /只差選項/);
    for (const p of PRIVATE) assert.ok(!last().includes(p));
    assert.equal(game.rounds[0].scene, SCENE);
    assert.equal(game.rounds[0].options?.length, 3);
    assert.equal(game.rounds[0].cut, undefined);
    assert.equal(game.rounds[0].move, "撿東西");
    assert.equal(sceneUnfinished(game.rounds[0]), false);
    await assert.rejects(retryStrategyOptions(game));

    // 正常結束但就是沒寫選項
    model(() => `【心動】+5\n【劇情】\n${SCENE}`);
    game = await answerStrategyScene(game, "小晴點頭");
    assert.ok(sceneUnfinished(game.rounds[1]) && game.rounds[1].cut === undefined);
    // 第三個選項停在半句：半句不留
    model(() => ({ truncated: `【劇情】\n${SCENE}\n【選項】\nA. 小晴點頭。\nB. 小晴搖頭。\nC. 小晴把` }));
    game = await rerollStrategyScene(game);
    assert.deepEqual(game.rounds[1].options, ["小晴點頭。", "小晴搖頭。"]);
    // 正文停在半句：接著寫完再補選項，心動不重算
    model(() => ({ truncated: `【心動】+6\n【劇情】\n${SCENE}他伸手把` }));
    game = await rerollStrategyScene(game);
    assert.ok(sceneCutMidway(game.rounds[1]));
    model(() => `【劇情】門推開。\n${OPTS}`);
    game = await retryStrategyOptions(game);
    assert.equal(game.rounds[1].scene, `${SCENE}他伸手把門推開。`);
    assert.equal(game.rounds[1].options?.length, 3);
    assert.equal(game.affection, 6);
});

test("改版前的舊局：心動值不動、照原本的背景續玩；沒有選項的那段可以補", async () => {
    const id = await setup();
    const old: StrategyGame = {
        id: "old", characterId: id, mode: "novel", totalRounds: 5, affection: 30, status: "playing", createdAt: "2026-01-01", updatedAt: "2026-01-01",
        rounds: [{ scene: SCENE, options: [], affectionAfter: 30 }],
    };
    kvSet(STRATEGY_KEY, JSON.stringify([old]));
    assert.ok(sceneUnfinished(loadStrategyGames()[0].rounds[0]));
    model(() => OPTS);
    let game = await retryStrategyOptions(loadStrategyGames()[0]);
    assert.equal(game.affection, 30);
    assert.equal(game.rounds[0].options?.length, 3);
    model(() => `【心動】+20\n【劇情】\n${SCENE}\n${OPTS}`);
    game = await answerStrategyScene(game, "小晴點頭");
    assert.equal(game.affection, 45);
    assert.equal(game.fromZero, undefined);
    // 舊局照舊帶；也證明上面「沒帶」不是因為假資料本來就讀不到
    for (const p of PRIVATE) assert.ok(last().includes(p), p);
    assert.ok(!/素不相識|這一段的進度|【招】/.test(last()));
    model(() => `【心動】+5\n【結局】燈亮了\n【正文】${SCENE}${SCENE}\n【評語】好。`);
    game = await finishStrategyGame({ ...game, rounds: [...game.rounds.slice(0, -1), { ...game.rounds[1], choice: "好" }] });
    assert.equal(game.affection, 50);
    assert.match(last(), /心動值高就圓滿一點/);
});

test("前情整局都帶；真的太長才從最舊的縮，縮過的結尾也完整", () => {
    const rounds: StrategyRound[] = Array.from({ length: 12 }, (_, i) => ({ scene: `開頭${i}。${"他往前走了一步。".repeat(90)}結尾${i}。`, choice: `回應${i}`, affectionAfter: 0 }));
    const full = strategyTranscript("小晴", rounds);
    for (let i = 0; i < 12; i++) assert.ok(full.includes(`開頭${i}。`) && full.includes(`結尾${i}。`) && full.includes(`回應${i}`));
    assert.ok(!full.includes("前面略"));
    const short = strategyTranscript("小晴", rounds, 7000);
    assert.ok(short.length <= 7000);
    assert.ok(!short.includes("開頭0。") && short.includes("開頭11。"));
    for (let i = 0; i < 12; i++) assert.ok(short.includes(`結尾${i}。`) && short.includes(`回應${i}`));
    assert.match(short, /第 1 段：（前面略）他往前走了一步。/);
});
