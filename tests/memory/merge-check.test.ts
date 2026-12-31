// 五批提示詞合進 main（3e26018a）之後：#474 到 #477 改過的每一句，各模式真的送出的整包裡都還在，或併到清單寫的那一句。
// 清單 fixtures/merge-check.json，對照表 docs/slim-talk/merge-check.md。不打真的 API。
import { buildAllPacks } from "./helpers/all-packs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

type Row = { text: string; /** 這幾種情境裡是 #474 到 #477 改過的 */ changed?: string[]; /** 這幾種情境裡併掉了 */ merged?: string[]; /** 併到哪：其中一組的每一句都要在 */ to?: string[][] };
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const list = JSON.parse(read("./fixtures/merge-check.json")) as { sent: Row[]; source: Array<{ text: string; file: string }> };
/** 「私聊線下」是那一種的全部；「私聊線下・7」只是那一份 */
const modeOf = (name: string) => { const parts = name.split("・"); return ["群聊", "圍觀群", "App"].includes(parts[0]) ? parts.slice(0, 2).join("・") : parts[0]; };

test("#474 到 #477 改過的每一句都還送得到，或併到清單寫的那一句", async () => {
  const packs = Object.fromEntries(Object.entries(await buildAllPacks()).map(([name, messages]) => [name, messages.map(m => String(m.content)).join("\n\n")]));
  const named = (names: string[] = []) => names.flatMap(name => { const hit = Object.keys(packs).filter(key => key === name || modeOf(key) === name); assert.ok(hit.length, `沒有這種情境：${name}`); return hit; });
  assert.ok(list.sent.filter(row => row.changed).length > 190);
  const lost: string[] = [];
  for (const { text, changed, merged, to = [] } of list.sent) {
    const gone = new Set(named(merged));
    for (const name of gone) if (!to.some(parts => parts.every(part => packs[name].includes(part)))) lost.push(`${name}：${text}（併到的那句不在）`);
    for (const name of named(changed)) if (!gone.has(name) && !packs[name].includes(text)) lost.push(`${name}：${text}`);
  }
  assert.deepEqual(lost, []);
});

test("那些情境送不到的：程式裡的字還在", () => {
  for (const { text, file } of list.source) assert.ok(read(`../../${file}`).includes(text), `${file}：${text}`);
});

test("對照表跟清單是同一份", () => {
  const doc = read("../../docs/slim-talk/merge-check.md").replaceAll("\\|", "|").replaceAll("<br>", "\n");
  for (const { text } of [...list.sent, ...list.source]) assert.ok(doc.includes(text), text);
});
