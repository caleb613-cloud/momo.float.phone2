// 攻略本：他以為的、他那邊、結局之後接著寫（假 API）
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import {
    answerStrategyScene, continueStrategyGame, currentBelief, finishStrategyGame, loadStrategyGames, parseSceneOutput, rerollStrategyScene, restStrategyGame,
    retryStrategyOptions, sceneUnfinished, startStrategyGame, takeStrategyExtras, type StrategyGame,
} from "../../lib/strategy-book";
import { saveUserIdentities } from "../../lib/settings-storage";

const SCENE = "林澄把傘收起來，靠在門邊，沒有往裡走。「等很久了？」他問。";
const OPTS = "【選項】\nA. 知夏搖頭。「剛到。」\nB. 知夏看錶。「二十分鐘。」\nC. 知夏往旁邊讓了一步。「進來吧。」";
const BASE = `【心動】+5\n【招】收傘\n【劇情】\n${SCENE}\n${OPTS}`;
const EXTRA = "\n【以為】知夏只是順路過來。\n【他那邊】\n林澄提早一個小時就到了。\n他繞著街區走了兩圈。";
const ENDING = "【心動】+3\n【結局】巷口的燈\n【正文】\n燈一直亮著，兩個人慢慢走回去，誰也沒有先開口說再見。\n【評語】下次換我等。";
const sent: { system: string; user: string }[] = [];
const inner = globalThis.fetch;
globalThis.fetch = (async (url: string, init: { body: string }) => {
    const { messages } = JSON.parse(init.body);
    if (Array.isArray(messages)) sent.push({ system: messages[0].content, user: messages[1]?.content ?? "" });
    return (inner as unknown as (u: string, i: unknown) => Promise<Response>)(url, init);
}) as never;
const model = (text: string) => { sent.length = 0; setModel(() => text); };
const dump = (name: string) => {
    const dir = process.env.STRATEGY_DUMP; if (!dir) return;
    mkdirSync(dir, { recursive: true }); const m = sent.at(-1)!;
    writeFileSync(`${dir}/${name}.txt`, `【system】\n${m.system}\n\n――――――\n\n【user】\n${m.user}\n`);
};
const start = async (totalRounds = 1, mode: "novel" | "world" = "novel") => {
    const { id } = newChar({ name: "林澄", persona: "說話簡短，記得每一件小事。在碼頭邊的修船廠做事。" });
    saveUserIdentities([{ id: "me", name: "知夏", isDefault: true }] as never);
    model(BASE + EXTRA);
    return startStrategyGame({ characterId: id, mode, world: "都市", totalRounds });
};
const stored = (g: StrategyGame) => loadStrategyGames().find(x => x.id === g.id)!;

test("兩個新欄位拆得出來，正文、心動、三個選項跟沒有欄位時一樣", () => {
    const plain = parseSceneOutput(BASE)!;
    const full = parseSceneOutput(BASE + EXTRA)!;
    assert.deepEqual({ ...full, belief: undefined, hisSide: undefined }, { ...plain, belief: undefined, hisSide: undefined });
    assert.equal(full.belief, "知夏只是順路過來。");
    assert.equal(full.hisSide, "林澄提早一個小時就到了。\n他繞著街區走了兩圈。");
    for (const [a, b] of [["**【他以為的】**", "【林澄那邊】"], ["［他現在以为］", "[他那边]"], ["他以為：", "他那邊："], ["【以為的事】", "## 【他這邊】"]]) {
        const out = parseSceneOutput(`${BASE}\n${a}知夏只是順路過來。\n${b}\n他走了兩圈。`)!;
        assert.deepEqual([out.options, out.belief, out.hisSide], [plain.options, "知夏只是順路過來。", "他走了兩圈。"], a);
    }
});

test("沒寫、寫「無」、寫在中間、正文裡剛好有同樣的字：都不影響", () => {
    const plain = parseSceneOutput(BASE)!;
    assert.ok(!("belief" in plain) && !("hisSide" in plain));
    const none = parseSceneOutput(`${BASE}\n【以為】無\n【他那邊】（無）`)!;
    assert.deepEqual([none.options, none.belief, none.hisSide], [plain.options, undefined, undefined]);
    const middle = parseSceneOutput(BASE.replace("【選項】", "【以為】她在生氣。\n【選項】"))!;
    assert.deepEqual([middle.scene, middle.options, middle.belief], [plain.scene, plain.options, "她在生氣。"]);
    const inside = "知夏往後看。\n他那邊：燈還亮著。\n林澄以為：沒有人會來。";
    assert.equal(takeStrategyExtras(`【劇情】\n${inside}\n${OPTS}`).rest.includes(inside), true);
});

