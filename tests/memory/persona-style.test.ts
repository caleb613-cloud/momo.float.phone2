// 回話前的提醒：說話方式要抓到對她說話的那句，不能拿對陌生人的來提醒；空欄位的外部角色卡能匯入
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { buildPersonaAnchor } from "../../lib/persona-anchor";
import { cardSkippedNotes } from "../../lib/character-card-notes";
import { parseCharacterFromJson, parseCharacterFromPng, readCharacterJsonFromPng } from "../../lib/character-storage";

const style = (persona: string, personality = "") => buildPersonaAnchor({ character: { id: "ps", name: "阿澈", persona, personality, briefPersona: "建築師" } as never, userName: "小滿", aiSelf: false }).split("\n").find(l => l.startsWith("說話方式："))?.slice(5) ?? "";

test("怎麼對她說話的優先；只講別人、只在某種時候的不拿來提醒", () => {
  assert.equal(style("他是建築師。對陌生人說話很客氣。和她說話習慣直接叫小名。"), "和她說話習慣直接叫小名");
  assert.equal(style("對下屬講話很嚴厲。跟{{user}}說話時語氣會放軟。"), "跟小滿說話時語氣會放軟");
  assert.equal(style("對陌生人說話很客氣，對她直接叫小名。"), "對陌生人說話很客氣，對她直接叫小名");
  for (const text of ["對客戶說話滴水不漏。", "喝醉的時候說話會變多。", "對她媽媽說話很恭敬。", "二十八歲，工程師。"]) assert.equal(style(text), "", text);
});

test("一般口吻可以多帶一句，只摘原文、不切半句；口頭禪裡的問號不斷開", () => {
  assert.equal(style("說話簡短，句尾常省略。口頭禪是「幹嘛？又來」。喜歡黑咖啡。"), "說話簡短，句尾常省略。口頭禪是「幹嘛？又來」。");
  assert.equal(style("說話慢條斯理。私下跟她講話會撒嬌。"), "私下跟她講話會撒嬌。說話慢條斯理。");
  const long = `語氣平淡${"，不愛多說".repeat(24)}`;
  assert.equal(style(`說話簡短。${long}。`), "說話簡短");
});

const card = (extra: object) => JSON.stringify({ spec: "chara_card_v2", ...extra, data: { name: "林知夏", description: "圖書館員", ...extra } });
function png(json: string): ArrayBuffer {
  const body = Buffer.concat([Buffer.from("chara\0"), Buffer.from(Buffer.from(json, "utf8").toString("base64"))]);
  const chunk = (type: string, data: Buffer) => { const n = Buffer.alloc(4); n.writeUInt32BE(data.length); return Buffer.concat([n, Buffer.from(type), data, Buffer.alloc(4)]); };
  const all = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("tEXt", body), chunk("IEND", Buffer.alloc(0))]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length) as ArrayBuffer;
}
test("外部角色卡：空的開場白、場景不提；有內容就略過並說明，不塞進人設（JSON 和 PNG）", () => {
  for (const empty of [{ first_mes: "" }, { scenario: "  " }, { alternate_greetings: [] }, { alternate_greetings: [""] }, { mes_example: null }, { first_mes: "", scenario: "", mes_example: "", alternate_greetings: [] }]) {
    assert.deepEqual(cardSkippedNotes(card(empty)), []);
    assert.equal(parseCharacterFromJson(card(empty))?.name, "林知夏", JSON.stringify(empty));
    assert.equal(parseCharacterFromPng(png(card(empty)))?.name, "林知夏", JSON.stringify(empty));
  }
  const plain = parseCharacterFromJson(card({}));
  for (const [full, said] of [[{ first_mes: "嗨" }, "開場白"], [{ scenario: "咖啡店" }, "場景"], [{ alternate_greetings: ["", "早"] }, "開場白"], [{ first_mes: "嗨", scenario: "咖啡店" }, "開場白和場景"]] as const) {
    assert.deepEqual(parseCharacterFromJson(card(full)), plain);
    assert.deepEqual(parseCharacterFromPng(png(card(full))), plain);
    assert.deepEqual(cardSkippedNotes(readCharacterJsonFromPng(png(card(full)))), [`略過了${said}，沒有加進人設`]);
  }
});

test("空的開場白加上示例對話：匯得進來，示例對話也在（JSON 和 PNG）", () => {
  const json = card({ first_mes: "", scenario: "", alternate_greetings: [], mes_example: "<START>\n{{char}}：嗯，走吧。" });
  for (const got of [parseCharacterFromJson(json), parseCharacterFromPng(png(json))]) {
    assert.equal(got?.name, "林知夏");
    assert.equal(got?.exampleDialogue, "{{char}}：嗯，走吧。");
  }
  assert.equal(parseCharacterFromJson(card({ first_mes: "嗨", mes_example: "嗯" }))?.exampleDialogue, "嗯");
});
