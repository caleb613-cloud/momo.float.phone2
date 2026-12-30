// 她手機裡存著的內建預設不升版，送出前才換成現在的寫法。這裡拿 266 版以來每一版出廠原文跑一遍。
// 改了出廠原文時這裡會紅：先跑 UPDATE_PRESET_HISTORY=1 npx tsx --test tests/memory/preset-history.test.ts 把現在這版收進樣本檔，
// 再把上一版的那幾行補進 lib/preset-old-lines.ts（或原本就在用的那幾張替換表），直到全綠。樣本檔只加不刪。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { BUILTIN_PRESET_VERSION, createBuiltinPreset } from "../../lib/builtin-preset";
import { applyTaggedFieldKeyAliases } from "../../lib/checkphone-text-compat";
import { currentPresetText } from "../../lib/preset-current";
import { OLD_FACTORY_LINES } from "../../lib/preset-old-lines";

const FILE = new URL("./fixtures/preset-history.json", import.meta.url);
type History = { versions: Record<string, string[]>; lines: string[] };
const history = JSON.parse(readFileSync(FILE, "utf8")) as History;
/** 「3-7 12」＝第 3 到 7 行、第 12 行 */
const unpack = (packed: string) => packed.split(" ").flatMap(range => { const [from, to = from] = range.split("-").map(Number); return history.lines.slice(from, to + 1); });
const factory = new Map(createBuiltinPreset().prompts.map(p => [p.identifier, p.content]));

if (process.env.UPDATE_PRESET_HISTORY) {
  for (const [id, content] of factory) {
    if (!content || (history.versions[id] ?? []).some(packed => unpack(packed).join("\n") === content)) continue;
    const at = content.split("\n").map(line => { const i = history.lines.indexOf(line); return i >= 0 ? i : history.lines.push(line) - 1; });
    (history.versions[id] ??= []).push(at.join(" "));
  }
  writeFileSync(FILE, `{\n"versions": {\n${Object.entries(history.versions).map(([id, all]) => `${JSON.stringify(id)}: ${JSON.stringify(all)}`).join(",\n")}\n},\n"lines": [\n${history.lines.map(line => JSON.stringify(line)).join(",\n")}\n]\n}\n`);
}
const all = Object.entries(history.versions).flatMap(([id, packed]) => packed.map((one, i) => ({ id, name: `${id} 第 ${i + 1} 版`, content: unpack(one).join("\n") })));

test("樣本檔收了現在這版；改了出廠原文要先收進來", () => {
  assert.equal(BUILTIN_PRESET_VERSION, 266, "升版會洗掉她改過的內容；真的要升，舊樣本就用不到了");
  for (const [id, content] of factory) if (content) assert.ok(all.some(old => old.id === id && old.content === content), `${id}：現在的出廠原文不在樣本檔裡，照檔頭的做法補`);
});

test("沒改過的：不管哪一版存下來的，每一條都跟現在出廠一字不差", () => {
  assert.ok(all.length > 250);
  for (const { id, name, content } of all) assert.equal(currentPresetText(id, content), factory.get(id), `${name}：漏了補舊版`);
  for (const [id, content] of factory) assert.equal(currentPresetText(id, content), content, `${id}：現在這版不會再被改`);
  for (const { id, content } of all.slice(0, 40)) assert.equal(currentPresetText(id, content.replace(/\n/g, "\r\n")), factory.get(id), "從電腦匯入的換行也認得");
});

/** 整塊的範例、日曆的格式說明：改了其中一行，整塊就照她的留著，不拆成一半新一半舊 */
const WHOLE_BLOCK = new Set(["chat_optional_actions", "moments_optional_actions", "group_voice_call_format", "group_video_call_format", "group_chat_offline_format", "group_chat_optional_actions", "calendar_plan_generation", "checkphone_messages", "checkphone_steam", "checkphone_xiaohongshu"]);
test("改過一行的：那行一定留著，其他行照換", () => {
  for (const { id, name, content } of all) {
    const lines = content.split("\n"), fresh = new Set(factory.get(id)!.split("\n"));
    lines.forEach((line, i) => {
      if (!line.trim()) return;
      const mine = `${line}（我改過）`, out = currentPresetText(id, [...lines.slice(0, i), mine, ...lines.slice(i + 1)].join("\n")).split("\n");
      assert.equal(out.filter(item => item === mine).length, 1, `${name} 第 ${i + 1} 行：改過的不見了`);
      const stale = out.filter(item => item !== mine && !fresh.has(item));
      if (!WHOLE_BLOCK.has(id)) assert.deepEqual(stale, [], `${name} 第 ${i + 1} 行：改了這行，別行就沒換`);
    });
  }
});

test("整段都是自己寫的、別的預設：一個字不動；同名的行只在自己那條裡換", () => {
  for (const id of factory.keys()) assert.equal(currentPresetText(id, "我自己寫的。\n[型別]流動\n評論照我寫的"), id === "checkphone_assets" ? "我自己寫的。\n[類型]流動\n評論照我寫的" : "我自己寫的。\n[型別]流動\n評論照我寫的", id);
  assert.equal(currentPresetText("prompt-123", "Do not invent"), "Do not invent"); assert.equal(currentPresetText("chat_output_format", ""), "");
  for (const [id, pairs] of Object.entries(OLD_FACTORY_LINES)) { assert.ok(factory.has(id), id); for (const [old, fresh] of pairs) assert.ok(old.trim() && old !== fresh, old); }
});

test("欄位換了名字：舊名和新名讀到同一格", () => {
  for (const [old, now] of [["型別", "類型"], ["回覆物件", "回覆對象"], ["評論2回覆物件", "留言2回覆對象"], ["賬號", "帳號"], ["傳送人", "發送者"], ["訊息1傳送方", "訊息1發送方"], ["點贊量", "點讚量"], ["評論數", "留言數"]]) assert.equal(applyTaggedFieldKeyAliases(old), applyTaggedFieldKeyAliases(now), old);
});
