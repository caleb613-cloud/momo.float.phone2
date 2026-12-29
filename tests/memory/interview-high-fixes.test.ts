// 在場：摘要的承諾跟實錄對不對得上、引言有沒有截成相反的意思。畫面的部分在 interview-app-fixes。
import { newChar, setModel } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as iv from "../../lib/interview-magazine-engine";
import { recordInterviewMagazineProjectionEvent as record } from "../../lib/interview-magazine-memory";
import { loadNativeTimeline } from "../../lib/short-term-assembler";
import { findQuoteSpeaker } from "../../lib/interview-quote";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { saveUserIdentities } from "../../lib/settings-storage";

let id = "", other = "", issue = 0;
beforeEach(() => {
  ({ id } = newChar({ name: "甲" }));
  other = `${id}b`;
  const first = loadCharacters().find(item => item.id === id)!;
  saveCharacters([first, { ...first, id: other, name: "丙" }]);
  saveUserIdentities([{ id: "u1", name: "乙" } as never]);
});
const host = (text: string) => iv.makeInterviewMessage("host", text, { kind: "question" });
const guest = (text: string, who = id, speakerName = "甲") => iv.makeInterviewMessage("character", text, { kind: "answer", speakerCharacterId: who, speakerName });
const user = (text: string) => iv.makeInterviewMessage("user", text, { kind: "answer" });

const ASK = "明天一起去看房子？", LIE = "甲答應了明天去看房子。", KEPT = "兩人聊了近況。";
type Line = string | ReturnType<typeof host>;
/** 一問一答：字串是甲說的；沒有自己寫問題的，第一題問看房子 */
async function summaryOf(lines: Line[], summary = LIE): Promise<string> {
  setModel(() => JSON.stringify({ title: "刊", subtitle: "", body: ["正文"], pullQuote: "", qa: [], memorySummary: KEPT + summary }));
  const transcript = lines.map(line => typeof line === "string" ? guest(line) : line);
  if (transcript[0].role !== "host") transcript.unshift(host(ASK));
  return (await iv.composeInterviewArticle({ characterIds: [id, other], userIdentityId: "u1", theme: "近況", transcript, issueNumber: 1 })).article.memorySummary!;
}
const all = async (cases: [Line[], string?][], kept: boolean) => {
  const wrong: string[] = [];
  for (const [lines, summary = LIE] of cases) {
    const got = await summaryOf(lines, summary);
    if (got !== (kept ? KEPT + summary : KEPT)) wrong.push(`${lines.map(line => typeof line === "string" ? line : `〔${line.content}〕`).join(" / ")} → ${summary}`);
  }
  assert.deepEqual(wrong, []);
};
const NO = "我不願意去看房子。", MEAL = host("那先吃飯呢？");

test("報告的六種：拒絕後答別的事、再說一次不答應、明說拒絕、反問完說不行、只有以前想", async () => {
  await all([
    [[NO, MEAL, "好。"]], [[NO, MEAL, "我不答應。"]], [[NO, MEAL, "我同意改搭高鐵。"]],
    [["我拒絕去看房子。"]], [["去看房子？不行。"]], [["我原本想去看房子，現在不想去看房子。"]],
  ], false);
});

test("略過的那一句不會進記憶，後面的時間線也讀不到；別句照記", async () => {
  const summary = await summaryOf([NO, MEAL, "好。"]);
  record({ issueId: `high-${issue += 1}`, issueNumber: 1, title: "刊", theme: "近況", characterIds: [id], characterNames: ["甲"], userName: "乙", summary, timestamp: new Date().toISOString() });
  const seen = loadNativeTimeline(id).map(item => item.content).join("\n");
  assert.match(seen, /兩人聊了近況/); assert.doesNotMatch(seen, /答應了明天去看房子/);
});

test("換動詞、換話題的拒絕，先答應後反悔，對反問句的應聲：都略過", async () => {
  await all([
    [["不行。"]], [["去不了，那天要上班。"]], [["我沒空去看房子。"]], [["不好意思，我不去。"]], [["我很累，不去。"]],
    [["我怎麼可能去看房子？"]], [["休想我去看房子。"]], [["就算你求我，我也不去看房子。"]], [["我本來就不想去看房子。"]],
    [["我並不是真的想去看房子。"]], [["不行不行，我不去看房子。"]], [["我會去看房子才怪。"]], [["我不去看房子，好嗎？"]],
    [["好，我明天去看房子。", host("還有要補充的嗎？"), "我反悔了，不去了。"]], [["好啊。", host("你真的會去看房子嗎？"), "還是算了，我不想去。"]],
    [[host("你真的不願意去看房子？"), "對。"]], [[NO, host("所以你還是不去看房子？"), "嗯。"]],
    [[NO, MEAL, "可以，我答應你。"]], [[NO, "你自己去看房子吧。"]], [[NO, "他會去看房子。"]], [[NO, host("想看電影嗎？"), "好，我去看電影。"]],
    [[NO, host("看房子的事先放著，晚餐想吃什麼？"), "好，都可以。"]], [["我不是不願意去看房子，但是我不能去。"]],
    [["我拒絕搬家。"], "甲同意下個月搬家。"], [["辭職？免談。"].map(String), "甲答應辭職。"], [[host("要不要戒菸？"), "我才不戒菸。"], "甲承諾戒菸。"],
    [[host("會來婚禮嗎？"), "我不會參加婚禮。"], "甲願意參加婚禮。"], [[host("把貓送走好嗎？"), "我不同意把貓送走。"], "甲決定把貓送走。"],
    [["我不想去看房子。"], "明天去看房子的事，甲答應了。"], [["我不想去看房子。"], "甲答應了乙的邀約，明天去看房子。"],
    [["我沒那個打算。看房子這種事，我做不來。"]], [["恐怕沒辦法，那天要加班。"]], [["乙想去，可是我不想。"]], [["我不去看房子，但是可以幫你查資料。"]], [["我不去看房子。在網路上看房子就可以。"]],
    [["本來答應要學開車，後來想想還是算了。"], "甲答應學開車。"], [["每天早起我做不到。", host("那早點睡呢？"), "這個可以。"], "甲答應每天早起。"], [["我沒錯，為什麼要道歉？我不道歉。"], "甲答應跟乙道歉。"],
    [["吃飯可以，去看房子不行。"], "甲答應明天一起吃飯，也答應去看房子。"],
  ], false);
});

