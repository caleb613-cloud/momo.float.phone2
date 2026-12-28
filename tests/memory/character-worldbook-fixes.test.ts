// 世界書格式、關鍵字、連鎖和時間巨集：修好的幾處，加上「平常的條目照舊」的對照（假資料）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { isWorldBookEntryActivated } from "../../lib/llm-prompt-assembler";
import { createWorldBook, parseWorldBookFromJson, resolveBinding } from "../../lib/settings-storage";
import { toSillyTavernWorldBook } from "../../lib/sillytavern-worldbook";
import { collectCharacterWorldBooks, planRestoreCharacterWorldBooks, readCardWorldBooks } from "../../lib/character-worldbook-transfer";
import { chainForPlace } from "../../lib/worldbook-chain";
import { MacroEngine } from "../../lib/macro-engine";
import { getSystemTimeZone, readTimeZone } from "../../lib/character-time";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import { REAL_WORLD_KEY } from "../../lib/real-world/types";
import { kvRemove, kvSet } from "../../lib/kv-db";
import type { BindingConfig, WorldBookEntry } from "../../lib/settings-types";

type Raw = Record<string, unknown>;
const hit = (entry: unknown, text: string) => isWorldBookEntryActivated(entry as never, text);
const own = (over: Raw): Raw => ({ key: "雨", content: "下雨了", ...over });
const parse = (...entries: Raw[]) => parseWorldBookFromJson(JSON.stringify({ name: "測試", entries }))!;
const st = (key: string[], over: Raw = {}) => parse({ key, content: "x", ...over }).entries[0];
const again = (book: ReturnType<typeof parse>) => parseWorldBookFromJson(JSON.stringify(toSillyTavernWorldBook(book)))!;

test("平常的條目照舊：讀出來、來回匯出匯入、比對結果都一樣", () => {
  // 每列：條目、會中的、不會中的
  const rows: Array<[Raw, string[], string[]]> = [
    [{ key: "晴天" }, ["今天晴天"], ["今天陰天"]],
    [{ key: "月台, 碼頭" }, ["在月台", "在碼頭"], ["在車站"]],
    [{ key: "紅，藍、綠" }, ["紅色", "藍色", "綠色"], ["黃色"]],
    [{ key: "雨", keySecondary: "雪,霜", keyLogic: 0 }, ["雨和雪", "雨和霜"], ["雨", "雪"]],
    [{ key: "雨", keySecondary: "雪,霜", keyLogic: 1 }, ["雨", "雨和雪"], ["雨雪霜"]],
    [{ key: "雨", keySecondary: "雪,霜", keyLogic: 2 }, ["雨"], ["雨和雪"]],
    [{ key: "雨", keySecondary: "雪,霜", keyLogic: 3 }, ["雨雪霜"], ["雨和雪"]],
    [{ key: "雨", keySecondary: "^雨.{1,3}雪$", keySecondaryRegex: true, keyLogic: 0 }, ["雨很多雪"], ["雨雪", "雨"]],
    [{ key: "cat", matchWholeWords: true }, ["a cat.", "CAT"], ["scatter"]],
    [{ key: "cat" }, ["scatter", "CAT"], ["dog"]],
    [{ key: "Cat", caseSensitive: true }, ["Cat"], ["cat"]],
    [{ key: "", constant: true }, ["什麼都行"], []],
    [{ key: "雨", probability: 0, useProbability: true }, [], ["雨"]],
    [{ key: "雨", probability: 0, useProbability: false }, ["雨"], []],
    [{ key: "^x{1,3}$,月[台臺]", use_regex: true }, ["xx", "在月台"], ["xxxx", "月亮"]],
    [{ key: "Cat", use_regex: true, caseSensitive: true }, ["Cat"], ["cat"]],
    [{ key: "/路徑/", use_regex: true }, ["在/路徑/裡"], ["路徑"]],
    [{ key: "/^雨$/m", use_regex: true }, ["晴\n雨\n雪"], ["下雨"]],
    [{ key: "雨", isRegex: true, order: 7 }, ["雨"], ["雪"]],
  ];
  for (const [over, yes, no] of rows) {
    const book = parse(own(over)), entry = book.entries[0];
    assert.equal(entry.key, over.key, "存的關鍵字原樣");
    for (const [label, e] of [["原本", entry], ["來回", again(book).entries[0]]] as const) {
      for (const text of yes) assert.equal(hit(e, text), true, `${label} ${JSON.stringify(over)} 該中「${text}」`);
      for (const text of no) assert.equal(hit(e, text), false, `${label} ${JSON.stringify(over)} 不該中「${text}」`);
    }
  }
});

