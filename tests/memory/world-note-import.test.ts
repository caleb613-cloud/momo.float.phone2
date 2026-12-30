// 角色卡裡的 realWorld：每個匯入入口都寫進「現實世界」，不進角色卡；沒帶、讀不懂、取消、失敗都不留改到一半的設定
import "./helpers/env";
import Dexie from "dexie";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as store from "../../lib/character-storage";
import type { Character } from "../../lib/character-types";
import * as transfer from "../../lib/character-worldbook-transfer";
import * as versions from "../../lib/character-version-storage";
import * as settings from "../../lib/settings-storage";
import * as batch from "../../lib/batch-import";
import * as cardNotes from "../../lib/character-card-notes";
import * as view from "../../lib/character-board-view";
import * as rw from "../../lib/real-world/types";
import * as cards from "../../lib/real-world/card";
import * as hub from "../../lib/resource-hub-client";
import { mountFile } from "./helpers/mount-file";

type Rec = Record<string, any>;
const make = (name: string): Character => ({ ...store.createCharacter({ name, persona: "原本的", avatar: null }), canvasX: 10, canvasY: 34 });
const cardOf = (name: string, realWorld?: unknown, over: Rec = {}) => ({ schema: "ai_phone_character", schema_version: "1.0", name, description: `${name}的人設`, ...(realWorld === undefined ? {} : { realWorld }), ...over });
const jsonFile = (card: Rec, name = "角色.json") => new File([JSON.stringify(card)], name);
/** 只有檔頭和文字區塊的 PNG，夠匯入讀 */
function pngFile(card: Rec) {
  const part = (type: string, data: Buffer) => { const size = Buffer.alloc(4); size.writeUInt32BE(data.length); return Buffer.concat([size, Buffer.from(type), data, Buffer.alloc(4)]); };
  const text = Buffer.concat([Buffer.from("ai_phone_character\0"), Buffer.from(Buffer.from(JSON.stringify(card)).toString("base64"))]);
  return new File([Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", Buffer.alloc(13)), part("tEXt", text), part("IEND", Buffer.alloc(0))])], "角色.png", { type: "image/png" });
}
const REST = { city: "東京", relations: ["朋友"], relationNote: "同班", meetMode: "special" as const, meetNote: "週末" };
const put = (id: string, over: Partial<rw.RealWorldCharacter>) => { const s = rw.loadRealWorldSettings(); rw.saveRealWorldSettings({ ...s, characters: { ...s.characters, [id]: { ...rw.defaultRealWorldCharacter(), ...over } } }); };
const saved = () => JSON.stringify(rw.loadRealWorldSettings());
const idOf = (name: string) => store.loadCharacters().find(c => c.name === name)!.id;
// 測試環境沒有資料庫：資源集市匯入前的補水讀到空表，寫入一律成功
const table = Object.getPrototypeOf((new Dexie("stub") as unknown as { Table: { prototype: object } }).Table.prototype) as Record<string, unknown>;
table.toArray = async () => [];
for (const name of ["put", "bulkPut", "delete", "bulkDelete", "clear"]) table[name] = async () => undefined;
(Dexie.prototype as unknown as Record<string, unknown>).transaction = async (...args: unknown[]) => (args.at(-1) as () => unknown)();
/** 最後定案的完整格式 */
const FULL = { worldView: "parallel", worldNote: "抽到卡才算見面", meetMode: "special", meetNote: "打開遊戲時才見得到" } as const;
beforeEach(() => { store.saveCharacters([]); rw.saveRealWorldSettings(rw.defaultRealWorldSettings()); });

/** 角色 App 的匯入：真的解析、真的存檔，只有對話框的回答是給的 */
async function run(files: unknown[], answers: Partial<batch.ConflictAnswer>[] = [], over: { failChars?: boolean; failWorld?: boolean } = {}) {
  let rows: batch.BatchResultRow[] = []; const asked: { name: string; said?: string }[] = [], start = store.loadCharacters();
  const screen = mountFile("components/phone-character-app.tsx", "CharListView", {
    "@/lib/character-storage": { ...store, hasSavedBackgroundItems: () => true }, "@/lib/character-view": { orderCharacters: (list: unknown) => list }, "@/lib/character-board-view": view,
    "@/lib/character-world-storage": { DEFAULT_CHARACTER_WORLD_ID: "d" }, "@/lib/batch-import": batch, "@/lib/character-card-notes": cardNotes, "@/lib/kv-db": { kvGet: () => null }, "@/lib/character-version-storage": versions,
    "@/lib/canvas-encode": {}, "@/lib/character-worldbook-transfer": transfer, "@/lib/real-world/types": rw,
    "@/lib/real-world/card": { ...cards, applyCardRealWorld: over.failWorld ? () => ["世界觀沒有存進去，角色有匯入"] : cards.applyCardRealWorld },
    "@/components/ui/batch-import-dialogs": { useBatchImportUi: () => ({ begin() { }, setProgress() { }, setResults: (got: batch.BatchResultRow[]) => { rows = got; }, askConflict: async (req: batch.ConflictRequest) => { asked.push({ name: req.itemName, said: req.overwriteNote?.() }); return { choice: "overwrite", applyAll: false, ...answers[asked.length - 1] }; } }) },
  }, { window, console: { ...console, error() { } } });
  const done = screen.render({ characters: start, bgItems: [], currentWorldId: "d", worldGroups: [{ id: "d", name: "預設世界", memberIds: start.map(c => c.id) }], onNotice() { }, onUpdateChars: (next: Character[]) => { if (over.failChars) throw new Error("滿了"); store.saveCharacters(next); } })
    .find(node => node.type === "input")!.props.onChange({ target: { files } }) as Promise<void>;
  await done.catch(error => { if (!over.failChars) throw error; });
  return { rows, asked };
}

test("新角色：JSON、PNG、放在 data 裡的都寫進現實世界；一次好幾張各歸各的，沒帶的沒有設定；不進角色卡", async () => {
  const { rows } = await run([
    jsonFile(cardOf("周遠", FULL)),
    pngFile(cardOf("林澄", { worldView: "same_far", worldNote: "住在海邊" })),
    jsonFile({ schema: "ai_phone_character", data: cardOf("許和", { worldView: "ai_self" }) }),
    jsonFile(cardOf("小滿")),
  ]);
  assert.deepEqual(rows.map(row => [row.outcome, row.reason]), Array(4).fill(["success", undefined]));
  assert.deepEqual(rw.loadRealWorldSettings().characters, {
    [idOf("周遠")]: { ...rw.defaultRealWorldCharacter(), ...FULL },
    [idOf("林澄")]: { ...rw.defaultRealWorldCharacter(), worldView: "same_far", worldNote: "住在海邊" },
    [idOf("許和")]: { ...rw.defaultRealWorldCharacter(), worldView: "ai_self" },
  });
  assert.doesNotMatch(JSON.stringify(store.loadCharacters()), /抽到卡|realWorld|worldNote/);
});

test("覆蓋：帶哪一項換哪一項，見面、關係、所在地不動；沒帶完全照舊；另存的寫在新的那位", async () => {
  const one = make("周遠"); store.saveCharacters([one]);
  put(one.id, { ...REST, worldView: "same", worldNote: "我自己寫的" });
  const kept = { ...rw.defaultRealWorldCharacter(), ...REST };
  await run([jsonFile(cardOf("周遠"))]);
  assert.deepEqual(rw.loadRealWorldSettings().characters[one.id], { ...kept, worldView: "same", worldNote: "我自己寫的" });
  await run([jsonFile(cardOf("周遠", { worldView: "parallel" }))]);
  assert.deepEqual(rw.loadRealWorldSettings().characters[one.id], { ...kept, worldView: "parallel", worldNote: "我自己寫的" });
  await run([jsonFile(cardOf("周遠", { worldNote: "卡上的" }))]);
  assert.deepEqual(rw.loadRealWorldSettings().characters[one.id], { ...kept, worldView: "parallel", worldNote: "卡上的" });
  await run([jsonFile(cardOf("周遠", { worldView: "ai_self", worldNote: "另一份" }))], [{ choice: "copy" }]);
  assert.equal(rw.loadRealWorldSettings().characters[one.id].worldNote, "卡上的");
  assert.deepEqual(rw.worldViewValueOf(idOf("周遠（2）")), { worldView: "ai_self", worldNote: "另一份", meetMode: "", meetNote: "" });
});

test("覆蓋前說清楚會換掉什麼；會弄丟自己寫的，選過「套用到全部」也再問；一樣的不說", async () => {
  const [a, b, c] = ["周遠", "林澄", "許和"].map(make); store.saveCharacters([a, b, c]);
  put(b.id, { worldNote: "我自己寫的" });
  const files = ["周遠", "林澄", "許和"].map(name => jsonFile(cardOf(name, { worldView: "parallel", worldNote: "卡上的" })));
  const all = { choice: "overwrite" as const, applyAll: true };
  const { asked } = await run(files, [all, all]);
  assert.deepEqual(asked, [{ name: "周遠", said: "覆蓋會一起換掉世界觀（預設換成平行）、世界觀補充" }, { name: "林澄", said: "覆蓋會一起換掉世界觀（預設換成平行）、世界觀補充\n原本寫的補充不會留備份" }]);
  assert.equal(rw.worldViewValueOf(c.id).worldNote, "卡上的", "沒有要弄丟的就照「套用到全部」");
  assert.deepEqual((await run([jsonFile(cardOf("周遠", { worldView: "parallel", worldNote: "卡上的" })), jsonFile(cardOf("林澄"))])).asked.map(item => item.said), ["", ""]);
});

test("匯出不帶世界觀和補充，JSON、PNG 都一樣", async () => {
  const one = make("周遠"); store.saveCharacters([one]); put(one.id, { worldView: "parallel", worldNote: "我自己寫的" });
  const out: string[] = [], g = globalThis as { Blob: typeof Blob; btoa: typeof btoa }, real = { Blob: g.Blob, btoa: g.btoa };
  g.Blob = class extends real.Blob { constructor(parts?: BlobPart[], options?: BlobPropertyBag) { super(parts, options); out.push(String(parts?.[0])); throw new Error("內容拿到了"); } } as typeof Blob;
  try { assert.throws(() => store.exportCharacterAsJson(store.loadCharacters()[0]), /內容拿到了/); } finally { g.Blob = real.Blob; }
  g.btoa = text => { out.push(decodeURIComponent(escape(text))); return real.btoa(text); };
  try { await store.exportCharacterAsPng(store.loadCharacters()[0]).catch(() => {}); } finally { g.btoa = real.btoa; }
  assert.equal(out.length, 2); for (const text of out) { assert.equal(JSON.parse(text).name, "周遠"); assert.doesNotMatch(text, /realWorld|worldView|worldNote|我自己寫的/); }
});

test("讀不懂的那一項略過、說一聲，其他照常匯入；太長留前 2000 字；空白不會清掉原本寫的", async () => {
  const long = "字".repeat(rw.WORLD_NOTE_MAX + 5);
  const cases: [unknown, Rec, RegExp | undefined][] = [
    ["平行", {}, /世界觀讀不懂/], [["parallel"], {}, /世界觀讀不懂/], [null, {}, undefined],
    [{ worldView: "mars", worldNote: "留著" }, { worldNote: "留著" }, /選項認不得/],
    [{ worldView: "same", worldNote: 5 }, { worldView: "same" }, /補充讀不懂/],
    [{ worldView: "toString", worldNote: ["字"] }, {}, /認不得.*補充讀不懂/],
    [{ worldView: "same", worldNote: long }, { worldView: "same", worldNote: "字".repeat(rw.WORLD_NOTE_MAX) }, /超過 2000 字，只留前 2000 字/],
    [{ worldNote: "  \n", meetMode: "", meetNote: " " }, {}, undefined],
    [{ meetMode: "maybe", meetNote: "燈會" }, { meetNote: "燈會" }, /見面方式選項認不得/],
    [{ meetMode: "special", meetNote: { a: 1 } }, { meetMode: "special" }, /見面描述讀不懂/],
    [{ meetMode: "special", meetNote: long }, { meetMode: "special", meetNote: "字".repeat(rw.MEET_NOTE_MAX) }, /見面描述超過 100 字，只留前 100 字/],
  ];
  for (const [i, [realWorld, want, said]] of cases.entries()) {
    const { rows: [row] } = await run([jsonFile(cardOf(`甲${i}`, realWorld))]);
    assert.equal(row.outcome, "success"); if (said) assert.match(row.reason!, said); else assert.equal(row.reason, undefined);
    assert.deepEqual(rw.worldViewValueOf(idOf(`甲${i}`)), { worldView: "default", worldNote: "", meetMode: "", meetNote: "", ...want }, String(i));
  }
  const one = make("周遠"); store.saveCharacters([one]); put(one.id, { worldNote: "我自己寫的" });
  await run([jsonFile(cardOf("周遠", { worldNote: "" }))]);
  assert.equal(rw.worldViewValueOf(one.id).worldNote, "我自己寫的");
});

test("取消、角色沒存成：現實世界一個字都沒變；世界觀沒寫成會說，角色照樣在", async () => {
  const one = make("周遠"); store.saveCharacters([one]); put(one.id, { ...REST, worldNote: "我自己寫的" });
  const before = saved(), file = () => jsonFile(cardOf("周遠", { worldView: "parallel", worldNote: "卡上的" }));
  assert.equal((await run([file()], [{ choice: "skip" }])).rows[0].outcome, "skip"); assert.equal(saved(), before);
  const failed = await run([file(), jsonFile(cardOf("林澄", { worldView: "parallel" }))], [], { failChars: true });
  assert.deepEqual(failed.rows.map(row => row.outcome), ["fail", "fail"]); assert.equal(saved(), before);
  const { rows } = await run([jsonFile(cardOf("林澄", { worldView: "parallel" }))], [], { failWorld: true });
  assert.match(rows[0].reason!, /世界觀沒有存進去，角色有匯入/); assert.ok(idOf("林澄")); assert.equal(saved(), before);
});

test("資源集市：JSON 和 PNG 都帶得進來，讀不懂的寫在訊息裡", async () => {
  const source = { owner: "sample", repo: "share", branch: "main" }, real = globalThis.fetch;
  try {
    let body: File; globalThis.fetch = async () => new Response(await body.arrayBuffer());
    body = jsonFile(cardOf("周遠", { worldView: "parallel", worldNote: "抽到卡才算見面" })); await hub.importResourceHubFile(source, "a/周遠.json", "character");
    body = pngFile(cardOf("林澄", { worldView: "mars", worldNote: "住在海邊" })); const said = await hub.importResourceHubFile(source, "a/林澄.png", "character");
    assert.deepEqual(rw.worldViewValueOf(idOf("周遠")), { worldView: "parallel", worldNote: "抽到卡才算見面", meetMode: "", meetNote: "" });
    assert.deepEqual(rw.worldViewValueOf(idOf("林澄")), { worldView: "default", worldNote: "住在海邊", meetMode: "", meetNote: "" });
    assert.match(said, /已加入角色庫；卡上的世界觀選項認不得/);
    body = jsonFile({ ...cardOf("小安", { worldView: "parallel" }), first_mes: "雨停了" }); const skipped = await hub.importResourceHubFile(source, "a/小安.json", "character");
    assert.match(skipped, /；略過了開場白，沒有加進人設/); assert.equal(rw.worldViewValueOf(idOf("小安")).worldView, "parallel");
    // 卡裡附的世界書一起收；這裡沒有詢問視窗，同名不同內容就另存，原本那本不動
    for (const [name, content, want] of [["阿一", "舊的", /附的世界書「霧港」收了 1 條，掛給這個角色/], ["阿二", "新的", /附的世界書另存成「霧港（2）」，收了 1 條，掛給這個角色/]] as const) {
      body = jsonFile({ spec: "chara_card_v2", data: { name, description: "圖書館員", character_book: { name: "霧港", entries: [{ keys: ["燈塔"], content }] } } });
      assert.match(await hub.importResourceHubFile(source, `a/${name}.json`, "character"), want);
    }
    assert.deepEqual(settings.loadWorldBooks().filter(b => b.name.startsWith("霧港")).map(b => [b.name, b.entries[0].content]), [["霧港（2）", "新的"], ["霧港", "舊的"]]);
  } finally { globalThis.fetch = real; }
});

test("能不能見面：換了方式沒寫描述，原本寫的描述留著；會換掉描述的，覆蓋前說清楚", async () => {
  const one = make("周遠"); store.saveCharacters([one]); put(one.id, { ...REST, meetMode: "yes" });
  const first = await run([jsonFile(cardOf("周遠", { meetMode: "special" }))]);
  assert.equal(first.asked[0].said, "覆蓋會一起換掉能不能見面（可以見面換成特殊方式）");
  assert.deepEqual(rw.loadRealWorldSettings().characters[one.id], { ...rw.defaultRealWorldCharacter(), ...REST });
  const all = { choice: "overwrite" as const, applyAll: true };
  const second = await run([jsonFile(cardOf("周遠")), jsonFile(cardOf("周遠", { meetNote: "打開遊戲時" }))], [all, all]);
  assert.deepEqual(second.asked.map(item => item.said), ["", "覆蓋會一起換掉見面描述\n原本寫的見面描述不會留備份"]);
  assert.equal(rw.loadRealWorldSettings().characters[one.id].meetNote, "打開遊戲時");
});
