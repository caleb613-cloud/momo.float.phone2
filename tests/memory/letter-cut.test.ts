// 他寫給未來的信寫到一半被切斷：信上記著，她按「接著寫」才接在同一封後面（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { deleteFutureLetter, finishLetter, isLetterCut, loadFutureLetters, saveFutureLetters, writeFutureLetter } from "../../lib/future-letters";
import { loadChatMessages } from "../../lib/chat-storage";
import { mountFile } from "./helpers/mount-file";

const HEAD = "寄達日：2027-03-01\n標題：雨\n", HALF = "外面在下雨，我想到你把傘";
const half = async (note?: string) => {
    const { id, sid } = newChar();
    setModel(() => ({ truncated: HEAD + HALF }));
    const made = await writeFutureLetter(id, note);
    assert.ok(made.ok);
    assert.equal(calls.length, 1, "不自動接著寫");
    const letterId = made.letter.id;
    return { id, sid, letterId, mine: () => loadFutureLetters().find(letter => letter.id === letterId)!, noted: () => loadChatMessages(sid).filter(message => message.mediaData?.letterEvent === "wrote") };
};

test("切斷了：信上記著；按一次送一次，接在同一封後面，標題、寄達日、寫信的時間都不變，他記得的換成完整的", async () => {
    const { letterId, mine, noted } = await half("寫下雨那天");
    const before = mine();
    assert.deepEqual([before.cut, isLetterCut(before), before.body], [true, true, HALF]);
    assert.ok(!noted()[0].content.includes("留在門口"));
    let sent = "";
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => { sent = init.body; return real(url, init as never); }) as never;
    // 模型又從頭寫欄位、重複斷掉前的幾個字：都不進信裡
    setModel(() => `${HEAD}你把傘留在門口。\n等我回家。`);
    const running = finishLetter(letterId);
    assert.equal(isLetterCut(mine()), false, "正在寫的時候不能再按");
    await assert.rejects(finishLetter(letterId));
    try { await running; } finally { globalThis.fetch = real; }
    assert.equal(calls.length, 1);
    const messages = JSON.parse(sent).messages;
    assert.deepEqual(messages.map((message: { role: string }) => message.role), ["system", "user", "assistant", "user"]);
    assert.ok(messages[1].content.includes("寫下雨那天"), "她交代的還在");
    assert.ok(!messages[1].content.includes("你最近寫給"), "這一封不算「最近寫過的」");
    assert.ok(messages[2].content.endsWith(HALF));
    const { cut, cutNote, ...rest } = before;
    void cut; void cutNote;
    assert.deepEqual(JSON.parse(JSON.stringify(mine())), { ...rest, body: "外面在下雨，我想到你把傘留在門口。\n等我回家。" });
    assert.equal(noted().length, 1);
    assert.ok(noted()[0].content.includes("留在門口"));
    await finishLetter(letterId);
    assert.equal(calls.length, 1, "寫完了就不再送");
});

test("沒寫成照原樣留著；又斷了還能再接；寫的時候刪掉就不留", async () => {
    const { letterId, mine } = await half();
    for (const bad of [{ status: 500 }, "你把傘", HEAD] as const) {
        setModel(() => bad);
        await assert.rejects(finishLetter(letterId));
        assert.deepEqual([calls.length, mine().body, isLetterCut(mine())], [1, HALF, true]);
    }
    setModel(() => ({ truncated: "留在門口，還有" }));
    await finishLetter(letterId);
    assert.deepEqual([mine().body, isLetterCut(mine())], [`${HALF}留在門口，還有`, true]);
    setModel(() => { deleteFutureLetter(letterId); return "鞋子。"; });
    await finishLetter(letterId);
    assert.equal(mine(), undefined);
});

test("寫的時候剛好寄到：照樣接上，寄到的記號不丟；寫完整的信不記", async () => {
    const { id, letterId, mine } = await half();
    setModel(() => { saveFutureLetters(loadFutureLetters().map(letter => letter.id === letterId ? { ...letter, delivered: true, opened: false } : letter)); return "留在門口。"; });
    await finishLetter(letterId);
    assert.deepEqual([mine().delivered, mine().opened, mine().body, mine().cut], [true, false, `${HALF}留在門口。`, undefined]);
    setModel(() => `${HEAD}寫完了。`);
    const whole = await writeFutureLetter(id);
    assert.ok(whole.ok && !("cut" in whole.letter) && !isLetterCut(whole.letter));
});

test("信封好了那頁和信裡都有「接著寫」：按一次送一次，寫的時候不能再按，接完就收起來", async () => {
    let letter: Record<string, unknown> = { id: "l", cut: true }, running = false;
    const asked: string[] = [];
    let done!: () => void;
    const page = mountFile("components/letters/letter-finish.tsx", "LetterFinish", {
        "@/lib/future-letters": {
            FUTURE_LETTERS_UPDATED_EVENT: "x", isLetterCut: () => !!letter.cut && !running, isLetterReplyCut: () => false, isUserLetter: () => false, letterFinishRunKey: (id: string) => id, letterReplyRunKey: (id: string) => id,
            finishLetter: (id: string) => { asked.push(id); running = true; return new Promise<void>(resolve => { done = () => { running = false; letter = { id: "l" }; resolve(); }; }); }, finishSlowLetterReply() {},
        },
        "@/lib/use-generation-running": { useGenerationRunning: () => running },
    });
    const draw = () => page.render({ letter });
    const button = () => draw().find(node => node.type === "button");
    assert.match(JSON.stringify(button()!.props.children), /接著寫/);
    button()!.props.onClick();
    assert.equal(button()!.props.disabled, true);
    assert.match(JSON.stringify(button()!.props.children), /正在寫/);
    done(); await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(button(), undefined);
    assert.deepEqual(asked, ["l"]);
});
