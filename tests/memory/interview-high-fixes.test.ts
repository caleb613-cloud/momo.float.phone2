// 在場：引言有沒有截成相反的意思。畫面的部分在 interview-app-fixes。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as iv from "../../lib/interview-magazine-engine";
import { findQuoteSpeaker } from "../../lib/interview-quote";

const guest = (text: string) => iv.makeInterviewMessage("character", text, { kind: "answer", speakerCharacterId: "a", speakerName: "甲" });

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