test("平常的酒館條目照舊：存進來的關鍵字和以前一模一樣", () => {
  assert.deepEqual([st(["紅", "藍"]).key, st(["紅", "藍"]).use_regex], ["紅,藍", false]);
  assert.deepEqual([st(["/^a{1,3}$/i", "月台(東)"]).key, st(["/x/"]).use_regex], ["^a{1,3}$,月台\\(東\\)", true]);
  assert.equal(st(["/[a,b]c/"]).key, "[a,b]c");
  assert.equal(st(["/^雨$/m"]).key, "/^雨$/m");
  assert.equal(st(["cat", "dog"], { matchWholeWords: true }).key, "cat,dog");
  const plain = parse({ key: ["雨"], content: "x", disable: false }, { keys: ["雪"], content: "y", enabled: true }, { keys: ["霜"], content: "z", enabled: false });
  assert.deepEqual(plain.entries.map(e => e.disable), [false, false, true]);
  const slashless = toSillyTavernWorldBook(parse(own({}))) as { entries: Record<string, { key: string[]; extensions: Raw }> };
  assert.deepEqual(slashless.entries["0"].key, ["雨"]);
  assert.ok(!Object.keys(slashless.entries["0"].extensions).some(name => name.startsWith("float_key")), "平常的條目匯出不多帶東西");
});

test("酒館的正規式裡有逗號：還是同一把鍵，多行、次數範圍、括號沒成對都一樣", () => {
  const cases: Array<[string, string[], string[]]> = [
    ["/^甲,乙$/", ["甲,乙"], ["甲", "乙"]],
    ["/^甲,乙$/m", ["前\n甲,乙\n後"], ["甲", "乙"]],
    ["/^甲\\,乙{1,2},丙$/u", ["甲,乙乙,丙"], ["甲", "丙"]],
    ["/^[(]甲,乙$/", ["(甲,乙"], ["甲", "乙"]],
  ];
  for (const [key, yes, no] of cases) {
    const book = parse({ key: [key, "小滿"], content: "x" });
    for (const entry of [book.entries[0], again(book).entries[0]]) {
      for (const text of [...yes, "小滿"]) assert.equal(hit(entry, text), true, `${key} 該中 ${text}`);
      for (const text of no) assert.equal(hit(entry, text), false, `${key} 不該中 ${text}`);
    }
  }
});

test("酒館的完整字元旗標留著：一個表情符號算一個字", () => {
  const book = parse({ key: ["/^.$/u"], content: "x" });
  for (const entry of [book.entries[0], again(book).entries[0]]) assert.deepEqual([hit(entry, "🍬"), hit(entry, "甲乙")], [true, false]);
});

test("整字的詞和正規式放在同一條：整字還是整字，規則和中文詞不受影響", () => {
  const entry = st(["cat", "/^rain$/", "月台"], { matchWholeWords: true, keysecondary: ["dog", "/^z/"], selective: false });
  assert.deepEqual(["cat", "a cat!", "scatter", "rain", "在月台"].map(text => hit(entry, text)), [true, true, false, true, true]);
  const second = st(["雨"], { matchWholeWords: true, keysecondary: ["cat", "/^z/"] });
  assert.deepEqual([hit(second, "雨 cat"), hit(second, "雨 scatter")], [true, false]);
  assert.equal(hit(st(["cat", "/^rain$/"]), "scatter"), true, "沒開整字的照舊");
});

test("一本裡混了兩種寫法：停用的不會活過來，次要條件也不會掉", () => {
  const extra = { keys: ["晴"], content: "晴天" };
  for (const off of [{ disabled: true }, { disable: true }, { enabled: false }]) assert.equal(parse(own(off), extra).entries[0].disable, true, JSON.stringify(off));
  assert.equal(parse(own({}), extra).entries[0].disable, false, "沒停用的照舊開著");
  for (const mixed of [{ disable: false, enabled: false }, { disable: true, enabled: true }]) assert.equal(st(["雨"], mixed).disable, true, JSON.stringify(mixed));
  assert.equal(st(["雨"], { disable: false, enabled: true, disabled: false }).disable, false);

  const rule = own({ keySecondary: "雪", keyLogic: 0, use_regex: false });
  const alone = parse(rule).entries[0], mixed = parse(rule, extra);
  assert.deepEqual({ ...mixed.entries[0], uid: "" }, { ...alone, uid: "" }, "跟單獨匯入一樣");
  assert.deepEqual([hit(mixed.entries[0], "雨"), hit(mixed.entries[0], "雨雪"), hit(mixed.entries[1], "晴")], [false, true, true]);
  const dict = parseWorldBookFromJson(JSON.stringify({ entries: { 0: rule, 1: { key: ["晴"], content: "x" } } }))!;
  assert.equal(hit(dict.entries[0], "雨"), false);
});

