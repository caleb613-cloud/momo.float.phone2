// 常駐認知：同一件事只留一條（同一塊、不同塊、換稱呼），做到了的約定拿掉；意思不同、她寫的、她復原的都留著（假模型）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { loadCognitionState, repeatedOf, rewriteCognition, saveCognitionBlock, type CognitionItem } from "../../lib/memory-cognition";
import { loadReviseRecords } from "../../lib/memory-revise";
import { undoRevision } from "../../lib/memory-revise-runner";
import { memoryUserName } from "../../lib/memory-people";
import type { CognitionBlockId } from "../../lib/memory-types";

let id = "";
beforeEach(() => { ({ id } = newChar()); });
const NOW = "2026-12-20T00:00:00.000Z";
const rewrite = async (output: unknown, memories: string) => { setModel(() => JSON.stringify(output)); assert.ok((await rewriteCognition(id, "阿澈", memories)).success); assert.equal(calls.length, 1, "只呼叫一次"); };
const items = async (block: CognitionBlockId) => (await loadCognitionState(id))[block];
const texts = async (block: CognitionBlockId) => (await items(block)).map(item => item.text);
const edited = (text: string): CognitionItem => ({ text, edited: true, editedAt: NOW });
const own = (text: string): CognitionItem => ({ text, manual: true });
const from = (text: string) => ({ text, from: ["N1"] });
const people = { user: "小晴", she: "她" };

test("比對：稱呼不同是同一句；多出來的留著；意思、日期、數量不同的不算", () => {
    assert.equal(repeatedOf("想好好照顧小晴。", "想好好照顧她。", people), "");
    assert.equal(repeatedOf("小晴不喜歡我預設她生氣或把她想得很負面，會覺得委屈，也要求我不要一直說揭蓋頭，我都答應她不再提了。", "小晴不喜歡我預設她生氣或把她想得很負面，會覺得委屈。", people), "要求我不要一直說揭蓋頭，我都答應她不再提了。");
    for (const [a, b] of [["她喜歡在下雨天散步", "她不喜歡在下雨天散步"], ["答應12月30日陪她看牙醫", "答應12月31日陪她看牙醫"], ["她借我三千元買票", "她借我五千元買票"], ["她怕打雷會躲進棉被", "她怕蟑螂會躲進房間"], ["每週三陪她去游泳", "每週五陪她去游泳"], ["我送她去機場搭飛機", "她送我去機場搭飛機"]])
        assert.equal(repeatedOf(a, b, people), null, a);
    // 換了整句說法，字面認不出來：照留，靠整理要求
    assert.equal(repeatedOf("既然她都大方亮出底牌，我也該更加坦然地面對我們之間的關係。", "不打算一輩子只停在哥哥的位置，既然她大方公開，我也無需遮掩。", people), null);
});

test("同一塊：留她改過的那句，多出來的內容不丟，拿掉的能復原而且不再被拿掉", async () => {
    const name = memoryUserName(id);
    await saveCognitionBlock(id, "relationship", [edited("想好好照顧她。"), { text: `想好好照顧${name}。`, since: NOW, seen: 3 }]);
    await saveCognitionBlock(id, "user_likes", [edited("她不喜歡我預設她生氣或把她想得很負面，會覺得委屈。"), { text: `${name}不喜歡我預設她生氣或把她想得很負面，會覺得委屈，也要求我不要一直說揭蓋頭，我都答應她不再提了。`, since: NOW, seen: 2 }]);
    const list = { relationship: ["想好好照顧她。", `想好好照顧${name}。`], user_likes: (await texts("user_likes")) };
    await rewrite(list, "- 我在陽台澆花");
    assert.deepEqual(await texts("relationship"), ["想好好照顧她。"]);
    const likes = await items("user_likes");
    assert.deepEqual(likes.map(item => item.text), ["她不喜歡我預設她生氣或把她想得很負面，會覺得委屈。", "要求我不要一直說揭蓋頭，我都答應她不再提了。"]);
    assert.equal(likes[1].since, NOW); assert.ok(likes[0].edited);
    const record = loadReviseRecords(id).find(one => one.entry.content === `想好好照顧${name}。`)!;
    assert.ok((await undoRevision(id, record.id)).success); assert.equal((await texts("relationship")).length, 2);
    await rewrite(list, "- 我在陽台澆花"); assert.equal((await texts("relationship")).length, 2);
});

test("不同塊：新寫的跟別塊已有的是同一件事就不收；舊的、她的都不動", async () => {
    await saveCognitionBlock(id, "relationship", [{ text: "接受專訪時公開承認了我們的關係", since: NOW, seen: 1 }]);
    await saveCognitionBlock(id, "impression", [own("她不喜歡被預設在生氣")]);
    await rewrite({ user_now: [from("我接受專訪時公開承認了我們的關係"), from("她最近在準備證照考試")], user_likes: [from("不喜歡被預設在生氣")], relationship: ["接受專訪時公開承認了我們的關係"], impression: [] },
        "- 我接受專訪時公開承認了我們的關係，她說不喜歡被預設在生氣，最近在準備證照考試");
    assert.deepEqual(await texts("user_now"), ["她最近在準備證照考試"]); assert.deepEqual(await texts("user_likes"), []);
    assert.deepEqual(await texts("relationship"), ["接受專訪時公開承認了我們的關係"]); assert.deepEqual(await texts("impression"), ["她不喜歡被預設在生氣"]);
});

