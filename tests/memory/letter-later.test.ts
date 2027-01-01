// 寫給未來的信：他清楚對方要到寄達日才讀到（假 API，看送出的提示詞）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { finishLetter, loadFutureLetters, sendSlowLetter, userLetterZone, writeFutureLetter, writeSlowLetterReply, saveFutureLetters } from "../../lib/future-letters";
import { hisLetterOffer } from "../../lib/his-letters";
import { nextDay, writingMomentRule, zonedDay } from "../../lib/letter-post";

/** 五點意思都在 */
const told = (prompt: string, name: string) => {
    for (const part of [
        `照寫信當下的日子和心情寫，同時記得${name}要到寄達日才會讀到，中間可能隔了幾天、幾週或幾個月`,
        `寫信這幾天的事，${name}讀到時已經是以前的事`, "看得懂那是你寫信那時候的事",
        `禁止當成${name}馬上就會讀到`, `禁止問${name}此刻、今天的狀況`,
        "那天會發生什麼你還不知道，禁止寫成已經發生", "正文要跟這個日期對得上",
    ]) assert.ok(prompt.includes(part), part);
};

test("請他寫的：隔 3 天、1 個月、1 年、跨年，第一次和接著寫都帶到；一次只呼叫一次", async () => {
    const today = zonedDay(new Date(), userLetterZone()), yearLater = nextDay(today, 365);
    for (const [deliverOn, gap] of [[nextDay(today, 3), 3], [nextDay(today, 30), 30], [yearLater, 365], [`${Number(today.slice(0, 4)) + 1}-01-15`, undefined]] as const) {
        const { id } = newChar();
        setModel(() => ({ truncated: `寄達日：${deliverOn}\n標題：雨\n外面在下雨，我想到` }));
        const made = await writeFutureLetter(id);
        assert.ok(made.ok);
        assert.equal(calls.length, 1);
        told(calls[0], "對方");
        assert.match(calls[0], /先決定寄達日再寫正文/);
        assert.match(calls[0], /一律從你寫信的那一天算起/);
        setModel(() => "你的傘。");
        await finishLetter(made.letter.id);
        assert.equal(calls.length, 1);
        told(calls[0], "對方");
        // 接著寫：日子早就選好了，不叫他再選一次
        const day = made.letter.deliverOn;
        assert.ok(calls[0].includes(`寄達日已經選好是 ${day}，離寫信那天`));
        if (gap) assert.ok(calls[0].includes(`離寫信那天 ${gap} 天`));
        assert.doesNotMatch(calls[0], /先決定寄達日|自己挑一個寄達日/);
    }
});

test("他自己主動寫的也帶到；慢信的回信不變", async () => {
    const { id } = newChar();
    const offer = hisLetterOffer(id, "小晴", { his: "", hers: "" });
    told(offer, "小晴");
    assert.match(offer, /先決定幾天後寄到再寫正文/);
    assert.match(offer, /從你寫信的這天算起/);
    told(writingMomentRule(new Date("2026-12-30T04:00:00Z"), "Asia/Taipei", "小晴"), "小晴");
    const slow = sendSlowLetter(id, "今天的雲很好看", 1, new Date(Date.now() - 10 * 86_400_000));
    assert.ok(slow.ok);
    saveFutureLetters(loadFutureLetters().map(letter => letter.id === slow.letter.id ? { ...letter, delivered: true, replyPending: true, replyTries: 0 } : letter));
    setModel(() => "我也看到了。");
    await writeSlowLetterReply(slow.letter.id);
    assert.equal(calls.length, 1);
    assert.doesNotMatch(calls[0], /要到寄達日才會讀到/);
});
