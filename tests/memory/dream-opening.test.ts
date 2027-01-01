// 寫一場夢：開場她還沒開口，不靠替她演來湊字；世界書只比對主題和這場夢寫過的。
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildDreamStoryMessages, newDreamStory } from "../../lib/dream-story";

const ctx = { name: "周遠", userName: "小滿", realWorld: "", identityLines: [] } as never;
const pack = (style: string, turns: unknown[], action: unknown) => buildDreamStoryMessages(ctx, { ...newDreamStory("nobody", "", style as never, false), turns } as never, action as never).map(m => m.content);

test("開場：對白 0～2 句、停在第一個要等她的地方，都在最後那段", () => {
  const all = pack("inner", [], { kind: "start" }), last = all.at(-1)!, tail = last.slice(last.indexOf("（最後，這一段照做"));
  assert.match(tail, /對白 0～2 句就好.*禁止寫成整段動作.*停在第一個要等小滿開口或行動的地方.*禁止替小滿寫任何一句台詞、動作、表情、反應、睡著或想法/);
  assert.ok(!all.join("").includes("4–7 句"));
  assert.ok(!pack("action", [], { kind: "start" }).at(-1)!.includes("禁止寫成整段動作"));
});

test("接著寫照原本的句數，一樣禁止替她演；醒來那段不帶", () => {
  const turns = [{ role: "char", text: "周遠推開門。", at: 1 }];
  const on = pack("inner", turns, { kind: "user", text: "我走過去" });
  assert.ok(on.at(-1)!.includes("對白約 4–7 句") && !on.at(-1)!.includes("這是開場"));
  assert.match(on.at(-1)!, /禁止替小滿寫任何一句台詞/);
  assert.ok(!pack("inner", turns, { kind: "wake" }).at(-1)!.includes("禁止替小滿寫任何一句台詞"));
});

test("世界書關鍵字不掃核心記憶、長期記憶、私聊", () => {
  const scan = /buildDreamWorldSetting\(character\.id, \[([^\]]*)\]/.exec(readFileSync("lib/dream-theatre.ts", "utf8"))![1];
  assert.equal(scan, 'name, userName, source.atHome ? homes : "", extraScan');
});
