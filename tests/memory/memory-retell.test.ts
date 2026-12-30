// 他翻舊事、她附和幾句：不多一條長期記憶；有新內容補進原本那條、能分開；真的又發生、有後續照舊分開記（假模型跑完整條）
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { loadMemoryEntries } from "../../lib/memory-storage";
import { findRetold, isRetelling, retoldDetails } from "../../lib/memory-repeat";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { loadTextMergeRecords } from "../../lib/memory-text-dedupe";

const T = Date.now(), DAY = 86_400_000;
const key = (ago: number) => new Date(T - ago * DAY + 8 * 3600_000).toISOString().slice(0, 10);
const OLD = "我接受雜誌專訪時公開承認了跟小晴的關係，她看到報導後紅了眼眶";
const RECALL = ["那天專訪我公開承認我們的關係，到現在我都不後悔", "嗯", "你看到報導的時候眼眶都紅了", "嗯嗯"];
type Mark = "repeat" | "same" | "";
async function run(content: string, mark: Mark, date: number | null, { old = OLD, said = RECALL, metadata = {}, category = "experience" }: { old?: string; said?: string[]; metadata?: object; category?: string } = {}) {
    const { id, sid } = newChar(), at = new Date(T - 6 * DAY).toISOString();
    await put(id, `${id}_old`, old, { createdAt: at, category: "experience", metadata: { eventAt: at, room: "bond", ...metadata } });
    said.forEach((text, i) => pushChatMessage({ sessionId: sid, role: i % 2 ? "user" : "assistant", content: text, createdAt: new Date(T - 600000 + i * 60000).toISOString() } as never));
    setModel(p => {
        const code = p.match(/\[(M\d+)\]/)?.[1];
        return JSON.stringify([{ content, importance: 3, category, tags: ["回憶"], room: "bond", ...(date === null ? {} : { date: key(date) }), ...(mark === "repeat" ? { repeat_of: code } : mark === "same" ? { same_event: code, event: "那件事" } : {}) }]);
    });
    assert.ok((await runSummarizationPipeline(id, "阿澈") as { success: boolean }).success);
    assert.equal(calls.filter(p => p.includes("整理成你自己會記住的事")).length, 1);
    const all = (await loadMemoryEntries(id)).filter(entry => entry.type === "long_term" && entry.metadata?.origin !== "box");
    return { id, all, old: all.find(entry => entry.id === `${id}_old`)!, prompt: calls[0] };
}

test("只是重提：標了記過了、標同一件事、什麼都沒標，日期寫今天或原本那天，都不多一條", async () => {
    for (const [mark, date] of [["repeat", 0], ["repeat", 6], ["same", 0], ["", 0], ["", 6], ["repeat", null]] as const) {
        const { all, old } = await run("我又提起專訪時公開承認跟小晴的關係，她輕輕嗯了一聲", mark, date);
        assert.equal(all.length, 1, `${mark}/${date}`); assert.equal(old.content, OLD); assert.equal(old.metadata?.confirmed, 2);
        assert.equal(old.metadata?.eventAt, new Date(T - 6 * DAY).toISOString(), "日期照原本的");
    }
});

test("聊出新的內容：只把新的補進原本那條，先留底；再提一次不會又補一遍", async () => {
    for (const [mark, date] of [["repeat", 0], ["same", 0], ["", 0]] as const) {
        const { id, all, old } = await run("我又提起專訪時公開承認跟小晴的關係，說我不後悔", mark, date);
        assert.equal(all.length, 1, mark); assert.equal(old.content, `${OLD}\n補充：說我不後悔`);
        const [record] = loadTextMergeRecords(id); assert.equal(record.targetBefore.content, OLD);
    }
    // 照新規則：只寫新的部分、日期寫原本那天
    const { all, old } = await run("我說專訪那件事我不後悔", "repeat", 6);
    assert.equal(all.length, 1); assert.ok(old.content.startsWith(OLD) && old.content.includes("不後悔"));
    const again = await run("我又提起專訪時公開承認跟小晴的關係，說我不後悔", "repeat", 0, { old: `${OLD}\n補充：說我不後悔` });
    assert.equal(again.old.content, `${OLD}\n補充：說我不後悔`);
});

test("真的又發生一次、同一件事有後續：分開記", async () => {
    const ramen = "我跟小晴去巷口那家拉麵店吃宵夜，她把湯都喝完了", dinner = "我跟小晴約好週末去吃她選的火鍋";
    for (const [content, mark, old] of [
        ["今天我又跟小晴去巷口那家拉麵店吃宵夜，她把湯都喝完了", "repeat", ramen], ["我提起巷口那家拉麵店，今晚我們又去吃了宵夜", "repeat", ramen],
        ["我跟小晴今天去吃了她選的火鍋，她被辣到流眼淚", "same", dinner], ["我們今天終於去吃了約好的火鍋", "same", dinner], ["火鍋改成下個月再吃", "same", dinner],
    ] as const) {
        const { all, old: kept } = await run(content, mark, 0, { old, said: ["今天的宵夜好吃嗎", "好吃", "下次再來", "好啊，火鍋很辣"] });
        assert.equal(all.length, 2, content); assert.equal(kept.content, old);
    }
});

test("日期、數量、人對不上的分開；她手動加的、改過的一個字都不動", async () => {
    for (const [content, old] of [["我又提起12月3日陪小晴去看牙醫的事", "12月5日我陪小晴去看牙醫"], ["我又提起借小晴三千元買票的事", "我借小晴五千元買票"], ["我又提起陪媽媽去看牙醫的事", "我陪爸爸去看牙醫"]]) assert.equal((await run(content, "repeat", 0, { old })).all.length, 2, content);
    for (const origin of ["user_manual", "user_edited"]) {
        const plain = await run("我又提起專訪時公開承認跟小晴的關係，她嗯了一聲", "repeat", 0, { metadata: { origin } });
        assert.equal(plain.all.length, 1); assert.equal(plain.old.content, OLD);
        const more = await run("我又提起專訪時公開承認跟小晴的關係，說我不後悔", "repeat", 0, { metadata: { origin } });
        assert.equal(more.all.length, 2); assert.equal(more.old.content, OLD);
    }
});

test("判斷：看不出在回想哪一條、太籠統的不併；規則有送出去", async () => {
    assert.equal(findRetold("我又提起那天的事", [OLD], { user: "小晴", she: "她", character: "阿澈" }), -1);
    assert.equal(findRetold("我又提起專訪時公開承認跟小晴的關係", [OLD, OLD], { user: "小晴", she: "她", character: "阿澈" }), -1);
    assert.equal(isRetelling("她喜歡喝熱可可"), false); assert.equal(isRetelling("想起上次的拉麵，今天我們又去吃了"), false);
    assert.equal(retoldDetails("想起專訪那天，她說爸媽也看到了報導", OLD, { user: "小晴", she: "她", character: "阿澈" }), "她說爸媽也看到了報導");
    const { prompt } = await run("我又提起專訪時公開承認跟小晴的關係", "repeat", 0);
    assert.ok(prompt.includes("我自己又提起、回想以前的事，對方只是應聲或附和：不是又發生一次，禁止另外寫一條；填 repeat_of，date 寫原本那天。"));
});