test("普通關鍵字剛好長得像 /規則/：匯出再匯回還是普通字，酒館那邊也當成字面", () => {
  const book = parse(own({ key: "/cat/,狗", keySecondary: "/fish/", keyLogic: 0 })), back = again(book);
  assert.deepEqual([back.entries[0].key, back.entries[0].use_regex, back.entries[0].keySecondary, !!back.entries[0].keySecondaryRegex], ["/cat/,狗", false, "/fish/", false]);
  for (const entry of [book.entries[0], back.entries[0]]) assert.deepEqual(["cat /fish/", "/cat/ fish", "/cat/ /fish/"].map(text => hit(entry, text)), [false, false, true]);
  const file = toSillyTavernWorldBook(book) as { entries: Record<string, { key: string[] }> };
  assert.deepEqual(file.entries["0"].key, ["/\\/cat\\//i", "狗"]);
});

test("開了正則，照範例寫 /規則/i 會中；沒開正則的照舊是字面", () => {
  const on = own({ key: "/cat/i,/^雨.*雪$/g", use_regex: true });
  assert.deepEqual(["CAT", "雨和雪", "dog"].map(text => hit(on, text)), [true, true, false]);
  const off = own({ key: "/cat/i" });
  assert.deepEqual([hit(off, "cat"), hit(off, "/cat/i")], [false, true]);
});

const chain = (first: Partial<WorldBookEntry>, ...keys: string[]) => {
  const [head, ...rest] = parse(own({ constant: true, preventRecursion: false, ...first }), ...keys.map(key => own({ key, content: `第${key}條` }))).entries;
  const engine = new MacroEngine("小明", "小滿");
  const out = chainForPlace(true, [head], [head, ...rest], engine, isWorldBookEntryActivated);
  return { keys: out.slice(1).map(e => e.key), sent: out[0].content, engine };
};

test("連鎖比對的是名字填好的文字，不會中到巨集的寫法", () => {
  assert.deepEqual(chain({ content: "{{char}}和{{user}}在家" }, "小明", "小滿", "char", "user").keys, ["小明", "小滿"]);
  assert.deepEqual(chain({ content: "{{// 月台}}{{timeContext}}晴天" }, "月台", "timeContext", "晴天").keys, ["晴天"]);
  assert.deepEqual(chain({ content: "{{char}}" }, "{{char}}").keys, ["{{char}}"], "鍵也寫名字巨集的照樣會中");
});

test("連鎖平常的情況照舊：設變數的值還是會中，送出去的內容和變數都沒被動到", () => {
  const kept = "{{setvar::天氣::雨天}}今天{{getvar::天氣}}，{{char}}在家";
  const result = chain({ content: kept }, "雨天", "晴天");
  assert.deepEqual([result.keys, result.sent, result.engine.localVars.size], [["雨天"], kept, 0]);
  assert.deepEqual(chain({ content: "{{char}}", preventRecursion: true }, "小明").keys, []);
  assert.deepEqual(chain({ content: "這裡有雪地" }, "雪地").keys, ["雪地"]);
});

const NEW_YEAR = Date.parse("2024-01-01T03:00:00Z");
const clock = (raw?: string) => {
  if (raw === undefined) kvRemove(REAL_WORLD_KEY); else kvSet(REAL_WORLD_KEY, raw);
  const engine = new MacroEngine("甲", "小滿");
  engine.nowMs = NEW_YEAR;
  return engine;
};
const ZONE = (timeZone: string) => JSON.stringify({ user: { timeZone } });

