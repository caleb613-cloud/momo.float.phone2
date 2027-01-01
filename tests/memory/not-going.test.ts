// 她說沒去、取消、結束了的事：不算她還在聊；她真的去了、在聊細節的照舊放行
import test from "node:test";
import assert from "node:assert/strict";
import { overusedTopics, tiredWords } from "../../lib/rested-topics";

let clock = 0;
const line = (role: string, content: string, over: object = {}) => ({ role, content, createdAt: new Date(Date.UTC(2027, 0, 1, 12, clock += 1)).toISOString(), ...over }) as never;
const he = (content: string) => line("assistant", content), she = (content: string) => line("user", content);
const topics = (...rows: never[]) => overusedTopics(rows, []);
const tired = (...rows: never[]) => tiredWords(rows, []);

/** 他三輪都在講烤肉 */
const three = (hers: string[]) => [she("到家了"), he("那群人的烤肉怎麼樣"), she(hers[0]), he("烤肉的味道都飄過來了"), she(hers[1]), he("所以烤肉架還在外面")];

test("她說沒去，他當下回一次可以；之後不再拿出來", () => {
  const rows = three(["在看漫畫", "我沒去烤肉呀，決定還是待在家"]);
  assert.deepEqual(topics(...rows.slice(0, 5)), [], "剛說完，還沒回");
  assert.ok(topics(...rows).includes("烤肉"));
  assert.ok(topics(...rows, she("漫畫好好看"), he("放著外面的烤肉不吃"), she("嗯")).includes("烤肉"));
});

test("否認、取消、不想、結束了：都不算她在聊；她先前提過的也一起不算", () => {
  for (const said of ["烤肉取消了", "不想去烤肉", "沒有要烤肉啦", "我又沒說要去烤肉", "本來要烤肉，後來取消了", "烤肉？沒去呀", "烤肉已經結束了", "烤肉改天吧", "不烤肉了", "哪有烤肉"])
    assert.ok(topics(...three(["等等要去烤肉", said])).includes("烤肉"), said);
});

test("她真的去了、在聊細節，或還在約：不擋", () => {
  for (const said of ["烤肉超好吃", "烤肉的牛小排好嫩", "剛剛在烤肉，煙好大", "烤肉沒有很好吃", "沒想到烤肉這麼累", "要不要一起去烤肉", "你怎麼沒去烤肉", "烤肉結束了，牛小排超好吃", "烤肉不要太早開始", "昨天沒去烤肉，今天去了烤肉超好吃", "烤肉好好玩不想回家", "公園沒去，在烤肉"])
    assert.ok(!topics(...three(["等等要去", said])).includes("烤肉"), said);
});

test("說沒去之後，她自己又聊起來：照舊放行", () => {
  assert.ok(!topics(...three(["在看漫畫", "我沒去烤肉呀"]), she("明天真的要去烤肉了，要帶什麼"), he("帶夾子")).includes("烤肉"));
});

test("一直用的詞同一個判斷", () => {
  const rows = (said: string) => ["你又在盤算了", "偷偷盤算什麼", "盤算好了嗎"].flatMap((text, i) => [she(i === 2 ? said : "嗯"), he(text)]);
  const word = tired(...rows("喔"))[0];
  assert.ok(word, "先確定真的會抓到");
  assert.deepEqual(tired(...rows(`在${word}明天穿什麼`)), []);
  assert.ok(tired(...rows(`沒有${word}啦`)).includes(word));
});