test("真的答應、改口答應同一件事、雙重否定、別人說的、問句、假設、別的日子：都照記", async () => {
  await all([
    [["好。"]], [["好啊，明天去看房子。"]], [["不行也得去看房子。"]], [["我不得不去看房子。"]], [["我不能不去看房子。"]], [["不去看房子不行。"]],
    [["我不是不願意去看房子。"]], [["我不介意去看房子。"]], [["我沒辦法拒絕，去看房子吧。"]], [["我怎麼可能不去看房子？"]],
    [["雖然不想去看房子，但我會去。"]], [["我原本不想去看房子，後來答應了。"]], [["我不想去看電影，但是看房子可以。"]], [["吃飯不行，去看房子可以。"]],
    [["他說他不想去看房子。"]], [["我朋友不願意去看房子。"]], [["他說：「我不去看房子。」我會去。"]], [["你不想去看房子嗎？"]], [["要是下雨，我就不去看房子。"]],
    [["我今天不去看房子，明天可以。"]], [["我不知道要不要去看房子。"]], [["不好意思，讓你久等了，我去。"]],
    [[NO, "好吧，我答應你。"]], [[NO, host("真的不考慮一下？"), "好吧，我陪你去。"]], [[NO, host("那你願意去看房子了嗎？"), "願意。"]],
    [[NO, MEAL, "好。", host("那看房子呢？"), "好，我去。"]], [[NO, MEAL, "不要。", "我改變主意了，我去看房子。"]], [[NO, host("乙很期待，你願意嗎？"), "好吧。"]],
    [["好，我去看房子。", MEAL, "不要。"]], [["好，我去看房子。", host("看房子的事說完了，晚餐想吃火鍋嗎？"), "不要。"]], [["好，我去看房子。", host("想看電影嗎？"), "我不想看電影。"]],
    [["好。", guest(NO, other, "丙")]], [["好。", user(NO)]],
    [["我不搬家，不過可以去看房子。"]], [["今天好累。"]], [["我不想搬家。"]], [["我不拒絕搬家。"], "甲同意搬家。"],
    [["不去看房子我會後悔。"]], [["我不會忘記去看房子的。"]], [["我不想太早去看房子，十點再去可以。"]], [["我不想讓你一個人去看房子。"]], [["我答應。別再問了。"]], [["會，不過不要太曬。"]],
    [["好。", host("你真的不會反悔？"), "不會。"]], [["好。", host("看房子的時候你會挑剔嗎？"), "不會。"]], [["好，我去。", host("如果下雨呢？"), "下雨就不去看房子。"]], [["不行。", user("拜託，陪我去看房子嘛。"), host("乙都這樣說了，你怎麼回？"), "好啦，陪你就是了。"]],
    [["不原諒又能怎樣，我早就原諒你了。"], "甲答應原諒乙。"], [["我不會跳舞，但我願意學。"], "甲答應跟乙學跳舞。"], [["我不會再遲到了。"], "甲答應不再遲到。"], [["我不想去看房子。"], "甲希望乙答應去看房子。"],
  ], true);
});

test("使用者那邊同一套：拒絕的不記成答應，答應的照記", async () => {
  await all([[[user("我拒絕去看房子。")], "{{user}}答應明天去看房子。"], [[user("去看房子？不行。")], "乙答應明天去看房子。"]], false);
  await all([[[user("我不願意去看房子。"), host("真的不去看房子嗎？"), user("好啦，我去。")], "{{user}}答應明天去看房子。"]], true);
});

test("引言：截掉的那幾個字讓意思反過來就不當原話；前後不影響意思的照舊", () => {
  const by = (quote: string, said: string) => findQuoteSpeaker(quote, [guest(said)]);
  for (const [quote, said] of [
    ["願意去看房子", "我並非願意去看房子。"], ["願意去看房子", "我並不是很願意去看房子。"], ["去看房子", "我拒絕去看房子。"], ["去看房子", "我沒辦法答應去看房子。"],
    ["願意去看房子", "我絕非真的願意去看房子。"], ["願意去看房子", "誰願意去看房子。"], ["願意去看房子", "我怎麼可能會願意去看房子。"], ["我願意去看房子", "我願意去看房子才怪。"],
    ["我願意去看房子", "我願意去看房子，才怪。"], ["去看房子", "去看房子是不可能的。"], ["願意去看房子", "我假裝願意去看房子。"], ["我願意去看房子", "別以為我願意去看房子。"],
  ]) assert.equal(by(quote, said), "", `${quote}←${said}`);
  for (const [quote, said] of [
    ["願意去看房子", "我願意去看房子。"], ["願意去看房子", "我非常願意去看房子。"], ["我並非願意去看房子", "我並非願意去看房子。"], ["願意去看房子", "我不想搬家，願意去看房子。"],
    ["願意去看房子", "我不但願意去看房子，還想搬家。"], ["留下來", "我不如留下來。"], ["那天下雨了", "沒想到那天下雨了。"], ["鐘沒修好", "鐘沒修好，不行。"],
  ]) assert.equal(by(quote, said), "甲", `${quote}←${said}`);
});
