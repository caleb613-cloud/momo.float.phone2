// 攻略本從零開始追：送出的內容不帶私聊、記憶、她的資料；選項各種寫法、漏寫、被截斷；舊局照舊（假 API）
import { newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { storyRules,
    STRATEGY_KEY, answerStrategyQuiz, answerStrategyScene, courtshipStage, draftStrategyQuiz, finishStrategyGame, loadStrategyGames, maxGainOf, parseSceneOutput, pickMeet,
    rerollStrategyScene, retryStrategyOptions, sceneCutMidway, sceneUnfinished, startStrategyGame, strategyTranscript, usedMoves,
    type StrategyGame, type StrategyRound,
} from "../../lib/strategy-book";
import { pushChatMessage } from "../../lib/chat-storage";
import { kvSet } from "../../lib/kv-db";
import { loadBindingConfig, loadUserIdentities, loadWorldBooks, saveBindingConfig, saveUserIdentities, saveWorldBooks } from "../../lib/settings-storage";
import { loadRealWorldSettings, saveRealWorldSettings } from "../../lib/real-world/types";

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
        assert.match(all, /第一次遇見，兩個人都在現場、面對面。禁止寫成投影/);
        assert.match(all, /話少，先做再說/);
        assert.match(all, /沉穩、有分寸/);
        assert.match(all, /舊稱呼、約定、共同回憶，這一局全部不存在/);
        assert.match(all, /禁止阿澈叫出來/);
        assert.match(all, /選項的對白禁止叫他的名字/);
        assert.match(all, /階段：認識/);
        assert.match(all, /第三人稱敘事/);
        assert.match(all, /禁止代寫使用者的想法、決定和沒說過的話[\s\S]*小晴的言行只照小晴實際選的、寫的，不編沒發生過的事/);
        assert.ok(game.meet && all.includes(game.meet.split("・")[0]));
        for (let i = 2; i <= 5; i++) {
            model(() => scene(5, `第${i}招`, `${SCENE}第${i}段的結尾停在這裡。`));
            game = await answerStrategyScene(game, `小晴的第${i - 1}次回應`);
            all = check();
            assert.equal(sent.length, 1);
            assert.equal(game.affection, (i - 1) * 5);
            assert.match(all, new RegExp(`第 ${i}/5 段，階段：${["", "", "試探", "試探", "靠近", "心動"][i]}`));
            assert.match(all, /他做過的事，禁止重複】\n- 撿起東西等她開口/);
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
    assert.deepEqual([1, 2, 3, 5, 8, 12].map(names), ["0", "03", "013", "01123", "01112233", "011112222333"]);
    const meets: string[] = [];
    for (let i = 0; i < 6; i++) meets.unshift(pickMeet("novel", meets, () => 0));
    assert.equal(new Set(meets.map(m => m.split("・")[0])).size, 6);
    assert.equal(new Set(meets.map(m => m.split("・")[2])).size, 6);
    assert.deepEqual(usedMoves([{ scene: "風很大。阿澈把外套掛在椅背上。她沒說話。", affectionAfter: 0 }], "阿澈"), ["阿澈把外套掛在椅背上。"]);
});

test("節奏和走向：每段要往前走，不點明出招；結局兩個人都在場", async () => {
    const people = { character: { name: "阿澈" } as never, userName: "小晴", userGender: "女" };
    const zero = storyRules(people, { mode: "novel", fromZero: true, totalRounds: 8 });
    for (const rule of [/每一段先有一件兩人之間真的在發生的事/, /禁止為了撩人安排巧合或製造事件，禁止旁白點明他在出招/, /禁止每一段都收在一句漂亮話/, /處境或關係要有看得見的變化/, /禁止整段停在同一個瞬間，禁止重講上一段/]) assert.match(zero, rule);
    // 原本的禁止都還在
    for (const rule of [/禁止糾纏、逼問、強行碰觸、拿人情要求回報，禁止把拒絕當成害羞/, /禁止只靠說好聽的話/, /明確說不想交往/, /對白約 4–7 句/, /第三人稱敘事/, /不替小晴說話、決定反應/]) assert.match(zero, rule);
    assert.doesNotMatch(storyRules(people, { mode: "novel", fromZero: true, totalRounds: 8, afterFrom: 8 }), /處境或關係要有看得見的變化/);
});

