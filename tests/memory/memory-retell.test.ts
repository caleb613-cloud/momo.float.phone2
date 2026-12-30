// 他翻舊事、她附和幾句：不多一條長期記憶；有新內容補進原本那條、能分開；真的又發生、有後續照舊分開記（假模型跑完整條）
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { loadMemoryEntries } from "../../lib/memory-storage";
import { findRetold, isRetelling, rewriteHolds, sureDetails, usableFact } from "../../lib/memory-repeat";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { loadTextMergeRecords } from "../../lib/memory-text-dedupe";
import { undoTextMerge } from "../../lib/memory-text-merge-runner";

const T = Date.now(), DAY = 86_400_000;
const key = (ago: number) => new Date(T - ago * DAY + 8 * 3600_000).toISOString().slice(0, 10);
const OLD = "我接受雜誌專訪時公開承認了跟小晴的關係，她看到報導後紅了眼眶";
const RECALL = ["那天專訪我公開承認我們的關係，到現在我都不後悔", "嗯", "你看到報導的時候眼眶都紅了", "嗯嗯"];
type Mark = "repeat" | "same" | "";
async function run(content: string, mark: Mark, date: number | null, { old = OLD, said = RECALL, metadata = {}, category = "experience", fact, rewrite }: { old?: string; said?: string[]; metadata?: object; category?: string; fact?: string; rewrite?: string } = {}) {
    const { id, sid } = newChar(), at = new Date(T - 6 * DAY).toISOString();
    await put(id, `${id}_old`, old, { createdAt: at, category: "experience", metadata: { eventAt: at, room: "bond", ...metadata } });
    said.forEach((text, i) => pushChatMessage({ sessionId: sid, role: i % 2 ? "user" : "assistant", content: text, createdAt: new Date(T - 600000 + i * 60000).toISOString() } as never));
    setModel(p => {
        const code = p.match(/\[(M\d+)\]/)?.[1];
        return JSON.stringify([{ content, importance: 3, category, tags: ["回憶"], room: "bond", ...(date === null ? {} : { date: key(date) }), ...(mark === "repeat" ? { repeat_of: code } : mark === "same" ? { same_event: code, event: "那件事" } : {}), ...(fact === undefined ? {} : { new_fact: fact }), ...(rewrite === undefined ? {} : { rewrite }) }]);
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

test("聊出新的事實：補進原本那條，先留底；心情再講一次、換個說法不補；漏填時只收看得出是新的", async () => {
    const said = "我又提起專訪時公開承認跟小晴的關係，她說爸媽也看到了報導";
    for (const [mark, fact] of [["repeat", "她說爸媽也看到了報導"], ["same", undefined], ["", undefined]] as const) {
        const { id, all, old } = await run(said, mark, 0, { fact });
        assert.equal(all.length, 1, mark); assert.equal(old.content, `${OLD}\n補充：她說爸媽也看到了報導`);
        const [record] = loadTextMergeRecords(id); assert.equal(record.targetBefore.content, OLD);
    }
    for (const fact of ["", undefined, "無", "沒有新的事實"]) assert.equal((await run("我又提起專訪時公開承認跟小晴的關係，說我不後悔", "repeat", 0, { fact })).old.content, OLD, String(fact));
    const again = await run(said, "repeat", 0, { old: `${OLD}\n補充：她說爸媽也看到了報導`, fact: "她說爸媽也看到了報導" });
    assert.equal(again.old.content, `${OLD}\n補充：她說爸媽也看到了報導`);
});

const ASKED = "我接受了雜誌專訪，被問到理想型時，我說喜歡的人就在身邊。";
/** 一條一條整理，跑在同一個角色身上 */
async function rounds(start: string, turns: Array<{ content: string; new_fact?: string; rewrite?: string; repeat_of?: string; date?: string }>) {
    const { id, sid } = newChar(), at = new Date(T - 6 * DAY).toISOString(); let clock = T - 3_600_000;
    await put(id, `${id}_old`, start, { createdAt: at, category: "experience", metadata: { eventAt: at, room: "bond" } });
    for (const turn of turns) {
        ["那次專訪", "嗯", turn.content, "嗯嗯"].forEach((text, i) => pushChatMessage({ sessionId: sid, role: i % 2 ? "user" : "assistant", content: text, createdAt: new Date(clock += 60_000).toISOString() } as never));
        setModel(p => JSON.stringify([{ importance: 3, category: "experience", tags: ["專訪"], room: "bond", date: key(0), repeat_of: p.match(/\[(M\d+)\]/)?.[1], ...turn }]));
        assert.ok((await runSummarizationPipeline(id, "阿澈") as { success: boolean }).success); assert.equal(calls.length, 1, "只打一次");
    }
    return { id, texts: (await loadMemoryEntries(id)).filter(entry => entry.type === "long_term").map(entry => entry.content) };
}
const WAYS = ["我又提起那次專訪，坦白當時心裡想的就是她", "我提到專訪被問理想型的事，承認自己腦中浮現的人是她", "我重提那場訪問，說那句喜歡的人就在身邊是認真的", "我跟她說起雜誌專訪，告訴她我講的人一直是她", "我又說到理想型那題，說答案從頭到尾沒變過",
    "我想起專訪那天，覺得說出來之後輕鬆很多", "我聊起那次被問到理想型，說不是臨時想的，是真心話", "我又講到訪問的事，她只是笑，我說我不後悔", "我那次在專訪裡說的身邊的人就是她，這件事我從沒騙她", "專訪時我講喜歡的人就在身邊，指的是她"];

test("同一件事換十種說法重提：還是一條、一個字都沒多；模型漏填也一樣", async () => {
    for (const filled of [true, false]) {
        const { texts } = await rounds(ASKED, WAYS.map(content => ({ content, ...(filled ? { new_fact: "" } : {}) })));
        assert.deepEqual(texts, [ASKED], filled ? "有填" : "漏填");
    }
    // 中間真的有一件新的：只多那一件
    const { texts } = await rounds(ASKED, WAYS.map((content, i) => i === 4 ? { content: `${content}，她說那本雜誌她買了三本`, new_fact: "她說那本雜誌她買了三本" } : { content, new_fact: "" }));
    assert.deepEqual(texts, [`${ASKED}\n補充：她說那本雜誌她買了三本`]);
});

const TWICE = "12月24日我接受了雜誌專訪，被問到理想型時，我說喜歡的人就在身邊。\n補充：她說那本雜誌她買了三本\n補充：林澄打來說不敢相信";
const FACT = "攝影師送了我們一張合照", CONTENT = `我又提起那次專訪，${FACT}`;
const GOOD = "12月24日我接受了雜誌專訪，被問到理想型時，我說喜歡的人就在身邊。她說那本雜誌買了三本，林澄打來說不敢相信，攝影師送了我們一張合照。";

test("補過兩次又有新的：換成重寫好的一段，不再往下接；可以退回原文", async () => {
    const { id, texts } = await rounds(TWICE, [{ content: CONTENT, new_fact: FACT, rewrite: GOOD }]);
    assert.deepEqual(texts, [GOOD]);
    const [record] = loadTextMergeRecords(id); assert.equal(record.targetBefore.content, TWICE);
    assert.deepEqual(await undoTextMerge(id, record.id), { success: true, restoredTarget: true });
    assert.deepEqual((await loadMemoryEntries(id)).map(entry => entry.content).sort(), [TWICE, CONTENT].sort());
    // 還沒補到兩次的，給了重寫也不用
    assert.deepEqual((await rounds(ASKED, [{ content: CONTENT, new_fact: FACT, rewrite: GOOD }])).texts, [`${ASKED}\n補充：${FACT}`]);
});

test("重寫掉了日期、數字、人名、否定，或多寫了沒有的事：不採用，原文不動、不另存，這次說的留底", async () => {
    for (const bad of [undefined, GOOD.replace("12月24日", ""), GOOD.replace("12月24日", "12月25日"), GOOD.replace("三本", "好幾本"), GOOD.replace("林澄", "朋友"), GOOD.replace("不敢相信", "相信"), GOOD.replace("，攝影師送了我們一張合照", ""), GOOD.replace("我說喜歡的人就在身邊。", ""),
        `${GOOD}那天晚上我們去河堤散步聊到天亮。`, GOOD.replace("攝影師", "小晴的媽媽和攝影師"), `${GOOD}\n補充：好`]) {
        const { id, texts } = await rounds(TWICE, [{ content: CONTENT, new_fact: FACT, ...(bad ? { rewrite: bad } : {}) }]);
        assert.deepEqual(texts, [TWICE], bad); assert.equal(loadTextMergeRecords(id)[0].merged.content, CONTENT);
    }
    const names = { user: "小晴", she: "她", character: "阿澈" };
    assert.ok(rewriteHolds(GOOD, TWICE, FACT, ["林澄"], names));
});

test("快到長度上限：不另存一條重複的", async () => {
    const long = `${ASKED}${"河堤散步聊天".repeat(498)}`;
    assert.deepEqual((await rounds(long, [{ content: CONTENT, new_fact: FACT }])).texts, [long]);
});

test("模型寫的新事實要在這次的內容裡、數字對得上才用；又發生一次、日期不同，填了也照舊分開", async () => {
    const names = { user: "小晴", she: "她", character: "阿澈" };
    assert.equal(usableFact("她買了五本雜誌", "我提起專訪，她說買了三本雜誌", ASKED, names), null); assert.equal(usableFact("我們去河堤放煙火慶祝", CONTENT, ASKED, names), null);
    assert.equal(usableFact("喜歡的人就在身邊", CONTENT, ASKED, names), ""); assert.equal(usableFact(FACT, CONTENT, ASKED, names), FACT);
    for (const [content, old] of [["今天我又接受了雜誌專訪，被問到理想型", ASKED], ["我又提起12月3日的專訪", "12月5日我接受了雜誌專訪"], ["那場專訪後來取消了", ASKED]]) assert.equal((await rounds(old, [{ content, new_fact: "" }])).texts.length, 2, content);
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
        const more = await run("我又提起專訪時公開承認跟小晴的關係，她說爸媽也看到了報導", "repeat", 0, { metadata: { origin }, fact: "她說爸媽也看到了報導" });
        assert.equal(more.all.length, 2); assert.equal(more.old.content, OLD);
    }
});

test("判斷：看不出在回想哪一條、太籠統的不併；規則有送出去", async () => {
    assert.equal(findRetold("我又提起那天的事", [OLD], { user: "小晴", she: "她", character: "阿澈" }), -1);
    assert.equal(findRetold("我又提起專訪時公開承認跟小晴的關係", [OLD, OLD], { user: "小晴", she: "她", character: "阿澈" }), -1);
    assert.equal(isRetelling("她喜歡喝熱可可"), false); assert.equal(isRetelling("想起上次的拉麵，今天我們又去吃了"), false);
    assert.equal(sureDetails("想起專訪那天，她說爸媽也看到了報導", OLD, { user: "小晴", she: "她", character: "阿澈" }, true), "她說爸媽也看到了報導");
    const { prompt } = await run("我又提起專訪時公開承認跟小晴的關係", "repeat", 0);
    assert.match(prompt, /- new_fact：[^\n]+\n- rewrite：/);
    assert.ok(prompt.includes("我自己又提起、回想以前的事，對方只是應聲或附和：不是又發生一次，禁止另外寫一條；填 repeat_of，date 寫原本那天。"));
});