test("斷在新欄位裡：選項照樣齊，只留完整的句子，不叫她重試", async () => {
    const { id } = newChar({ name: "林澄" });
    sent.length = 0;
    setModel(() => ({ truncated: `${BASE}\n【以為】知夏只是順路。\n【他那邊】他走了兩圈。後來又` }));
    const g = await startStrategyGame({ characterId: id, mode: "novel", totalRounds: 5 });
    assert.equal(g.rounds[0].hisSide, "他走了兩圈。");
    assert.equal(sceneUnfinished(g.rounds[0]), false);
    assert.equal(g.rounds[0].options?.length, 3);
});

test("記下來的帶進下一段；沒寫就沿用前面的；重寫會換成新的", async () => {
    let g = await start(5);
    dump("第1回");
    assert.match(sent[0].system, /【以為】一到兩句/);
    model(BASE);
    g = await answerStrategyScene(g, "知夏搖頭。");
    dump("第2回");
    assert.equal(sent.length, 1);
    assert.match(sent[0].user, /【林澄目前以為的】知夏只是順路過來。/);
    assert.match(sent[0].user, /【林澄那邊最近的事，知夏不知道】林澄提早一個小時/);
    assert.equal(currentBelief(g), "知夏只是順路過來。");
    model(`${BASE}\n【以為】知夏在等別人。`);
    g = await rerollStrategyScene(g);
    assert.equal(sent.length, 1);
    assert.equal(currentBelief(g), "知夏在等別人。");
    assert.equal(g.rounds.length, 2);
});

test("結局之後接著寫：只送一次、結局留著、心動和三個選項照舊，不會又跑出結局", async () => {
    for (const mode of ["novel", "world"] as const) {
        let g = await start(1, mode);
        model(ENDING);
        g = await answerStrategyScene(g, "知夏搖頭。「剛到。」");
        assert.equal(g.status, "ended");
        const { affection, ending } = g;
        model(BASE + EXTRA);
        g = await continueStrategyGame(g);
        if (mode === "novel") dump("之後第1段");
        assert.equal(sent.length, 1);
        assert.deepEqual([g.status, g.affection, g.afterFrom, g.rounds.length, g.rounds[0].delta], ["playing", affection, 1, 2, 3]);
        assert.deepEqual(g.ending, ending);
        const all = sent[0].system + sent[0].user;
        assert.match(all, /【結局】巷口的燈/);
        assert.match(all, /關係照結局寫定的/);
        assert.match(all, /明確說不想交往、要林澄別再追時，追求就到這裡結束/);
        assert.ok(!/一步一步主動追求|【這一段的進度】|從陌生人開始/.test(all));
        // 重寫第一段：不動結算好的心動
        g = await rerollStrategyScene(g);
        assert.deepEqual([g.affection, g.rounds.length, g.rounds[0].delta], [affection, 2, 3]);
        for (let i = 0; i < 3; i++) { model(BASE); g = await answerStrategyScene(g, `知夏說好。${i}`); assert.equal(sent.length, 1); assert.equal(g.status, "playing"); }
        assert.equal(g.affection, affection + 15);
        assert.ok(!sent[0].user.includes("這一段不用寫【心動】"));
        model(BASE); g = await rerollStrategyScene(g);
        assert.equal(g.affection, affection + 15);
        // 先寫到這裡、再回來：都不送
        model(BASE);
        g = restStrategyGame(g);
        assert.equal(stored(g).status, "ended");
        g = await continueStrategyGame(g);
        assert.equal(sent.length, 0);
        assert.equal(g.rounds.length, 5);
        assert.equal((await finishStrategyGame(g)).ending?.title, "巷口的燈");
        assert.equal(sent.length, 0);
    }
});

test("接著寫失敗：這一局維持在結局，不多一段；補選項也帶得到結局", async () => {
    let g = await start(1);
    model(ENDING);
    g = await answerStrategyScene(g, "知夏搖頭。");
    model("嗯");
    await assert.rejects(continueStrategyGame(g));
    assert.deepEqual([stored(g).status, stored(g).afterFrom, stored(g).rounds.length], ["ended", undefined, 1]);
    model(`【劇情】\n${SCENE}\n【選項】\nA. 知夏點頭。`);
    g = await continueStrategyGame(g);
    assert.ok(sceneUnfinished(g.rounds.at(-1)));
    model(OPTS + EXTRA);
    g = await retryStrategyOptions(g);
    assert.equal(g.rounds.at(-1)?.options?.length, 3);
    assert.ok(!g.rounds.at(-1)?.options?.[2].includes("順路"));
    assert.match(sent[0].user, /【結局】巷口的燈/);
});

test("還沒結束、出題的局不能接著寫；舊存檔沒有新欄位照常讀", async () => {
    const g = await start(5);
    await assert.rejects(continueStrategyGame(g));
    await assert.rejects(continueStrategyGame({ ...g, mode: "quiz", status: "ended", ending: { title: "a", text: "b", comment: "" } }));
    assert.equal(currentBelief({ rounds: [{ scene: SCENE, affectionAfter: 0 }] }), "");
});