test("不同塊：搬到別塊的不會兩邊都不見；意思相反、相近但不同的事、有新內容的都留", async () => {
    await saveCognitionBlock(id, "user_now", [{ text: "晚上睡前習慣喝熱牛奶", since: NOW }]);
    await rewrite({ user_now: [], user_likes: [from("晚上睡前習慣喝熱牛奶")] }, "- 她說晚上睡前習慣喝熱牛奶");
    assert.deepEqual([await texts("user_now"), await texts("user_likes")], [[], ["晚上睡前習慣喝熱牛奶"]]);
    await saveCognitionBlock(id, "user_likes", [{ text: "她喜歡在下雨天散步", since: NOW }, { text: "她怕打雷會躲進棉被", since: NOW }]);
    await rewrite({ user_likes: ["她喜歡在下雨天散步", "她怕打雷會躲進棉被"], user_now: [from("她不喜歡在下雨天散步"), from("她怕蟑螂會躲進房間"), from("她怕打雷會躲進棉被，昨晚打給我講到睡著")] }, "- 她說現在不喜歡在下雨天散步，怕蟑螂會躲進房間，昨晚怕打雷躲進棉被打給我講到睡著");
    assert.equal((await texts("user_now")).length, 3); assert.equal((await texts("user_likes")).length, 2);
});

test("約定：改過的、寫了日期，新記憶寫明那天做到了就拿掉並留底；還沒做到、別天、別件事的留著", async () => {
    const promise = "12月29日早上空出時間，等她抽到卡來找我";
    const after = async (memory: string, list: string[]) => { ({ id } = newChar()); await saveCognitionBlock(id, "promises", [{ ...edited(promise), seen: 3 }]); await rewrite({ promises: list }, `- ${memory}`); return (await texts("promises")).length; };
    // 模型照抄著沒拿掉，也算
    for (const list of [[promise], []]) assert.equal(await after("她12/29抽到了我的卡，馬上跑來告訴我", list), 0);
    const [record] = loadReviseRecords(id); assert.equal(record.entry.content, promise);
    for (const memory of ["她說12/29一定要抽到我的卡", "她又提到12月29日要抽卡，說很期待", "她12/29沒有抽到卡，很失望", "她12/29考完試了", "她12/28抽到了別人的卡", "我們約好12/29抽到卡就去慶祝"]) assert.equal(await after(memory, [promise]), 1, memory);
    // 自己加的一律不動
    ({ id } = newChar()); await saveCognitionBlock(id, "promises", [own(promise)]); await rewrite({ promises: [] }, "- 她12/29抽到了我的卡"); assert.deepEqual(await texts("promises"), [promise]);
});

test("我是怎樣的人、我會的事：沒有新記憶當根據就留原本那句；連續整理三次不變多；真的有新的才加", async () => {
    const first = "不打算一輩子只停在哥哥的位置，她大方公開，我也無需遮掩";
    await saveCognitionBlock(id, "self_view", [{ text: first, since: NOW, seen: 1 }]);
    for (const line of ["她都亮出底牌了，我也該更坦然面對我們的關係", "既然公開了，我想更坦然一點", "我不想再躲在哥哥這個身分後面"]) {
        await rewrite({ self_view: [line] }, "- 我又提起專訪那天，她嗯了一聲");
        assert.deepEqual((await items("self_view")).map(item => [item.text, item.since]), [[first, NOW]], line);
    }
    await rewrite({ self_view: [first, from("學會了先問清楚再擔心")] }, "- 我這次先問清楚才擔心，她說我進步很多");
    assert.deepEqual(await texts("self_view"), [first, "學會了先問清楚再擔心"]);
});

test("有新的發展：補進原本那句，日期照原本的", async () => {
    await saveCognitionBlock(id, "relationship", [{ text: "接受專訪時公開承認了我們的關係", since: NOW, seen: 1 }]);
    await rewrite({ relationship: ["接受專訪時公開承認了我們的關係", from("接受專訪時公開承認了我們的關係，她爸媽看到報導後邀我去吃飯")] }, "- 她說爸媽看到報導後邀我去吃飯，因為我接受專訪時公開承認了我們的關係");
    const [item, ...more] = await items("relationship");
    assert.equal(more.length, 0); assert.equal(item.since, NOW); assert.equal(item.text, "接受專訪時公開承認了我們的關係，她爸媽看到報導後邀我去吃飯");
});