test("選項只有對白、只有動作、很短：都讀得到，不當成沒寫完", () => {
    const read = (options: string) => parseSceneOutput(`【招】幫忙撿傘\n【劇情】\n${SCENE}\n【選項】\n${options}\n【以為】無\n【他那邊】無`)!.options;
    assert.deepEqual(read("A. 「喔，謝謝。」\nB. 把傘收好先走\nC. 看了一下時間。「我趕車，先走了，傘你拿著吧。」"), ["「喔，謝謝。」", "把傘收好先走", "看了一下時間。「我趕車，先走了，傘你拿著吧。」"]);
    assert.deepEqual(read("A.「好啊」\nB.點頭\nC.「不用啦，我自己來」"), ["「好啊」", "點頭", "「不用啦，我自己來」"]);
    assert.equal(sceneUnfinished({ scene: SCENE, options: ["「好啊」", "點頭", "「不用」"], affectionAfter: 0 }), false);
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
    assert.equal(sent[0].max, 8192 + 8192); // 後面那份留給思考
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

test("一律見得到面：角色選平行／架空、角色卡和世界書寫著不能見面，每一種送出都帶、排在設定後面", async () => {
    const books = loadWorldBooks(), binding = loadBindingConfig(), world = loadRealWorldSettings();
    const BOOK = "世界書暗號：兩個世界之間只有手機能通，永遠無法見面";
    const CARD = "阿澈活在另一個世界，和{{user}}只能靠手機聯絡，見不到面。";
    saveWorldBooks([...books, { id: "wb-far", name: "兩個世界", entries: [{ uid: "e1", key: "", content: BOOK, comment: "", use_regex: false, disable: false, constant: true, position: "before_char", insertion_order: 1 }] }] as never);
    for (const view of ["parallel", "aware_fiction"] as const) {
        const { id, sid } = newChar({ persona: `阿澈，二十九歲，登山嚮導。${CARD}`, personality: "沉穩" });
        const b = loadBindingConfig();
        saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, worldBookIds: ["wb-far"] } } as never);
        saveRealWorldSettings({ ...world, characters: { ...world.characters, [id]: { ...(world.characters[id] ?? {}), worldView: view } } } as never);
        assert.equal(loadRealWorldSettings().characters[id]?.worldView, view);
        pushChatMessage({ sessionId: sid, role: "assistant", content: "隔著手機跟妳說早安" } as never);
        await put(id, `core-far-${id}`, "他們只能用手機聯絡", { type: "core", importance: 1 } as never);
        const check = (file = "") => {
            assert.equal(sent.length, 1, "每一步只送一次");
            const { system } = sent[0];
            const at = system.indexOf("【兩人見得到面】");
            assert.equal(system.split("【兩人見得到面】").length, 2, "只講一遍");
            assert.ok(system.indexOf("見不到面。") >= 0 && at > system.indexOf("見不到面。"), "排在角色卡後面");
            assert.ok(at > system.indexOf("他們只能用手機聯絡") && at > system.indexOf("隔著手機跟妳說早安"), "排在記憶與私聊後面");
            assert.match(system, /優先於上面和之後所有關於「能不能見面」的內容（角色設定、世界觀、世界書、記憶、對話），其他設定照舊/);
            assert.match(system, /禁止寫成隔著手機、隔著螢幕、跨世界或無法見面；也禁止解釋或驚訝為什麼能見面/);
            assert.ok(!last().includes("世界書暗號"), "攻略本本來就不送世界書");
            assert.ok(!/世界觀：你/.test(system), "平行／架空那句不會送出");
            if (file && view === "parallel") dump(file);
        };
        const ending = `【心動】+5\n【結局】燈亮了\n【正文】${SCENE}${SCENE}\n【評語】好。`;
        const bare = `【劇情】\n${SCENE}`;
        for (const mode of ["novel", "world"] as const) {
            model(() => bare);
            let game = await startStrategyGame({ characterId: id, mode, world: "奇幻", totalRounds: 5 }); check(mode === "novel" ? "見得到面-新局-第1回" : "");
            model(() => OPTS); game = await retryStrategyOptions(game); check();
            model(() => scene()); game = await rerollStrategyScene(game); check();
            model(() => scene()); game = await answerStrategyScene(game, "小晴點頭"); check();
            model(() => ending); await finishStrategyGame(game); check();

            const old: StrategyGame = { id: `old-${view}-${mode}`, characterId: id, mode, world: "奇幻", totalRounds: 5, affection: 30, status: "playing", createdAt: "2026-01-01", updatedAt: "2026-01-01", rounds: [{ scene: "手機螢幕亮起來，阿澈的聲音隔著電話傳過來。「妳還沒睡？」", options: [], affectionAfter: 30 }] };
            kvSet(STRATEGY_KEY, JSON.stringify([old]));
            model(() => OPTS); game = await retryStrategyOptions(old); check();
            model(() => scene()); game = await answerStrategyScene(game, "小晴點頭"); check(mode === "novel" ? "見得到面-舊局-第2回" : "");
            assert.match(sent[0].system, /前面的段落或私聊若是隔著手機的，從這一次起直接寫成當面相處/);
            assert.equal(game.affection, 35);
            model(() => scene()); game = await rerollStrategyScene(game); check();
            model(() => ending); await finishStrategyGame(game); check();
        }
        model(() => "【題目】颱風天\n【A】在家\n【B】出門\n【C】睡覺");
        await draftStrategyQuiz(id); check("見得到面-出題-幫我出題");
        model(() => "【選擇】B\n【理由】想走慢一點");
        const quiz = await startStrategyGame({ characterId: id, mode: "quiz", totalRounds: 2 });
        assert.equal(sent.length, 0);
        const next = await answerStrategyQuiz(quiz, { question: "下雨了", options: [{ text: "撐傘", delta: 10 }, { text: "淋雨", delta: 0 }, { text: "叫車", delta: -5 }] }); check("見得到面-出題-他作答");
        model(() => ending); await finishStrategyGame(next); check();
    }
    saveWorldBooks(books); saveBindingConfig(binding); saveRealWorldSettings(world);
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