test("指定了我這邊的時區：時間、星期、自訂時間戳都跟時間上下文同一天", () => {
  const read = (raw: string) => { const engine = clock(raw); return [engine.expand("{{time}}"), engine.expand("{{weekday}}"), engine.expand("{{timestamp:YYYY-MM-DD HH:mm:ss hh A}}")]; };
  assert.deepEqual(read(ZONE("America/New_York")), ["2023年12月31日22:00", "星期日", "2023-12-31 22:00:00 10 PM"]);
  assert.deepEqual(read(ZONE("Asia/Taipei")), ["2024年1月1日11:00", "星期一", "2024-01-01 11:00:00 11 AM"]);
  const engine = clock(ZONE("America/New_York"));
  assert.ok(engine.expand("{{timeContext}}").includes(engine.expand("{{time}}，{{weekday}}")));
});

test("沒指定時區：跟手機的時間一字不差；設定壞掉每次都一樣回到手機時區", () => {
  const engine = clock();
  for (const iso of ["2024-01-01T03:04:05Z", "2024-02-29T16:00:00Z", "2024-03-10T07:30:00Z", "2024-11-03T06:30:00Z", "2026-12-31T23:59:59Z"]) {
    const at = new Date(iso), pad = (n: number) => String(n).padStart(2, "0");
    engine.nowMs = at.getTime();
    assert.equal(engine.expand("{{time}}"), `${at.getFullYear()}年${at.getMonth() + 1}月${at.getDate()}日${pad(at.getHours())}:${pad(at.getMinutes())}`);
    assert.equal(engine.expand("{{weekday}}"), ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][at.getDay()]);
    assert.equal(engine.expand("{{timestamp:YY/MM/DD HH:mm:ss}}"), `${String(at.getFullYear()).slice(-2)}/${pad(at.getMonth() + 1)}/${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`);
    assert.equal(engine.expand("{{timestamp}}"), at.toISOString());
  }
  clock(ZONE("America/New_York")).expand("{{time}}");
  clock("{");
  assert.deepEqual([getSystemTimeZone(), getSystemTimeZone()], [readTimeZone(), readTimeZone()]);
  clock();
});

test("名字前後有空白的角色，不會出現在自己的其他角色名單；同名的別人照樣列", () => {
  const add = (name: string) => createCharacter({ name, persona: "x", avatar: null } as never);
  saveCharacters([add(" 小明 "), add("阿澈")]);
  assert.equal(new MacroEngine(" 小明 ", "小滿").expand("{{realCharacterList}}"), "阿澈");
  saveCharacters([add("小明"), add("小明"), add("阿澈")]);
  assert.equal(new MacroEngine("小明", "小滿").expand("{{realCharacterList}}"), "小明、阿澈");
});

const NAMES = ["一", "二", "三"];
const card = (slot: Raw, defaults = ["一", "二"]) => {
  const config = { globalDefaults: {}, appDefaults: {}, characterBindings: [{ characterId: "c1", defaults: { worldBookIds: defaults }, appOverrides: { chat: slot } }] } as unknown as BindingConfig;
  return collectCharacterWorldBooks("c1", config, NAMES.map(name => ({ ...parse(own({ content: name })), id: name, name })), []);
};
const restore = (books: unknown) => {
  const read = readCardWorldBooks(JSON.stringify({ worldBooks: books }));
  const plan = planRestoreCharacterWorldBooks("c2", read, [], { globalDefaults: {}, appDefaults: {}, characterBindings: [] }, name => ({ ...createWorldBook(name), id: name }), []);
  return [resolveBinding(plan.config, "c2").worldBookIds, resolveBinding(plan.config, "c2", "chat").worldBookIds];
};

test("角色卡來回：App 專屬世界書的先後跟原本一樣，角色預設也沒亂", () => {
  assert.deepEqual(restore(card({ worldBookIds: ["二", "一"] })), [["一", "二"], ["二", "一"]]);
  assert.deepEqual(restore(card({ worldBookIds: ["三", "二", "一"] })), [["一", "二"], ["三", "二", "一"]]);
  assert.deepEqual(restore(card({ worldBookIds: ["三"], worldBookMode: "append" })), [["一", "二"], ["一", "二", "三"]]);
});

test("順序本來就一樣的卡不多寫東西；舊卡和寫壞的順序照卡上的先後", () => {
  const same = card({ worldBookIds: ["一", "二"] });
  assert.deepEqual(same.map(book => book.bind), [{ defaults: true, apps: ["chat"] }, { defaults: true, apps: ["chat"] }]);
  assert.deepEqual(restore(same), [["一", "二"], ["一", "二"]]);
  const broken = same.map(book => ({ ...book, bind: { ...book.bind, order: { chat: "x", other: 1 } } }));
  assert.deepEqual(restore(broken), [["一", "二"], ["一", "二"]]);
});
